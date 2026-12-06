/**
 * Property filters and saved views (design note phase 3) as plain data.
 *
 * Pure and store-free, so persistence can sanitize with it and the engine can
 * compile it without importing React or the stores.
 */
import {
	BOARD_COLUMN_COLORS,
	type BoardColumnColor,
	type BoardViewSettings,
	coerceViewFilterValue,
	DEFAULT_BOARD_VIEW_SETTINGS,
	DEFAULT_SAVED_VIEW_LAYOUT,
	type FilterCondition,
	type FilterGroup,
	isSavedViewSortColumn,
	isSavedViewType,
	LIST_DENSITY_MODES,
	type ListDensityMode,
	MAX_SAVED_VIEW_NAME_LENGTH,
	matchesFolderFilters as matchesFolderGroup,
	SAVED_VIEW_TYPES,
	type SavedView,
	type SavedViewFilter,
	type SavedViewFolderFilter,
	type SavedViewLayout,
	type SavedViewType,
	type SavedViewValueFilter,
	sanitizeBoardSettings,
	sanitizeSavedView as sanitizeCoreSavedView,
	sanitizeSavedViewSort,
	sanitizeViewFieldIds,
} from "@tektrg/table-core";
import { CompiledTextPattern, splitEntries } from "../../lib/textPattern";
import {
	fallbackPropertyLabel,
	type PropertyField,
	type PropertyFieldId,
} from "./propertyFields";

/**
 * The saved-view record format (types, defaults, sanitizer) lives in
 * `@tektrg/table-core` (shared with the `hubble views` CLI and the MCP tools,
 * saved views outside the app R9). The aliases below keep mdly's names.
 *
 * Filter chips: `has` = carries a non-empty value; `is` = equals a value (has
 * the tag, for a multi-value field); `folder:<path>` = documents in that
 * workspace-relative folder or any subfolder (`matchesFolder`).
 */
/**
 * `missing` chip — the document has no (or an empty) value for the field
 * ("is not set"). mdly-only: persisted as the record's top-level
 * `missingFilters: string[]` of field ids, like `pathFilters`, so table-core's
 * sanitizer, the CLI and older app builds keep the record.
 */
export type MissingFilter = { kind: "missing"; fieldId: PropertyFieldId };
export type PropertyValueFilter = SavedViewValueFilter | MissingFilter;
export type FolderFilter = SavedViewFolderFilter;
/**
 * `path:` chip — a comma-separated TextPattern list (`memory/*, *spec*.md,
 * /regex/`) matched against `folder/sub/file.md`. mdly-only: persisted as the
 * record's top-level `pathFilters: string[]` (not inside `filters`), so
 * table-core's sanitizer and older app builds keep the record and the value.
 */
export type PathFilter = { kind: "path"; pattern: string };
export type PropertyFilter = SavedViewFilter | PathFilter | MissingFilter;
export type DocumentViewType = SavedViewType;
export type DocumentViewLayout = SavedViewLayout;

/**
 * Non-property groupings of a saved view (mdly-only; persisted as the record's
 * top-level `groupByKind`, with `groupBy: null`): full folder path, first
 * folder segment, front-matter tag.
 */
export const PATH_GROUP_BY = {
	folder: "group:folder",
	topFolder: "group:topFolder",
	tag: "group:tag",
	/** Stored as `groupByKind: "linked-from"`; groups = docs that link here. */
	linkedFrom: "group:linkedFrom",
} as const;
export type PathGroupBy = (typeof PATH_GROUP_BY)[keyof typeof PATH_GROUP_BY];
export type DocumentGroupBy = PropertyFieldId | PathGroupBy;

type PathGroupKey = keyof typeof PATH_GROUP_BY;
/** `views.json` spelling of each grouping (`groupByKind`). */
const GROUP_BY_KIND_VALUE: Record<PathGroupKey, string> = {
	folder: "folder",
	topFolder: "topFolder",
	tag: "tag",
	linkedFrom: "linked-from",
};
const PATH_GROUP_BY_KINDS = Object.keys(PATH_GROUP_BY) as PathGroupKey[];

export function isPathGroupBy(value: unknown): value is PathGroupBy {
	return Object.values(PATH_GROUP_BY).includes(value as PathGroupBy);
}

/** The property field a grouping reads, or null for a path grouping. */
export function propertyGroupField(
	groupBy: DocumentGroupBy | null,
): PropertyFieldId | null {
	return groupBy === null || isPathGroupBy(groupBy) ? null : groupBy;
}

