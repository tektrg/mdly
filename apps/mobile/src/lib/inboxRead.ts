import {
	buildInboxRows,
	buildWorkspaceInbox,
	type InboxReadState,
	type InboxRow,
	isNotePath,
	markAllRead,
	markRead,
	markUnread,
	pruneReadState,
	unreadKeys,
} from "@mdly/team-view";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { markKeyRead, restoreReadState } from "../model/inboxReadState";
import { useSession, useWorkspaceSync } from "./appState";
import { listFileMeta, loadInboxRead, saveInboxRead, sidecars } from "./cache";
import { phoneAuthor } from "./docComments";

/**
 * Inbox read state per workspace, shared by every screen (list badge, Inbox,
 * note). In memory + SQLite (cache.ts `inbox_read`); never synced.
 */
const states = new Map<string, InboxReadState>();
const loading = new Map<string, Promise<void>>();
const lastRows = new Map<string, InboxRow[]>();
const listeners = new Set<() => void>();

function emit() {
	for (const l of listeners) l();
}

function ensureLoaded(ws: string): void {
	if (states.has(ws) || loading.has(ws)) return;
	loading.set(
		ws,
		loadInboxRead(ws)
			.catch(() => null)
			.then((raw) => {
				const state = restoreReadState(raw, Date.now());
				states.set(ws, state);
				loading.delete(ws);
				if (raw === null) void saveInboxRead(ws, state).catch(() => {});
				emit();
			}),
	);
}

function update(ws: string, next: (s: InboxReadState) => InboxReadState) {
	const current = states.get(ws);
	if (!current) return;
	const updated = next(current);
	if (updated === current) return;
	states.set(ws, updated);
	void saveInboxRead(ws, updated).catch(() => {});
	emit();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Forget in-memory state (sign-out: SQLite is wiped by forgetEverything). */
export function resetInboxRead(): void {
	states.clear();
	lastRows.clear();
	emit();
}

/** Opening or replying to a thread from the note screen. */
export function markThreadRead(ws: string, key: string): void {
	update(ws, (s) => markKeyRead(s, key, lastRows.get(ws) ?? [], Date.now()));
}

/** The workspace's Inbox rows (rebuilt when the cache changes) plus read state and actions. */
export function useInbox(ws: string) {
	const { dataVersion } = useWorkspaceSync(ws);
	const { session } = useSession();
	const me = useMemo(
		() => (session ? phoneAuthor(session.user) : null),
		[session],
	);
	const [rows, setRows] = useState<InboxRow[] | null>(null);
	const readState = useSyncExternalStore(subscribe, () => states.get(ws));

	useEffect(() => ensureLoaded(ws), [ws]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: dataVersion is the "cache changed" signal; re-read on it
	useEffect(() => {
		let live = true;
		void (async () => {
			const [side, meta] = await Promise.all([sidecars(ws), listFileMeta(ws)]);
			const docs = await buildWorkspaceInbox(
				side,
				new Set(meta.map((m) => m.path).filter(isNotePath)),
			);
			if (!live) return;
			const built = buildInboxRows(docs);
			lastRows.set(ws, built);
			setRows(built);
			// Deleted threads drop out of the map (only once the cache has threads).
			if (built.length > 0) update(ws, (s) => pruneReadState(s, built));
		})();
		return () => {
			live = false;
		};
	}, [ws, dataVersion]);

	const unread = useMemo(
		() =>
			rows && readState ? unreadKeys(rows, readState, me) : new Set<string>(),
		[rows, readState, me],
	);

	return {
		rows,
		me,
		unread,
		markRead: (row: InboxRow) =>
			update(ws, (s) => markRead(s, row, Date.now())),
		markUnread: (row: InboxRow) => update(ws, (s) => markUnread(s, row)),
		markAllRead: (list: readonly InboxRow[]) =>
			update(ws, (s) => markAllRead(s, list, Date.now())),
	};
}
