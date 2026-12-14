import { store } from "@simplestack/store";
import { useStoreValue } from "@simplestack/store/react";
import { useEffect } from "react";
import { desktopApi } from "../desktopApi";
import type {
	CommentInboxDocument,
	CommentInboxListResult,
} from "../desktopApi/types";
import { workspacePathStore, workspaceStore } from "../store/state";
import {
	buildInboxRows,
	DEFAULT_INBOX_PREFS,
	type InboxPrefs,
	type InboxReadState,
	type InboxRow,
	initialReadState,
	markAllRead,
	markRead,
	markUnread,
	mergeFullListing,
	pruneReadState,
} from "./inboxModel";

/**
 * The Inbox's data: every comment thread in the open workspace, keyed by
 * docId. One status owner (`status`), loaded in the background (the main
 * process does the scan; nothing here blocks a render), refreshed one note at
 * a time on `desktop:comments-changed` instead of rescanning.
 *
 * Runtime only — never persisted. Prefs (sort/filter) live in `workspaceStore`.
 */
export type InboxStatus = "idle" | "loading" | "ready" | "error";

export interface InboxState {
	workspacePath: string | null;
	status: InboxStatus;
	error: string | null;
	currentAuthor: CommentInboxListResult["currentAuthor"] | null;
	byDocId: Record<string, { seq: number; document: CommentInboxDocument }>;
}

const EMPTY: InboxState = {
	workspacePath: null,
	status: "idle",
	error: null,
	currentAuthor: null,
	byDocId: {},
};

export const inboxStore = store<InboxState>(EMPTY);

/** Monotonic: orders full listings against per-note refreshes. */
let seq = 0;

/** Full (background) scan of a workspace; stale results (workspace switched meanwhile) are dropped. */
export async function loadInbox(workspacePath: string | null): Promise<void> {
	if (!workspacePath) {
		inboxStore.set(EMPTY);
		return;
	}
	const startedSeq = ++seq;
	inboxStore.set((state) =>
		state.workspacePath === workspacePath
			? { ...state, status: state.status === "ready" ? "ready" : "loading" }
			: { ...EMPTY, workspacePath, status: "loading" },
	);
	try {
		const result = await desktopApi.listCommentInbox(workspacePath);
		if (inboxStore.get().workspacePath !== workspacePath) return;
		inboxStore.set((state) => ({
			...state,
			status: "ready",
			error: null,
			currentAuthor: result.currentAuthor,
			byDocId: mergeFullListing(
				Array.isArray(result.documents) ? result.documents : [],
				state.byDocId,
				startedSeq,
			),
		}));
		syncReadStateAfterListing(workspacePath);
	} catch (error) {
		if (inboxStore.get().workspacePath !== workspacePath) return;
		inboxStore.set((state) => ({
			...state,
			// Keep what we had: a failed refresh never blanks a loaded list.
			status: state.status === "ready" ? "ready" : "error",
			error: error instanceof Error ? error.message : String(error),
		}));
	}
}

const pendingPaths = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
/** A burst of writes (an agent replying to ten threads) becomes one read per note. */
const REFRESH_COALESCE_MS = 120;

/** Incremental: re-reads one note's threads after its comment log changed. */
export function refreshInboxPath(path: string): void {
	if (!inboxStore.get().workspacePath) return;
	pendingPaths.add(path);
	if (flushTimer !== null) return;
	flushTimer = setTimeout(() => {
		flushTimer = null;
		const paths = [...pendingPaths];
		pendingPaths.clear();
		for (const changed of paths) void refreshOne(changed);
	}, REFRESH_COALESCE_MS);
}

/** Immediate refresh, awaited by the Inbox's own actions so the optimistic row is replaced by the stored one with no flicker back. */
export function refreshInboxPathNow(path: string): Promise<void> {
	return refreshOne(path);
}

async function refreshOne(path: string): Promise<void> {
	const workspacePath = inboxStore.get().workspacePath;
	if (!workspacePath || !isInside(workspacePath, path)) return;
	const mySeq = ++seq;
	try {
		const document = await desktopApi.getCommentInboxDocument(
			path,
			workspacePath,
		);
		if (!document || inboxStore.get().workspacePath !== workspacePath) return;
		inboxStore.set((state) => {
			const existing = state.byDocId[document.docId];
			if (existing && existing.seq > mySeq) return state;
			return {
				...state,
				byDocId: {
					...state.byDocId,
					[document.docId]: { seq: mySeq, document },
				},
			};
		});
	} catch (error) {
		console.error("[inbox] refresh failed", path, error);
	}
}