export type SavedDocumentView = Omit<SavedView, "filters" | "groupBy"> & {
	filters: PropertyFilter[];
	groupBy: DocumentGroupBy | null;
	/**
	 * mdly-only top-level `icon` (a `savedViewIcons` name). Any non-empty string
	 * is kept so a newer build's icon survives a write; drawing falls back to the
	 * default for names this build doesn't know.
	 */
	icon?: string;
	/**
	 * mdly-only top-level `columnOrder`: the table's one column order after the
	 * pinned Name — built-in columns (`folder`, `modified`, `created`) and
	 * property ids mixed freely. Absent = the old layout (built-ins in the
	 * global order, then `propertyColumns`); see `columnOrder.ts`.
	 */
	columnOrder?: string[];
	/**
	 * mdly-only top-level `listDensity`: the list shape locked for this view
	 * (table-core `ViewSpec.listDensity`). Absent = auto (follows the width).
	 */
	listDensity?: ListDensityLock;
};
export type { BoardColumnColor, BoardViewSettings };
export {
	BOARD_COLUMN_COLORS,
	DEFAULT_BOARD_VIEW_SETTINGS,
	MAX_SAVED_VIEW_NAME_LENGTH,
	sanitizeBoardSettings,
};

/** Field ids of a record's `missingFilters` (unknown / malformed entries dropped). */
function sanitizeMissingFilters(value: unknown): MissingFilter[] {
	return sanitizeViewFieldIds(Array.isArray(value) ? value : []).map(
		(fieldId) => ({ kind: "missing", fieldId }),
	);
}

/** A locked list shape; `auto` is stored as an absent key. */
export type ListDensityLock = Exclude<ListDensityMode, "auto">;

export function sanitizeListDensity(
	value: unknown,
): ListDensityLock | undefined {
	return value !== "auto" &&
		(LIST_DENSITY_MODES as readonly unknown[]).includes(value)
		? (value as ListDensityLock)
		: undefined;
}

/** table-core's sanitizer plus mdly's `pathFilters` / `missingFilters` / `groupByKind` / `icon` keys. */
export function sanitizeSavedView(value: unknown): SavedDocumentView | null {
	const view = sanitizeCoreSavedView(value);
	if (!view) return null;
	const raw = value as Record<string, unknown>;
	const pathFilters: PathFilter[] = Array.isArray(raw.pathFilters)
		? raw.pathFilters
				.filter(
					(pattern): pattern is string =>
						typeof pattern === "string" && pattern.trim() !== "",
				)
				.map((pattern) => ({ kind: "path", pattern }))
		: [];
	const kind = PATH_GROUP_BY_KINDS.find(
		(key) => GROUP_BY_KIND_VALUE[key] === raw.groupByKind,
	);
	const icon =
		typeof raw.icon === "string" && raw.icon.trim() !== ""
			? raw.icon
			: undefined;
	const listDensity = sanitizeListDensity(raw.listDensity);
	return {
		...view,
		filters: [
			...view.filters,
			...pathFilters,
			...sanitizeMissingFilters(raw.missingFilters),
		],
		groupBy: kind ? PATH_GROUP_BY[kind] : view.groupBy,
		...(icon ? { icon } : {}),
		...(Array.isArray(raw.columnOrder)
			? { columnOrder: sanitizeColumnOrder(raw.columnOrder) }
			: {}),
		...(listDensity ? { listDensity } : {}),
	};
}

const TABLE_ORDER_BUILTINS: ReadonlySet<string> = new Set([
	"folder",
	"modified",
	"created",
]);

/** Keeps built-in table columns and field ids, once each, in order. */
export function sanitizeColumnOrder(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const fieldIds = new Set<string>(sanitizeViewFieldIds(value));
	return value.filter((entry): entry is string => {
		if (typeof entry !== "string" || seen.has(entry)) return false;
		if (!TABLE_ORDER_BUILTINS.has(entry) && !fieldIds.has(entry)) return false;
		seen.add(entry);
		return true;
	});
}

/**
 * The view as a `views.json` record: path chips move to `pathFilters`, a path
 * grouping to `groupByKind`. Absent keys are `undefined`, so spreading this
 * over an older raw record clears them (JSON drops `undefined`).
 */
