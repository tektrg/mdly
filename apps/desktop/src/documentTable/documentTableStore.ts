import { store } from "@simplestack/store";
import type { ViewNameResult } from "@tektrg/table-core";
import { workspacePathStore, workspaceStore } from "../store/state";
import {
	type ColumnOrderKey,
	columnOrderEdit,
	moveInColumnOrder,
	resolveColumnOrder,
} from "./columnOrder";
import {
	getGlobalBuiltinColumnOrder,
	resetDocumentTableLayout,
} from "./documentTableLayout";
import {
	createDefaultSessionView,
	type DocumentTableSessionView,
	type DocumentTableSort,
	type DocumentTableSortColumn,
	toggleSort,
} from "./documentTableView";
import {
	getSavedViews,
	getWorkspaceSavedViews,
	savedViewsStore,
	updateSavedViews,
	validateSavedViewName,
} from "./documentViewsFileStore";
import type { NavDensityMode } from "./navDensity";
import { pruneDeletedSavedViewGroups } from "./navExpandedGroups";
import type { NavGroupBy, NavViewMode } from "./navGroupTree";
import {
	groupByToViewId,
	type NavViewId,
	viewIdToGroupBy,
} from "./navHiddenViews";
import {
	getNavViewFilter,
	navFilterViewKey,
	pruneDeletedSavedViewFilters,
	setNavViewFilter,
} from "./navViewFilters";
import { getNavViewSort, setNavViewSort } from "./navViewSort";
import {
	type BoardViewSettings,
	type DocumentGroupBy,
	type DocumentViewLayout,
	type DocumentViewType,
	EMPTY_WORKSPACE_DOCUMENT_VIEWS,
	type PropertyFilter,
	type SavedDocumentView,
	sameFilter,
	sanitizeListDensity,
	type WorkspaceDocumentViews,
} from "./properties/documentViews";
import type { PropertyFieldId } from "./properties/propertyFields";
import { isSavedViewIconName } from "./savedViewIcons";
import { cardFields, toggleField } from "./viewFields";

/**
 * The session's document-table view (filter text, grouping, mode). Sort is not
 * here: it is persisted per nav view (`navViewSort.ts`) and composed in by
 * `useDocumentTableRows`.
 *
 * Declared **outside** `appStore`. The filter text shown here is the live,
 * per-keystroke value; it is remembered per view (`navViewFilters.ts`, local
 * storage only) through a debounced write, so typing never hits persistence
 * on every keystroke. (This replaces the old "filter is transient" rule: the
 * user chose per-view, restart-surviving search text.)
 */
export const documentTableViewStore = store<DocumentTableSessionView>(
	createDefaultSessionView(),
);

/** Delay before a typed filter is written to local storage. */
export const FILTER_PERSIST_DEBOUNCE_MS = 300;

let pendingFilterWrite: {
	workspacePath: string | null;
	viewKey: string;
	text: string;
} | null = null;
let pendingFilterTimer: ReturnType<typeof setTimeout> | null = null;

function currentFilterViewKey(): string {
	const view = documentTableViewStore.get();
	return navFilterViewKey(
		view.activeSavedViewId,
		groupByToViewId(view.groupBy),
	);
}

/** Writes a pending (debounced) filter now. Called on view switch and quit. */
export function flushDocumentTableFilter() {
	if (pendingFilterTimer !== null) clearTimeout(pendingFilterTimer);
	pendingFilterTimer = null;
	const write = pendingFilterWrite;
	pendingFilterWrite = null;
	if (write) setNavViewFilter(write.workspacePath, write.viewKey, write.text);
}

export function setDocumentTableFilter(filter: string) {
	documentTableViewStore.set((view) => ({ ...view, filter }));
	pendingFilterWrite = {
		workspacePath: currentWorkspacePath(),
		viewKey: currentFilterViewKey(),
		text: filter,
	};
	if (pendingFilterTimer !== null) clearTimeout(pendingFilterTimer);
	pendingFilterTimer = setTimeout(
		flushDocumentTableFilter,
		FILTER_PERSIST_DEBOUNCE_MS,
	);
}

