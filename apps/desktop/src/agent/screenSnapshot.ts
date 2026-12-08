/**
 * "What is the human looking at?" — the screen snapshot the renderer publishes
 * to the main process for the `get_screen` agent tool. Pure: no DOM, no
 * Electron, so the renderer (builder), main (sanitizer) and tests share it.
 */

/**
 * - `home`: no workspace and no note (the welcome screen).
 * - `note`: a Markdown note is open (alone, or beside the peek list).
 * - `table`: the workspace's unsaved "All documents" list/board/calendar.
 * - `view`: a saved view's list/board/calendar.
 * - `plugin`: a plugin's sidebar screen (maybe drilled into one row).
 */
export type ScreenKind = "home" | "note" | "table" | "view" | "plugin";

export const SCREEN_KINDS: readonly ScreenKind[] = [
	"home",
	"note",
	"table",
	"view",
	"plugin",
];

/** Selected text beyond this is cut (and flagged); an agent wants context, not a dump. */
export const SCREEN_SELECTION_MAX_CHARS = 2000;

export interface ScreenSnapshot {
	kind: ScreenKind;
	title: string;
	/** Absolute path of the open note (`note`, or a note shown inside a plugin screen). */
	path?: string;
	/** Absolute path of the open workspace folder. */
	workspaceRoot?: string;
	/** Saved view the list shows (`view`, or the peek list beside a `note`). */
	viewId?: string;
	viewName?: string;
	/** table / board / calendar. */
	layout?: string;
	/** The list's live search text, when non-empty. */
	filter?: string;
	pluginId?: string;
	screenId?: string;
	/** Row the plugin screen is drilled into. */
	drillRowId?: string;
	selection?: { text: string; truncated?: boolean };
	scroll?: { topHeading?: string; percent: number };
	/** Epoch ms when the renderer took the snapshot. */
	updatedAt: number;
}

export interface ScreenInputs {
	workspaceRoot: string | null;
	/** Note the viewer is showing or loading (`viewer.requestedPath`). */
	notePath: string | null;
	plugin: {
		pluginId: string;
		screenId: string;
		drillRowId?: string | null;
	} | null;
	savedView: { id: string; name: string; layout?: string } | null;
	unsavedLayout?: string;
	filter?: string;
	selectionText?: string | null;
	scroll?: { topHeading?: string | null; percent: number } | null;
	now: number;
}

const basename = (filePath: string) =>
	filePath.split(/[\\/]/).filter(Boolean).pop() ?? filePath;

export function noteTitle(filePath: string): string {
	return basename(filePath).replace(/\.(md|markdown|mdx)$/i, "");
}

export function clampSelection(
	text: string | null | undefined,
): ScreenSnapshot["selection"] | undefined {
	if (typeof text !== "string") return undefined;
	const trimmed = text.trim();
	if (trimmed.length === 0) return undefined;
	if (trimmed.length <= SCREEN_SELECTION_MAX_CHARS) return { text: trimmed };
	return {
		text: trimmed.slice(0, SCREEN_SELECTION_MAX_CHARS),
		truncated: true,
	};
}

function clampPercent(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.round(Math.min(100, Math.max(0, value)));
}

/** Decides the screen kind from app state; the rules mirror App.tsx / MainPanel.tsx routing. */
export function buildScreenSnapshot(input: ScreenInputs): ScreenSnapshot {
	const base: Partial<ScreenSnapshot> = {};
	if (input.workspaceRoot) base.workspaceRoot = input.workspaceRoot;
	let snapshot: ScreenSnapshot;
	if (input.plugin) {
		snapshot = {
			...base,
			kind: "plugin",
			title: input.plugin.screenId,
			pluginId: input.plugin.pluginId,
			screenId: input.plugin.screenId,
			...(input.plugin.drillRowId
				? { drillRowId: input.plugin.drillRowId }
				: {}),
			...(input.notePath ? { path: input.notePath } : {}),
			updatedAt: input.now,
		};
	} else if (input.notePath) {
		snapshot = {
			...base,
			kind: "note",
			title: noteTitle(input.notePath),
			path: input.notePath,
			...(input.savedView
				? { viewId: input.savedView.id, viewName: input.savedView.name }
				: {}),
			updatedAt: input.now,
		};
	} else if (!input.workspaceRoot) {
		snapshot = { kind: "home", title: "Welcome", updatedAt: input.now };
	} else if (input.savedView) {
		snapshot = {
			...base,
			kind: "view",
			title: input.savedView.name,
			viewId: input.savedView.id,
			viewName: input.savedView.name,
			...(input.savedView.layout ? { layout: input.savedView.layout } : {}),
			updatedAt: input.now,
		};
	} else {
		snapshot = {
			...base,
			kind: "table",
			title: "All documents",
			...(input.unsavedLayout ? { layout: input.unsavedLayout } : {}),
			updatedAt: input.now,
		};
	}
	if (
		(snapshot.kind === "table" || snapshot.kind === "view") &&
		input.filter?.trim()
	) {
		snapshot.filter = input.filter.trim().slice(0, 500);
	}
	// Selection and scroll only mean something where a note is on screen.
	if (snapshot.path) {
		const selection = clampSelection(input.selectionText);
		if (selection) snapshot.selection = selection;
		if (input.scroll) {
			snapshot.scroll = {
				percent: clampPercent(input.scroll.percent),
				...(input.scroll.topHeading
					? { topHeading: input.scroll.topHeading.slice(0, 200) }
					: {}),
			};
		}
	}
	return snapshot;
}

const str = (value: unknown, max = 4096): string | undefined =>
	typeof value === "string" && value.length > 0
		? value.slice(0, max)
		: undefined;

/**
 * Main-process side: validates what arrived over IPC. Anything malformed is
 * dropped rather than trusted; an unusable payload yields null.
 */
export function sanitizeScreenSnapshot(raw: unknown): ScreenSnapshot | null {
	if (!raw || typeof raw !== "object") return null;
	const r = raw as Record<string, unknown>;
	if (!SCREEN_KINDS.includes(r.kind as ScreenKind)) return null;
	const out: ScreenSnapshot = {
		kind: r.kind as ScreenKind,
		title: str(r.title, 500) ?? "",
		updatedAt:
			typeof r.updatedAt === "number" && Number.isFinite(r.updatedAt)
				? r.updatedAt
				: Date.now(),
	};
	for (const key of [
		"path",
		"workspaceRoot",
		"viewId",
		"viewName",
		"layout",
		"filter",
		"pluginId",
		"screenId",
		"drillRowId",
	] as const) {
		const value = str(r[key]);
		if (value !== undefined) out[key] = value;
	}
	const sel = r.selection as Record<string, unknown> | undefined;
	const selection = clampSelection(
		sel && typeof sel === "object" ? (sel.text as string) : undefined,
	);
	if (selection) {
		if (sel?.truncated === true) selection.truncated = true;
		out.selection = selection;
	}
	const scroll = r.scroll as Record<string, unknown> | undefined;
	if (
		scroll &&
		typeof scroll === "object" &&
		typeof scroll.percent === "number"
	) {
		const heading = str(scroll.topHeading, 200);
		out.scroll = {
			percent: clampPercent(scroll.percent),
			...(heading ? { topHeading: heading } : {}),
		};
	}
	return out;
}