export function savedViewToRecord(
	view: SavedDocumentView,
): Record<string, unknown> {
	const pathFilters = view.filters
		.filter(isPathFilter)
		.map((filter) => filter.pattern);
	const missingFilters = view.filters
		.filter(isMissingFilter)
		.map((filter) => filter.fieldId);
	const kind = PATH_GROUP_BY_KINDS.find(
		(key) => PATH_GROUP_BY[key] === view.groupBy,
	);
	return {
		...view,
		filters: view.filters.filter(
			(filter) => !isPathFilter(filter) && !isMissingFilter(filter),
		),
		groupBy: kind ? null : view.groupBy,
		pathFilters: pathFilters.length > 0 ? pathFilters : undefined,
		missingFilters: missingFilters.length > 0 ? missingFilters : undefined,
		groupByKind: kind ? GROUP_BY_KIND_VALUE[kind] : undefined,
		icon: view.icon || undefined,
		listDensity: view.listDensity || undefined,
	};
}

export function isPathFilter(filter: PropertyFilter): filter is PathFilter {
	return filter.kind === "path";
}

export function isMissingFilter(
	filter: PropertyFilter,
): filter is MissingFilter {
	return filter.kind === "missing";
}
export const DOCUMENT_VIEW_TYPES = SAVED_VIEW_TYPES;
export const DEFAULT_DOCUMENT_VIEW_LAYOUT = DEFAULT_SAVED_VIEW_LAYOUT;
export const isDocumentTableSortColumn = isSavedViewSortColumn;
export const sanitizeDocumentTableSort = sanitizeSavedViewSort;
export const isDocumentViewType = isSavedViewType;

export function isFolderFilter(filter: PropertyFilter): filter is FolderFilter {
	return filter.kind === "folder";
}

export function isPropertyValueFilter(
	filter: PropertyFilter,
): filter is PropertyValueFilter {
	return (
		filter.kind === "has" || filter.kind === "is" || filter.kind === "missing"
	);
}

/** Per-workspace persisted views state. */
export type WorkspaceDocumentViews = {
	/** Property columns shown in the unsaved "All documents" view. */
	propertyColumns: PropertyFieldId[];
	/** That view's unified column order (`SavedDocumentView.columnOrder`). */
	columnOrder?: string[];
	/**
	 * Each built-in view's locked list shape (`SavedDocumentView.listDensity`),
	 * keyed by nav view id (`recent`/`folder`/`tag`), so locking Folder never
	 * locks Tags. Absent key = auto.
	 */
	listDensityByView?: Record<string, ListDensityLock>;
	saved: SavedDocumentView[];
};

export const EMPTY_WORKSPACE_DOCUMENT_VIEWS: WorkspaceDocumentViews = {
	propertyColumns: [],
	saved: [],
};

export function sameFilter(a: PropertyFilter, b: PropertyFilter): boolean {
	if (a.kind === "path" || b.kind === "path") {
		return a.kind === "path" && b.kind === "path" && a.pattern === b.pattern;
	}
	if (a.kind === "folder" || b.kind === "folder") {
		return a.kind === "folder" && b.kind === "folder" && a.path === b.path;
	}
	return (
		a.fieldId === b.fieldId &&
		a.kind === b.kind &&
		(a.kind === "has" ||
			a.kind === "missing" ||
			(a.kind === "is" && b.kind === "is" && a.value === b.value))
	);
}

function fieldLabel(
	fieldId: PropertyFieldId,
	fields: readonly PropertyField[],
): string {
	return (
		fields.find((field) => field.id === fieldId)?.label ??
		fallbackPropertyLabel(fieldId)
	);
}

export function describePropertyFilter(
	filter: PropertyFilter,
	fields: readonly PropertyField[],
): string {
	if (filter.kind === "folder") return `Folder: ${filter.path}`;
	if (filter.kind === "path") return `Path: ${filter.pattern}`;
	const label = fieldLabel(filter.fieldId, fields);
	if (filter.kind === "has") return `has ${label}`;
	if (filter.kind === "missing") return `no ${label}`;
	const value =
		typeof filter.value === "boolean"
			? filter.value
				? "Yes"
				: "No"
			: String(filter.value);
	const field = fields.find((candidate) => candidate.id === filter.fieldId);
	return field?.type === "multiSelect"
		? `${label} has ${value}`
		: `${label} is ${value}`;
}

const PATH_GROUP_LABELS: Record<PathGroupBy, string> = {
	"group:folder": "Folder",
	"group:topFolder": "Top-level folder",
	"group:tag": "Tag",
	"group:linkedFrom": "Linked from",
};

export function describeGroupBy(
	fieldId: DocumentGroupBy,
	fields: readonly PropertyField[],
): string {
	if (isPathGroupBy(fieldId)) return `Grouped by ${PATH_GROUP_LABELS[fieldId]}`;
	return `Grouped by ${fieldLabel(fieldId, fields)}`;
}