/** Workspace + view whose remembered text the box currently shows. */
let filterScope: string | null = null;

/**
 * Whenever the view (or workspace) changes, any pending text is written to the
 * view it was typed in, then the new view's remembered text (or "") is shown.
 */
function syncFilterToView() {
	const workspacePath = currentWorkspacePath();
	const viewKey = currentFilterViewKey();
	const scope = `${workspacePath ?? ""}\u0000${viewKey}`;
	if (scope === filterScope) return;
	filterScope = scope;
	flushDocumentTableFilter();
	const text = getNavViewFilter(workspacePath, viewKey);
	if (documentTableViewStore.get().filter !== text) {
		documentTableViewStore.set((view) => ({ ...view, filter: text }));
	}
}

// --- saved views (design note phase 3) -----------------------------------
//
// One rule for every edit below: while a saved view is active the edit is
// written INTO that view (it persists, Notion-style); otherwise it lands on the
// unsaved "All documents" view — chips and grouping for the session only,
// columns and sort persisted as before. "Save view" snapshots the current one.

function currentWorkspacePath(): string | null {
	return workspacePathStore.get() ?? null;
}

/**
 * The workspace's views: saved views from the views file store
 * (`documentViewsFileStore.ts`), the unsaved view's columns from localStorage.
 */
export function getWorkspaceDocumentViews(
	workspacePath: string | null,
): WorkspaceDocumentViews {
	if (!workspacePath) return EMPTY_WORKSPACE_DOCUMENT_VIEWS;
	const entry = workspaceStore.get().documentViews[workspacePath];
	return {
		propertyColumns:
			entry?.propertyColumns ?? EMPTY_WORKSPACE_DOCUMENT_VIEWS.propertyColumns,
		...(entry?.columnOrder ? { columnOrder: entry.columnOrder } : {}),
		...(entry?.listDensityByView
			? { listDensityByView: entry.listDensityByView }
			: {}),
		saved: getSavedViews(workspacePath),
	};
}

/** Built-in ("All documents") view state only — never saved views (R12). */
function writeWorkspaceDocumentViews(
	workspacePath: string,
	update: (views: WorkspaceDocumentViews) => WorkspaceDocumentViews,
) {
	workspaceStore.set((state) => ({
		...state,
		documentViews: {
			...state.documentViews,
			[workspacePath]: update(
				state.documentViews[workspacePath] ?? EMPTY_WORKSPACE_DOCUMENT_VIEWS,
			),
		},
	}));
}

/** The saved view the session is showing, or null (also when it was deleted). */
export function getActiveSavedView(): SavedDocumentView | null {
	const id = documentTableViewStore.get().activeSavedViewId;
	if (!id) return null;
	return (
		getWorkspaceDocumentViews(currentWorkspacePath()).saved.find(
			(view) => view.id === id,
		) ?? null
	);
}

type ViewEdit = Partial<
	Pick<
		SavedDocumentView,
		| "sort"
		| "filters"
		| "groupBy"
		| "propertyColumns"
		| "columnOrder"
		| "listDensity"
		| keyof DocumentViewLayout
	>
>;

const LAYOUT_KEYS: readonly (keyof DocumentViewLayout)[] = [
	"viewType",
	"boardField",
	"calendarField",
	"board",
];

function layoutEditOf(edit: ViewEdit): Partial<DocumentViewLayout> | null {
	const layoutEdit: Partial<DocumentViewLayout> = {};
	for (const key of LAYOUT_KEYS) {
		if (edit[key] !== undefined)
			Object.assign(layoutEdit, { [key]: edit[key] });
	}
	return Object.keys(layoutEdit).length > 0 ? layoutEdit : null;
}

