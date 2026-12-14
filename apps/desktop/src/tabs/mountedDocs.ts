import { store } from "@simplestack/store";
import type { ExternalChange } from "../store/state";

/**
 * Warm editors: the last few notes keep their editor mounted (hidden) so a
 * tab switch is instant and keeps cursor, selection, scroll, undo history and
 * the comments panel. The active note is always the most recent entry; older
 * ones fall off the end (LRU) and unmount.
 *
 * The viewer store still describes only the ACTIVE note. A note that stops
 * being active is "parked" here with the viewer fields its editor was built
 * from; reactivating it puts them back, so the editor's `content` prop does
 * not change and the editor is not reset.
 */
export const MAX_MOUNTED_DOCS = 5;

export type ParkedDoc = {
	content: string;
	diskContent: string;
	/** A disk change that landed while hidden: fades in when shown. */
	externalChange: ExternalChange;
};

export type MountedDocs = {
	/** Most recent first. paths[0] is the active (or last active) note. */
	paths: string[];
	parked: Record<string, ParkedDoc>;
	/** Comments panel open, per note (kept even after unmount). */
	commentsOpen: Record<string, boolean>;
};

export const EMPTY_MOUNTED: MountedDocs = {
	paths: [],
	parked: {},
	commentsOpen: {},
};

// ── Pure model ──────────────────────────────────────────────────────

/** Moves `path` to the front; returns the list capped at `cap` and what fell off. */
export function touchLru(
	paths: readonly string[],
	path: string,
	cap = MAX_MOUNTED_DOCS,
): { paths: string[]; evicted: string[] } {
	const next = [path, ...paths.filter((p) => p !== path)];
	return { paths: next.slice(0, cap), evicted: next.slice(cap) };
}

function withoutKeys<T>(record: Record<string, T>, keys: string[]) {
	if (!keys.some((k) => k in record)) return record;
	const next = { ...record };
	for (const k of keys) delete next[k];
	return next;
}

/** `path` becomes the active note: front of the list, no longer parked. */
export function activate(state: MountedDocs, path: string): MountedDocs {
	const { paths, evicted } = touchLru(state.paths, path);
	return {
		...state,
		paths,
		parked: withoutKeys(state.parked, [path, ...evicted]),
	};
}

/** The outgoing active note keeps its editor, hidden. No-op if not mounted. */
export function park(
	state: MountedDocs,
	path: string,
	doc: ParkedDoc,
): MountedDocs {
	if (!state.paths.includes(path)) return state;
	return { ...state, parked: { ...state.parked, [path]: doc } };
}

/** A disk change for a hidden note: its editor takes the new text at once. */
export function applyParkedDisk(
	state: MountedDocs,
	path: string,
	diskContent: string,
): MountedDocs {
	const doc = state.parked[path];
	if (!doc || doc.diskContent === diskContent) return state;
	// Parked notes are saved on park, so the editor holds what disk held.
	// Should a save have failed, the unsaved text still wins (no data loss):
	// the change is picked up on reactivation through the normal conflict path.
	if (doc.content !== doc.diskContent) return state;
	const previousContent =
		doc.externalChange.kind === "applied"
			? doc.externalChange.previousContent
			: doc.content;
	return {
		...state,
		parked: {
			...state.parked,
			[path]: {
				content: diskContent,
				diskContent,
				externalChange: { kind: "applied", previousContent },
			},
		},
	};
}

function matches(candidate: string, path: string, isFolder: boolean) {
	return isFolder
		? candidate === path || candidate.startsWith(`${path}/`)
		: candidate === path;
}

/** Deleted or renamed away: the editor unmounts (a renamed note remounts at its new path). */
export function drop(
	state: MountedDocs,
	path: string,
	isFolder = false,
): MountedDocs {
	const gone = state.paths.filter((p) => matches(p, path, isFolder));
	const goneComments = Object.keys(state.commentsOpen).filter((p) =>
		matches(p, path, isFolder),
	);
	if (gone.length === 0 && goneComments.length === 0) return state;
	return {
		paths: state.paths.filter((p) => !gone.includes(p)),
		parked: withoutKeys(state.parked, gone),
		commentsOpen: withoutKeys(state.commentsOpen, goneComments),
	};
}

export function setCommentsOpenFor(
	state: MountedDocs,
	path: string,
	open: boolean,
): MountedDocs {
	if ((state.commentsOpen[path] ?? false) === open) return state;
	const commentsOpen = { ...state.commentsOpen, [path]: open };
	const keys = Object.keys(commentsOpen);
	// Bounded: forget the oldest entries past a generous cap.
	if (keys.length > 200) delete commentsOpen[keys[0]];
	return { ...state, commentsOpen };
}

// ── Store ───────────────────────────────────────────────────────────

export const mountedDocsStore = store<MountedDocs>(EMPTY_MOUNTED);

const update = (fn: (state: MountedDocs) => MountedDocs) =>
	mountedDocsStore.set(fn(mountedDocsStore.get()));

export function isMounted(path: string): boolean {
	return mountedDocsStore.get().paths.includes(path);
}

export function parkedDoc(path: string): ParkedDoc | undefined {
	return mountedDocsStore.get().parked[path];
}

export function activateMounted(path: string) {
	update((s) => activate(s, path));
}

export function parkMounted(path: string, doc: ParkedDoc) {
	update((s) => park(s, path, doc));
}

export function applyParkedDiskChange(path: string, diskContent: string) {
	update((s) => applyParkedDisk(s, path, diskContent));
}

export function dropMounted(path: string, isFolder = false) {
	update((s) => drop(s, path, isFolder));
}

/** Workspace switch / single-file window / back to the list: everything unmounts. */
export function resetMounted() {
	mountedDocsStore.set(EMPTY_MOUNTED);
}

/** Leaves the comments flags (they outlive the editors). */
export function unmountAll() {
	update((s) => (s.paths.length === 0 ? s : { ...s, paths: [], parked: {} }));
}

export function commentsOpenFor(path: string): boolean {
	return mountedDocsStore.get().commentsOpen[path] ?? false;
}

export function rememberCommentsOpen(path: string, open: boolean) {
	update((s) => setCommentsOpenFor(s, path, open));
}

// ── Comments open by default ────────────────────────────────────────

/** Notes whose comments the user closed this session: they stay closed, even when a comment arrives. */
const commentsDismissed = new Set<string>();

export function dismissComments(path: string) {
	commentsDismissed.add(path);
}

export function commentsDismissedFor(path: string): boolean {
	return commentsDismissed.has(path);
}

/** Comments open by themselves when the note has open threads, unless the user closed them for this note. */
export function shouldAutoOpenComments(state: {
	openThreadCount: number;
	open: boolean;
	dismissed: boolean;
}): boolean {
	return state.openThreadCount > 0 && !state.open && !state.dismissed;
}

// ── Selection memory for unmounted notes ────────────────────────────

const selectionByPath = new Map<string, { anchor: number; head: number }>();

export function rememberSelection(
	path: string,
	selection: { anchor: number; head: number },
) {
	selectionByPath.delete(path);
	selectionByPath.set(path, selection);
	if (selectionByPath.size > 200) {
		const oldest = selectionByPath.keys().next().value;
		if (oldest !== undefined) selectionByPath.delete(oldest);
	}
}

export function takeSelection(path: string) {
	const selection = selectionByPath.get(path);
	selectionByPath.delete(path);
	return selection;
}