function toCondition(
	filter: PropertyValueFilter,
	fields: readonly PropertyField[],
): FilterCondition {
	if (filter.kind === "has") {
		return {
			kind: "condition",
			fieldId: filter.fieldId,
			operator: "is_not_empty",
		};
	}
	if (filter.kind === "missing") {
		return { kind: "condition", fieldId: filter.fieldId, operator: "is_empty" };
	}
	const type = fields.find((field) => field.id === filter.fieldId)?.type;
	return {
		kind: "condition",
		fieldId: filter.fieldId,
		operator: type === "multiSelect" ? "contains" : "equals",
		// CLI/MCP views store text ("true", "3"); match typed front matter too.
		value: type ? coerceViewFilterValue(filter.value, type) : filter.value,
	};
}

/**
 * All property (`has`/`is`) chips AND-ed into one engine filter; undefined
 * when there are none. `folder:` chips are not engine conditions — callers
 * AND the folder group (chips OR-ed together) in with `matchesFolderFilters` on every evaluation path.
 */
export function propertyFiltersToFilterGroup(
	filters: readonly PropertyFilter[],
	fields: readonly PropertyField[],
): FilterGroup | undefined {
	const valueFilters = filters
		.filter(isPropertyValueFilter)
		// "is not set" on a field no document carries holds for every document.
		.filter(
			(filter) =>
				filter.kind !== "missing" ||
				fields.some((field) => field.id === filter.fieldId),
		);
	if (valueFilters.length === 0) return undefined;
	return {
		kind: "group",
		combinator: "and",
		children: valueFilters.map((filter) => toCondition(filter, fields)),
	};
}

/**
 * True when the workspace-relative `docPath` is in ANY `folder:` chip (OR,
 * subfolders included; PO 2026-11-07). No folder chips → true. The shared
 * rule lives in table-core so the CLI/MCP and the app agree.
 */
export function matchesFolderFilters(
	docPath: string,
	filters: readonly PropertyFilter[],
): boolean {
	return matchesFolderGroup(
		docPath,
		filters.filter(isFolderFilter) as readonly SavedViewFilter[],
	);
}

/**
 * The view's `path:` chips as one compiled pattern (chips OR-ed, entries of a
 * chip OR-ed); null when there are none. Build once per filter set.
 */
export function compilePathFilters(
	filters: readonly PropertyFilter[],
): CompiledTextPattern | null {
	const entries = filters
		.filter(isPathFilter)
		.flatMap((filter) => splitEntries(filter.pattern));
	if (entries.length === 0) {
		return filters.some(isPathFilter) ? new CompiledTextPattern([]) : null;
	}
	return new CompiledTextPattern(entries);
}

// --- sanitizing persisted JSON -------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeListDensityByView(
	value: unknown,
): Record<string, ListDensityLock> | undefined {
	if (!isRecord(value)) return undefined;
	const out: Record<string, ListDensityLock> = {};
	for (const [viewId, mode] of Object.entries(value)) {
		const lock = sanitizeListDensity(mode);
		if (viewId !== "__proto__" && lock) out[viewId] = lock;
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

/** Drops malformed entries; a workspace with nothing left is omitted. */
export function sanitizeDocumentViews(
	value: unknown,
): Record<string, WorkspaceDocumentViews> {
	if (!isRecord(value)) return {};
	const byWorkspace: Record<string, WorkspaceDocumentViews> = {};
	for (const [workspacePath, entry] of Object.entries(value)) {
		if (workspacePath === "__proto__" || !isRecord(entry)) continue;
		const seenIds = new Set<string>();
		const saved = (Array.isArray(entry.saved) ? entry.saved : [])
			.map(sanitizeSavedView)
			.filter((view): view is SavedDocumentView => {
				if (!view || seenIds.has(view.id)) return false;
				seenIds.add(view.id);
				return true;
			});
		const propertyColumns = sanitizeViewFieldIds(entry.propertyColumns);
		const columnOrder = Array.isArray(entry.columnOrder)
			? sanitizeColumnOrder(entry.columnOrder)
			: undefined;
		// The old single workspace `listDensity` (one lock shared by every
		// built-in view) is dropped: which view set it is unknown.
		const listDensityByView = sanitizeListDensityByView(
			entry.listDensityByView,
		);
		if (
			saved.length === 0 &&
			propertyColumns.length === 0 &&
			!columnOrder &&
			!listDensityByView
		)
			continue;
		byWorkspace[workspacePath] = {
			propertyColumns,
			...(columnOrder ? { columnOrder } : {}),
			...(listDensityByView ? { listDensityByView } : {}),
			saved,
		};
	}
	return byWorkspace;
}