function editCurrentView(edit: ViewEdit) {
	const workspacePath = currentWorkspacePath();
	const saved = getActiveSavedView();
	if (saved && workspacePath) {
		updateSavedViews(workspacePath, (views) =>
			views.map((view) => {
				if (view.id !== saved.id) return view;
				const next = { ...view, ...edit };
				if ("columnOrder" in edit && edit.columnOrder === undefined) {
					delete next.columnOrder;
				}
				if ("listDensity" in edit && edit.listDensity === undefined) {
					delete next.listDensity;
				}
				return next;
			}),
		);
		return;
	}
	const layoutEdit = layoutEditOf(edit);
	if (layoutEdit) {
		documentTableViewStore.set((view) => ({
			...view,
			layout: { ...view.layout, ...layoutEdit },
		}));
	}
	if (edit.filters !== undefined || edit.groupBy !== undefined) {
		documentTableViewStore.set((view) => ({
			...view,
			...(edit.filters !== undefined ? { propertyFilters: edit.filters } : {}),
			...(edit.groupBy !== undefined
				? { propertyGroupBy: edit.groupBy, groupBy: null }
				: {}),
		}));
	}
	if ("listDensity" in edit && workspacePath) {
		const viewId = groupByToViewId(documentTableViewStore.get().groupBy);
		writeWorkspaceDocumentViews(workspacePath, (views) => {
			const byView = { ...views.listDensityByView };
			if (edit.listDensity === undefined) delete byView[viewId];
			else byView[viewId] = edit.listDensity;
			const { listDensityByView: _old, ...next } = views;
			return Object.keys(byView).length > 0
				? { ...next, listDensityByView: byView }
				: next;
		});
	}
	if (
		(edit.propertyColumns !== undefined || "columnOrder" in edit) &&
		workspacePath
	) {
		writeWorkspaceDocumentViews(workspacePath, (views) => {
			const next = { ...views };
			if (edit.propertyColumns !== undefined) {
				next.propertyColumns = edit.propertyColumns;
			}
			if ("columnOrder" in edit) {
				if (edit.columnOrder === undefined) delete next.columnOrder;
				else next.columnOrder = edit.columnOrder;
			}
			return next;
		});
	}
	if (edit.sort !== undefined) {
		setNavViewSort(
			workspacePath,
			groupByToViewId(documentTableViewStore.get().groupBy),
			edit.sort,
		);
	}
}

/** The current view's sort, saved view first. */
export function getCurrentViewSort(): DocumentTableSort {
	return (
		getActiveSavedView()?.sort ??
		getNavViewSort(
			currentWorkspacePath(),
			groupByToViewId(documentTableViewStore.get().groupBy),
		)
	);
}

function getCurrentPropertyFilters(): PropertyFilter[] {
	return (
		getActiveSavedView()?.filters ??
		documentTableViewStore.get().propertyFilters
	);
}

export function getCurrentPropertyColumns(): PropertyFieldId[] {
	return (
		getActiveSavedView()?.propertyColumns ??
		getWorkspaceDocumentViews(currentWorkspacePath()).propertyColumns
	);
}

export function getCurrentViewLayout(): DocumentViewLayout {
	const saved = getActiveSavedView();
	if (!saved) return documentTableViewStore.get().layout;
	return {
		viewType: saved.viewType,
		boardField: saved.boardField,
		calendarField: saved.calendarField,
		board: saved.board,
	};
}

/** The current view's list shape: a locked tier, or `auto` (follows the width). */
export function getCurrentListDensity(): NavDensityMode {
	const saved = getActiveSavedView();
	if (saved) return saved.listDensity ?? "auto";
	const viewId = groupByToViewId(documentTableViewStore.get().groupBy);
	return (
		getWorkspaceDocumentViews(currentWorkspacePath()).listDensityByView?.[
			viewId
		] ?? "auto"
	);
}

