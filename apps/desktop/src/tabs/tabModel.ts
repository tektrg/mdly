/**
 * Document tabs — the ONE pure model (per window). Shared by the renderer
 * (optimistic mirror), the main process (owner + persistence), the agent MCP
 * tools and the AppleScript bridge. No I/O, no Electron, no React: every
 * transition is `reduceTabs(state, action)` and proven headless in
 * `tabModel.test.ts`.
 *
 * `activeId` is the window's *current* tab: the one a plain click navigates
 * in. Whether a document is on screen at all is the viewer's own
 * `requestedPath` (one status owner): the table can be showing while a tab is
 * still current, exactly like a browser's current tab behind a dialog.
 */

export type Tab = {
	id: string;
	/** Absolute path of the note. */
	path: string;
	/** Display name: the file name without its Markdown extension. */
	title: string;
	/** The note is gone from disk (deleted here or externally). */
	deleted?: boolean;
};

export type ClosedTab = Tab & { index: number };

export type TabsState = {
	tabs: Tab[];
	activeId: string | null;
	/** Most recent last; ⌘⇧T pops it. */
	closed: ClosedTab[];
};

export const MAX_CLOSED_TABS = 20;
/** Hard cap so a runaway agent/script can't grow a window without bound. */
export const MAX_TABS = 200;

export const EMPTY_TABS: TabsState = { tabs: [], activeId: null, closed: [] };

export type TabAction =
	/** Plain open (click): focus the note's tab, else reuse the current tab, else open one. */
	| { type: "navigate"; path: string; id: string }
	/** ⌘-click (focus false) / ⌘⇧-click, "Open in New Tab", agent `open_in_tab`. */
	| { type: "open"; path: string; id: string; focus: boolean }
	| { type: "activate"; id: string }
	/** ⌘1…⌘8 = index 0…7; ⌘9 passes -1 = last tab. */
	| { type: "activateIndex"; index: number }
	/** ⌃Tab (+1) / ⌃⇧Tab (-1), wrapping. */
	| { type: "cycle"; delta: 1 | -1 }
	| { type: "close"; id: string }
	| { type: "closeOthers"; id: string }
	/** Drag drop + ⌃⇧←/→ twin: move `id` before `beforeId` (null = end). */
	| { type: "reorder"; id: string; beforeId: string | null }
	| { type: "restoreClosed" }
	/** A note (or a folder, `isFolder`) was renamed/moved: its tabs follow. */
	| { type: "renamePath"; from: string; to: string; isFolder?: boolean }
	/** A note or folder was deleted: its tabs are marked, not closed. */
	| { type: "deletePath"; path: string; isFolder?: boolean }
	/** After a listing: marks missing notes deleted, revives ones that came back. */
	| { type: "syncExisting"; paths: readonly string[] }
	| { type: "replace"; state: TabsState };

const MARKDOWN_EXT = /\.(md|markdown|mdown)$/i;

export function titleForPath(path: string): string {
	const base = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
	return base.replace(MARKDOWN_EXT, "") || base;
}

function makeTab(id: string, path: string): Tab {
	return { id, path, title: titleForPath(path) };
}

function underFolder(path: string, folder: string): boolean {
	const prefix = folder.endsWith("/") ? folder : `${folder}/`;
	return path.startsWith(prefix);
}

function insertAfterActive(state: TabsState, tab: Tab): Tab[] {
	const at = state.tabs.findIndex((t) => t.id === state.activeId);
	const next = [...state.tabs];
	next.splice(at < 0 ? next.length : at + 1, 0, tab);
	return next;
}

/** The tab to land on when `index` was closed: the right neighbour, else the left. */
function neighbourAfterClose(tabs: Tab[], index: number): string | null {
	return (tabs[index] ?? tabs[index - 1])?.id ?? null;
}

function pushClosed(closed: ClosedTab[], tab: Tab, index: number) {
	return [...closed, { ...tab, index }].slice(-MAX_CLOSED_TABS);
}