function isInside(root: string, path: string): boolean {
	const base = root.endsWith("/") ? root : `${root}/`;
	return path.startsWith(base);
}

/**
 * Mounted once in App: loads the open workspace's threads in the background
 * (the Inbox badge needs the count even when the Inbox isn't shown) and keeps
 * them live from the comments-changed event — no polling.
 */
export function useInboxSync(): void {
	const workspacePath = useStoreValue(workspacePathStore) ?? null;
	useEffect(() => {
		void loadInbox(workspacePath);
	}, [workspacePath]);
	useEffect(
		() => desktopApi.onCommentsChanged((path) => refreshInboxPath(path)),
		[],
	);
}

// --- prefs (per workspace, persisted through workspaceStore) ---------------

export function getInboxPrefs(workspacePath: string | null): InboxPrefs {
	if (!workspacePath) return DEFAULT_INBOX_PREFS;
	return workspaceStore.get().inboxPrefs[workspacePath] ?? DEFAULT_INBOX_PREFS;
}

export function setInboxPrefs(
	workspacePath: string | null,
	edit: Partial<InboxPrefs>,
): void {
	if (!workspacePath) return;
	workspaceStore.set((state) => ({
		...state,
		inboxPrefs: {
			...state.inboxPrefs,
			[workspacePath]: { ...getInboxPrefs(workspacePath), ...edit },
		},
	}));
}

export function useInboxPrefs(): InboxPrefs {
	const workspacePath = useStoreValue(workspacePathStore) ?? null;
	const stored = useStoreValue(workspaceStore, (workspace) =>
		workspacePath ? workspace.inboxPrefs[workspacePath] : undefined,
	);
	return stored ?? DEFAULT_INBOX_PREFS;
}

// --- read state (per workspace, persisted locally through workspaceStore) ---

function setReadState(
	workspacePath: string,
	edit: (state: InboxReadState) => InboxReadState,
): void {
	const current = workspaceStore.get().inboxRead[workspacePath];
	if (!current) return;
	const next = edit(current);
	if (next === current) return;
	workspaceStore.set((state) => ({
		...state,
		inboxRead: { ...state.inboxRead, [workspacePath]: next },
	}));
}

/**
 * After a full listing: the first time a workspace's Inbox loads, start
 * tracking now (existing threads count as read, no flood); afterwards drop
 * entries for threads that were deleted.
 */
function syncReadStateAfterListing(workspacePath: string): void {
	if (!workspaceStore.get().inboxRead[workspacePath]) {
		workspaceStore.set((state) => ({
			...state,
			inboxRead: {
				...state.inboxRead,
				[workspacePath]: initialReadState(Date.now()),
			},
		}));
		return;
	}
	const rows = buildInboxRows(
		Object.values(inboxStore.get().byDocId).map((entry) => entry.document),
	);
	setReadState(workspacePath, (state) => pruneReadState(state, rows));
}

export function markThreadRead(row: InboxRow): void {
	const workspacePath = workspacePathStore.get();
	if (workspacePath)
		setReadState(workspacePath, (state) => markRead(state, row, Date.now()));
}

export function markThreadUnread(row: InboxRow): void {
	const workspacePath = workspacePathStore.get();
	if (workspacePath)
		setReadState(workspacePath, (state) => markUnread(state, row));
}

export function markAllThreadsRead(rows: readonly InboxRow[]): void {
	const workspacePath = workspacePathStore.get();
	if (workspacePath)
		setReadState(workspacePath, (state) =>
			markAllRead(state, rows, Date.now()),
		);
}

/** Null until the workspace's Inbox has loaded once (nothing counts as unread before that). */
export function useInboxReadState(): InboxReadState | null {
	const workspacePath = useStoreValue(workspacePathStore) ?? null;
	return (
		useStoreValue(workspaceStore, (workspace) =>
			workspacePath ? workspace.inboxRead[workspacePath] : undefined,
		) ?? null
	);
}