/** "Shape" menu: locks the current view's list shape; `auto` clears the lock. */
export function setCurrentListDensity(mode: NavDensityMode) {
	editCurrentView({ listDensity: sanitizeListDensity(mode) });
}

/** Table / Board / Calendar switcher: edits the current view (saved views persist it). */
export function setDocumentViewType(viewType: DocumentViewType) {
	editCurrentView({ viewType });
}

export function setBoardField(boardField: PropertyFieldId | null) {
	editCurrentView({ boardField });
}

/** Board columns/cards arrangement: edits the current view (saved views persist it). */
export function updateBoardSettings(
	update: (settings: BoardViewSettings) => BoardViewSettings,
) {
	editCurrentView({ board: update(getCurrentViewLayout().board) });
}

export function setCalendarField(calendarField: PropertyFieldId | null) {
	editCurrentView({ calendarField });
}

/** Header-click sort: edits the current view's sort only. */
export function toggleDocumentTableSort(column: DocumentTableSortColumn) {
	editCurrentView({ sort: toggleSort(getCurrentViewSort(), column) });
}

export function setDocumentTableSort(sort: DocumentTableSort) {
	editCurrentView({ sort });
}

/** Adds a chip; the same chip twice is one chip. */
export function addPropertyFilter(filter: PropertyFilter) {
	const filters = getCurrentPropertyFilters();
	if (filters.some((existing) => sameFilter(existing, filter))) return;
	editCurrentView({ filters: [...filters, filter] });
}

export function removePropertyFilter(filter: PropertyFilter) {
	editCurrentView({
		filters: getCurrentPropertyFilters().filter(
			(existing) => !sameFilter(existing, filter),
		),
	});
}

/** Swaps one chip for another in place (the folder chip's picker edit). */
export function replacePropertyFilter(
	previous: PropertyFilter,
	next: PropertyFilter,
) {
	const filters = getCurrentPropertyFilters().filter(
		(existing) =>
			!sameFilter(existing, previous) && !sameFilter(existing, next),
	);
	editCurrentView({ filters: [...filters, next] });
}

export function setPropertyGroupBy(fieldId: DocumentGroupBy | null) {
	editCurrentView({ groupBy: fieldId });
}

/** "Add a column" / "Hide column": toggles one property column, appended at the end. */
/**
 * "Add property" in the view's ⋯ menu. On a board whose cards have their own
 * property list (`board.cardProperties` set, not null), the board ignores the
 * table's property columns, so the toggle edits the card list; otherwise the
 * cards follow the property columns and the column list is what changes.
 */
export function togglePropertyColumn(fieldId: PropertyFieldId) {
	const layout = getCurrentViewLayout();
	const cards =
		layout.viewType === "board"
			? cardFields(layout.board, getCurrentPropertyColumns())
			: null;
	if (cards?.source === "own") {
		editCurrentView({
			board: {
				...layout.board,
				cardProperties: toggleField(cards.fields, fieldId),
			},
		});
		return;
	}
	const columns = getCurrentPropertyColumns();
	const stored = getCurrentStoredColumnOrder();
	if (columns.includes(fieldId)) {
		editCurrentView({
			propertyColumns: columns.filter((column) => column !== fieldId),
			...(stored
				? { columnOrder: stored.filter((key) => key !== fieldId) }
				: {}),
		});
		return;
	}
	// Shown again: always at the end (a stale slot would put it back mid-row).
	editCurrentView({
		propertyColumns: [...columns, fieldId],
		...(stored
			? { columnOrder: [...stored.filter((key) => key !== fieldId), fieldId] }
			: {}),
	});
}

/** The current view's stored unified order (undefined = never reordered). */
function getCurrentStoredColumnOrder(): string[] | undefined {
	const saved = getActiveSavedView();
	if (saved) return saved.columnOrder;
	return getWorkspaceDocumentViews(currentWorkspacePath()).columnOrder;
}