export function reduceTabs(state: TabsState, action: TabAction): TabsState {
	switch (action.type) {
		case "navigate": {
			const existing = state.tabs.find((t) => t.path === action.path);
			if (existing) {
				// A note that opened fine exists again (undo delete, restored file).
				const tabs = existing.deleted
					? state.tabs.map((t) => (t === existing ? makeTab(t.id, t.path) : t))
					: state.tabs;
				return existing.id === state.activeId && tabs === state.tabs
					? state
					: { ...state, tabs, activeId: existing.id };
			}
			const active = state.tabs.find((t) => t.id === state.activeId);
			if (active) {
				return {
					...state,
					tabs: state.tabs.map((t) =>
						t.id === active.id ? makeTab(t.id, action.path) : t,
					),
				};
			}
			if (state.tabs.length >= MAX_TABS) return state;
			const tab = makeTab(action.id, action.path);
			return { ...state, tabs: [...state.tabs, tab], activeId: tab.id };
		}
		case "open": {
			const existing = state.tabs.find((t) => t.path === action.path);
			if (existing) {
				return action.focus && existing.id !== state.activeId
					? { ...state, activeId: existing.id }
					: state;
			}
			if (state.tabs.length >= MAX_TABS) return state;
			const tab = makeTab(action.id, action.path);
			return {
				...state,
				tabs: insertAfterActive(state, tab),
				// A background open into an empty window still needs a current tab.
				activeId:
					action.focus || state.activeId === null ? tab.id : state.activeId,
			};
		}
		case "activate":
			return state.activeId === action.id ||
				!state.tabs.some((t) => t.id === action.id)
				? state
				: { ...state, activeId: action.id };
		case "activateIndex": {
			const index = action.index < 0 ? state.tabs.length - 1 : action.index;
			const tab = state.tabs[index];
			return tab ? reduceTabs(state, { type: "activate", id: tab.id }) : state;
		}
		case "cycle": {
			if (state.tabs.length < 2) return state;
			const at = state.tabs.findIndex((t) => t.id === state.activeId);
			const n = state.tabs.length;
			const next =
				state.tabs[((((at < 0 ? 0 : at) + action.delta) % n) + n) % n];
			return { ...state, activeId: next.id };
		}
		case "close": {
			const index = state.tabs.findIndex((t) => t.id === action.id);
			if (index < 0) return state;
			const tab = state.tabs[index];
			const tabs = state.tabs.filter((t) => t.id !== action.id);
			return {
				tabs,
				activeId:
					state.activeId === action.id
						? neighbourAfterClose(tabs, index)
						: state.activeId,
				closed: pushClosed(state.closed, tab, index),
			};
		}
		case "closeOthers": {
			const keep = state.tabs.find((t) => t.id === action.id);
			if (!keep) return state;
			let closed = state.closed;
			state.tabs.forEach((t, index) => {
				if (t.id !== keep.id) closed = pushClosed(closed, t, index);
			});
			return { tabs: [keep], activeId: keep.id, closed };
		}
		case "reorder": {
			const from = state.tabs.findIndex((t) => t.id === action.id);
			if (from < 0 || action.beforeId === action.id) return state;
			const moving = state.tabs[from];
			const rest = state.tabs.filter((t) => t.id !== action.id);
			const at =
				action.beforeId === null
					? rest.length
					: rest.findIndex((t) => t.id === action.beforeId);
			if (at < 0) return state;
			const tabs = [...rest.slice(0, at), moving, ...rest.slice(at)];
			return tabs.every((t, i) => t === state.tabs[i])
				? state
				: { ...state, tabs };
		}
		case "restoreClosed": {
			const last = state.closed[state.closed.length - 1];
			if (!last) return state;
			const closed = state.closed.slice(0, -1);
			const { index, ...tab } = last;
			const existing = state.tabs.find((t) => t.path === tab.path);
			if (existing) return { ...state, closed, activeId: existing.id };
			const tabs = [...state.tabs];
			tabs.splice(Math.min(index, tabs.length), 0, tab);
			return { tabs, activeId: tab.id, closed };
		}
		case "renamePath": {
			const move = (path: string) =>
				path === action.from
					? action.to
					: action.isFolder && underFolder(path, action.from)
						? action.to + path.slice(action.from.length)
						: null;
			let changed = false;
			const tabs = state.tabs.map((t) => {
				const to = move(t.path);
				if (to === null) return t;
				changed = true;
				return makeTab(t.id, to);
			});
			const closed = state.closed.map((t) => {
				const to = move(t.path);
				return to === null ? t : { ...makeTab(t.id, to), index: t.index };
			});
			return changed || closed.some((t, i) => t !== state.closed[i])
				? { ...state, tabs, closed }
				: state;
		}
		case "deletePath": {
			const hit = (path: string) =>
				path === action.path ||
				(action.isFolder === true && underFolder(path, action.path));
			if (!state.tabs.some((t) => hit(t.path) && !t.deleted)) return state;
			return {
				...state,
				tabs: state.tabs.map((t) =>
					hit(t.path) && !t.deleted ? { ...t, deleted: true } : t,
				),
			};
		}
		case "syncExisting": {
			const present = new Set(action.paths);
			let changed = false;
			const tabs = state.tabs.map((t) => {
				const gone = !present.has(t.path);
				if (gone === Boolean(t.deleted)) return t;
				changed = true;
				if (gone) return { ...t, deleted: true };
				const { deleted: _deleted, ...alive } = t;
				return alive;
			});
			return changed ? { ...state, tabs } : state;
		}
		case "replace":
			return normalizeTabs(action.state);
		default:
			// Unknown action from an older/newer peer over IPC: ignore it.
			return state;
	}
}