/** The current view's columns after the pinned Name, built-ins and properties mixed. */
export function getCurrentColumnOrder(): ColumnOrderKey[] {
	return resolveColumnOrder(
		getCurrentStoredColumnOrder(),
		getGlobalBuiltinColumnOrder(),
		getCurrentPropertyColumns(),
	);
}

/**
 * Header drag / Alt+Arrow / Move left-right on ANY column after Name: one
 * order for built-ins and properties (indexes after Name). Writes the view's
 * `columnOrder` plus `propertyColumns` in the same relative order (saved
 * views persist it to views.json).
 */
export function moveTableColumn(from: number, to: number) {
	const order = getCurrentColumnOrder();
	const next = moveInColumnOrder(order, from, to);
	if (next === order) return;
	editCurrentView(columnOrderEdit(next));
}

/** "Reset columns": widths, the old global order, and this view's order. */
export function resetDocumentTableColumns() {
	resetDocumentTableLayout();
	if (getCurrentStoredColumnOrder() !== undefined) {
		editCurrentView({ columnOrder: undefined });
	}
}

function newSavedViewId(): string {
	return typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `view-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Snapshots the current view under `name` and switches to it. Returns its id. */
export function saveCurrentViewAs(name: string): string | null {
	const workspacePath = currentWorkspacePath();
	if (!workspacePath) return null;
	const valid = validateSavedViewName(workspacePath, name);
	if (!valid.ok) return null;
	const trimmed = valid.name;
	const session = documentTableViewStore.get();
	const saved = getActiveSavedView();
	const view: SavedDocumentView = {
		id: newSavedViewId(),
		name: trimmed,
		sort: getCurrentViewSort(),
		filters: [...getCurrentPropertyFilters()],
		groupBy: saved ? saved.groupBy : session.propertyGroupBy,
		propertyColumns: [...getCurrentPropertyColumns()],
		...(getCurrentStoredColumnOrder()
			? { columnOrder: [...getCurrentColumnOrder()] }
			: {}),
		...getCurrentViewLayout(),
		...(getCurrentListDensity() !== "auto"
			? { listDensity: sanitizeListDensity(getCurrentListDensity()) }
			: {}),
	};
	const searchText = session.filter;
	updateSavedViews(workspacePath, (views) => [...views, view]);
	selectSavedView(view.id);
	// The new view starts with the search the user was looking at.
	if (searchText) {
		setDocumentTableFilter(searchText);
		flushDocumentTableFilter();
	}
	return view.id;
}

/** R3: remembers (or forgets, null) the selected saved view for a workspace. */
function rememberSelectedSavedView(
	workspacePath: string | null,
	id: string | null,
) {
	if (!workspacePath) return;
	const current = workspaceStore.get().selectedSavedViews[workspacePath];
	if ((current ?? null) === id) return;
	workspaceStore.set((state) => {
		const { [workspacePath]: _dropped, ...rest } = state.selectedSavedViews;
		return {
			...state,
			selectedSavedViews: id ? { ...rest, [workspacePath]: id } : rest,
		};
	});
}

/** Shows a saved view, or (null) the unsaved Recent view. */
export function selectSavedView(id: string | null) {
	documentTableViewStore.set((view) => ({
		...view,
		activeSavedViewId: id,
		groupBy: null,
	}));
	rememberSelectedSavedView(currentWorkspacePath(), id);
	syncFilterToView();
}

/** View-switcher pick of a built-in (Recent / Folder / Tag): leaves any saved view. */
export function selectBuiltInView(view: NavViewId) {
	if (view === "recent") {
		selectSavedView(null);
		return;
	}
	setDocumentTableGroupBy(viewIdToGroupBy(view));
}

/**
 * Renames a saved view (R2: trimmed, non-empty, unique ignoring case, not a
 * built-in, length-capped). Returns why when refused; nothing is written then.
 */
export function renameSavedView(id: string, name: string): ViewNameResult {
	const workspacePath = currentWorkspacePath();
	const valid = validateSavedViewName(workspacePath, name, id);
	if (!workspacePath || !valid.ok) {
		return valid.ok ? { ok: false, reason: "empty" } : valid;
	}
	updateSavedViews(workspacePath, (views) =>
		views.some((view) => view.id === id)
			? views.map((view) =>
					view.id === id ? { ...view, name: valid.name } : view,
				)
			: views,
	);
	return valid;
}

/**
 * Sets a saved view's icon (a `savedViewIcons` name), or clears it (null) so
 * the view draws the default. Unknown names are refused (returns false).
 */
export function setSavedViewIcon(id: string, icon: string | null): boolean {
	const workspacePath = currentWorkspacePath();
	if (!workspacePath) return false;
	if (icon !== null && !isSavedViewIconName(icon)) return false;
	if (!getSavedViews(workspacePath).some((view) => view.id === id))
		return false;
	updateSavedViews(workspacePath, (views) =>
		views.map((view) => {
			if (view.id !== id) return view;
			const { icon: _old, ...rest } = view;
			return icon === null ? rest : { ...rest, icon };
		}),
	);
	return true;
}

/**
 * Moves saved view `id` to sit just before `beforeId` (null = to the end), in
 * the switcher and in the views file. Built-ins are never reordered. Returns
 * false (nothing written) for an unknown id or a move that changes nothing.
 */
export function reorderSavedViews(
	id: string,
	beforeId: string | null,
): boolean {
	const workspacePath = currentWorkspacePath();
	if (!workspacePath || id === beforeId) return false;
	const current = getSavedViews(workspacePath);
	const moving = current.find((view) => view.id === id);
	if (!moving) return false;
	if (beforeId !== null && !current.some((view) => view.id === beforeId)) {
		return false;
	}
	const rest = current.filter((view) => view.id !== id);
	const at =
		beforeId === null
			? rest.length
			: rest.findIndex((view) => view.id === beforeId);
	const next = [...rest.slice(0, at), moving, ...rest.slice(at)];
	if (next.every((view, index) => view === current[index])) return false;
	updateSavedViews(workspacePath, () => next);
	return true;
}

/** Bumped on every delete so only the latest delete's undo can apply. */
let latestDeleteToken = 0;

/**
 * Deletes a saved view immediately. Returns an undo function (null when nothing
 * was deleted) that restores the same view at its original position and
 * re-selects it if it was active. Undo is a no-op (returns false) once a newer
 * delete happened, the workspace changed, or the view is already back.
 */
export function deleteSavedView(id: string): (() => boolean) | null {
	const workspacePath = currentWorkspacePath();
	if (!workspacePath) return null;
	const before = getSavedViews(workspacePath);
	const index = before.findIndex((view) => view.id === id);
	if (index === -1) return null;
	const view = before[index] as SavedDocumentView;
	const wasActive = documentTableViewStore.get().activeSavedViewId === id;
	updateSavedViews(workspacePath, (views) =>
		views.filter((candidate) => candidate.id !== id),
	);
	// R3: deleting the active view lands on Recent, never a blank selection.
	if (wasActive) {
		selectSavedView(null);
	} else if (workspaceStore.get().selectedSavedViews[workspacePath] === id) {
		rememberSelectedSavedView(workspacePath, null);
	}
	const token = ++latestDeleteToken;
	return () => {
		if (token !== latestDeleteToken) return false;
		if (currentWorkspacePath() !== workspacePath) return false;
		latestDeleteToken++;
		if (getSavedViews(workspacePath).some((v) => v.id === id)) return false;
		updateSavedViews(workspacePath, (views) => {
			const next = [...views];
			next.splice(Math.min(index, next.length), 0, view);
			return next;
		});
		if (wasActive) selectSavedView(id);
		return true;
	};
}

/**
 * R2: switching between the flat list, folder view and tag view is a field on
 * the one view, not a different navigation surface.
 */
export function setDocumentTableGroupBy(groupBy: NavGroupBy) {
	// Folder/tag views are the nav views, not saved views: switching to one
	// leaves the saved view and drops a property grouping (one grouping at a time).
	documentTableViewStore.set((view) =>
		groupBy === null
			? { ...view, groupBy }
			: { ...view, groupBy, propertyGroupBy: null, activeSavedViewId: null },
	);
	if (groupBy !== null) rememberSelectedSavedView(currentWorkspacePath(), null);
	syncFilterToView();
}

/** A7: the mode the query is read in. Grouping and pinning follow from it. */
export function setDocumentTableMode(mode: NavViewMode) {
	documentTableViewStore.set((view) => ({ ...view, mode }));
}

export function resetDocumentTableView() {
	documentTableViewStore.set(createDefaultSessionView());
}

// A filter typed in one workspace must not survive into the next one, where it
// means nothing: the reset clears it, then `syncFilterToView` brings back the
// new workspace's own remembered text for its view. Same subscription precedent as docNavigationHistory.ts.
//
// The grouping and mode added for the navigation views ride the same reset on
// purpose (defect 4, EC-72): the view resets on a workspace switch exactly as
// the sidebar's active page did, and survives no relaunch. One store owns it,
// so there is no second copy to reset in a different order.
/** R3: a workspace opens on its remembered saved view (if any). */
function restoreSelectedSavedView() {
	const workspacePath = currentWorkspacePath();
	const id = workspacePath
		? (workspaceStore.get().selectedSavedViews[workspacePath] ?? null)
		: null;
	if (id) {
		documentTableViewStore.set((view) => ({
			...view,
			activeSavedViewId: id,
			groupBy: null,
		}));
	}
}

/**
 * R3: once the workspace's file has been read, a selected view that is not in
 * it falls back to Recent. Only a definite answer counts: while loading (the
 * built-ins-only first paint) or when the file is corrupt/unreadable, the
 * selection is kept — the view may still be there.
 */
function reconcileSelectedSavedView() {
	const workspacePath = currentWorkspacePath();
	const id = documentTableViewStore.get().activeSavedViewId;
	if (!workspacePath || !id) return;
	const { status, views } = getWorkspaceSavedViews(workspacePath);
	if (status !== "ok" && status !== "missing") return;
	if (views.some((view) => view.id === id)) return;
	selectSavedView(null);
}

workspacePathStore.subscribe(() => {
	resetDocumentTableView();
	restoreSelectedSavedView();
	reconcileSelectedSavedView();
	syncFilterToView();
});
restoreSelectedSavedView();
// Safety net for any other writer of the view (store notifications are async;
// the view-switch functions above sync immediately so no stale text flashes).
documentTableViewStore.subscribe(syncFilterToView);
syncFilterToView();
if (typeof window !== "undefined") {
	window.addEventListener("beforeunload", flushDocumentTableFilter);
}
/**
 * Collapse state of a saved view deleted here or by the CLI/an agent is
 * dropped once the views file gives a definite answer (not while loading or
 * when the file is unreadable — the view may still exist).
 */
function pruneCollapseStateOfDeletedViews() {
	for (const [workspacePath, saved] of Object.entries(savedViewsStore.get())) {
		if (saved.status !== "ok" && saved.status !== "missing") continue;
		pruneDeletedSavedViewGroups(
			workspacePath,
			new Set(saved.views.map((view) => view.id)),
		);
		pruneDeletedSavedViewFilters(
			workspacePath,
			new Set(saved.views.map((view) => view.id)),
		);
	}
}

savedViewsStore.subscribe(() => {
	reconcileSelectedSavedView();
	pruneCollapseStateOfDeletedViews();
});