export function activeTab(state: TabsState): Tab | null {
	return state.tabs.find((t) => t.id === state.activeId) ?? null;
}

/**
 * Accepts anything (a persisted file, an IPC payload) and returns a valid
 * state: unknown shapes dropped, duplicate ids/paths removed, a dangling
 * `activeId` repaired.
 */
export function normalizeTabs(raw: unknown): TabsState {
	if (!raw || typeof raw !== "object") return EMPTY_TABS;
	const value = raw as Partial<Record<keyof TabsState, unknown>>;
	const seenIds = new Set<string>();
	const seenPaths = new Set<string>();
	const tabs: Tab[] = [];
	for (const item of Array.isArray(value.tabs) ? value.tabs : []) {
		if (!item || typeof item !== "object") continue;
		const { id, path, deleted } = item as Record<string, unknown>;
		if (typeof id !== "string" || typeof path !== "string" || !path) continue;
		if (seenIds.has(id) || seenPaths.has(path)) continue;
		seenIds.add(id);
		seenPaths.add(path);
		tabs.push(
			deleted === true ? { ...makeTab(id, path), deleted } : makeTab(id, path),
		);
		if (tabs.length >= MAX_TABS) break;
	}
	const closed: ClosedTab[] = [];
	for (const item of Array.isArray(value.closed) ? value.closed : []) {
		if (!item || typeof item !== "object") continue;
		const { id, path, index } = item as Record<string, unknown>;
		if (typeof id !== "string" || typeof path !== "string" || !path) continue;
		closed.push({
			...makeTab(id, path),
			index: typeof index === "number" && index >= 0 ? Math.floor(index) : 0,
		});
	}
	const activeId =
		typeof value.activeId === "string" &&
		tabs.some((t) => t.id === value.activeId)
			? value.activeId
			: (tabs[0]?.id ?? null);
	return { tabs, activeId, closed: closed.slice(-MAX_CLOSED_TABS) };
}

/** Builds the `mdly://open` URL AppleScript and MacLanes see for a tab. */
export function tabUrl(workspace: string | null, path: string): string {
	const params = new URLSearchParams();
	if (workspace) params.set("workspace", workspace);
	params.set("path", path);
	return `mdly://open?${params.toString()}`;
}

let idCounter = 0;
/** Ids only need to be unique within one window's lifetime + its persisted file. */
export function newTabId(): string {
	idCounter += 1;
	return `t${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * The path line of a tab's tooltip: relative to the workspace when the note is
 * inside it, else absolute with the home folder shortened to `~`.
 */
export function tabPathLabel(
	path: string,
	workspacePath: string | null,
): string {
	if (workspacePath) {
		const root = workspacePath.endsWith("/")
			? workspacePath
			: `${workspacePath}/`;
		if (path.startsWith(root)) return path.slice(root.length);
	}
	return path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}
