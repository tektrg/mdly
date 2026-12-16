/**
 * Saved views as a pure view model, shared by mdly surfaces (phone now; the
 * desktop table keeps its own adapter for its extra built-ins for now).
 * Records come from the synced `.hubble/views.json`; filter, sort and
 * grouping run through `@tektrg/table-core` so a view means the same thing
 * on every surface. Each surface only renders `ViewResult`.
 */
import {
	buildGroupTree,
	coerceViewFilterValue,
	evaluate,
	type FieldDefinition,
	type FieldType,
	type FilterCondition,
	type GroupNode,
	matchesFolderFilters,
	parseViewsFile,
	propertyFieldId,
	type RowValue,
	type SavedView,
	type SavedViewFilter,
	type SortKey,
	type SourceRow,
	SPEC_VERSION,
	sanitizeSavedView,
	sanitizeViewFieldIds,
} from "@tektrg/table-core";
import { CompiledTextPattern, splitEntries } from "./textPattern.js";

export { CompiledTextPattern, splitEntries } from "./textPattern.js";

/** mdly-only chips kept beside table-core's record (see `hubble views`). */
export type ViewFilter =
	| SavedViewFilter
	| { kind: "path"; pattern: string }
	| { kind: "missing"; fieldId: string };

/** Non-property groupings (`groupByKind`), as `groupBy` ids. */
export const PATH_GROUPS = {
	folder: "group:folder",
	topFolder: "group:topFolder",
	tag: "group:tag",
	"linked-from": "group:linkedFrom",
} as const;

export type MdlyView = Omit<SavedView, "filters" | "groupBy"> & {
	filters: ViewFilter[];
	groupBy: string | null;
	columnOrder?: string[];
};

export type ViewEntry =
	| { id: string; name: string; kind: "table" | "board"; view: MdlyView }
	| { id: string; name: string; kind: "unsupported"; viewType: string };

export type ViewsList =
	| { status: "none" }
	| { status: "corrupt"; reason: string }
	| { status: "ok"; views: ViewEntry[] };

const SUPPORTED = new Set(["table", "board"]);

/** The views in `views.json` text; null text = the workspace has no views file. */
export function readSavedViews(text: string | null | undefined): ViewsList {
	if (text == null || text.trim() === "") return { status: "none" };
	const parsed = parseViewsFile(text);
	if (parsed.status === "corrupt")
		return { status: "corrupt", reason: parsed.reasons[0] ?? "unreadable" };
	const views: ViewEntry[] = [];
	for (const raw of parsed.file.views) {
		const rawType = typeof raw.viewType === "string" ? raw.viewType : "table";
		if (!SUPPORTED.has(rawType)) {
			views.push({
				id: raw.id,
				name: raw.name,
				kind: "unsupported",
				viewType: rawType,
			});
			continue;
		}
		const view = toMdlyView(raw);
		if (!view) {
			views.push({
				id: raw.id,
				name: raw.name,
				kind: "unsupported",
				viewType: rawType,
			});
			continue;
		}
		views.push({
			id: view.id,
			name: view.name,
			kind: rawType as "table" | "board",
			view,
		});
	}
	return { status: "ok", views };
}

function toMdlyView(raw: Record<string, unknown>): MdlyView | null {
	const core = sanitizeSavedView(raw);
	if (!core) return null;
	const pathFilters: ViewFilter[] = Array.isArray(raw.pathFilters)
		? raw.pathFilters
				.filter((p): p is string => typeof p === "string" && p.trim() !== "")
				.map((pattern) => ({ kind: "path", pattern }))
		: [];
	const missing: ViewFilter[] = sanitizeViewFieldIds(
		Array.isArray(raw.missingFilters) ? raw.missingFilters : [],
	).map((fieldId) => ({ kind: "missing", fieldId }));
	const kind =
		typeof raw.groupByKind === "string"
			? PATH_GROUPS[raw.groupByKind as keyof typeof PATH_GROUPS]
			: undefined;
	const columnOrder = Array.isArray(raw.columnOrder)
		? raw.columnOrder.filter((c): c is string => typeof c === "string")
		: undefined;
	return {
		...core,
		filters: [...core.filters, ...pathFilters, ...missing],
		groupBy: kind ?? core.groupBy,
		...(columnOrder ? { columnOrder } : {}),
	};
}

/** One note as views see it. `properties: null` = its front matter isn't on this device yet. */
export type ViewDoc = {
	path: string;
	modified: number;
	created?: number | null;
	properties: Record<string, RowValue> | null;
};

export type ViewColumn = { id: string; label: string };
export type ViewRow = { path: string; cells: Record<string, string> };
export type ViewGroup = { key: string | null; label: string; rows: ViewRow[] };
export type ViewResult = {
	columns: ViewColumn[];
	rows: ViewRow[];
	/** Board columns, or table sections when the view is grouped. */
	groups: ViewGroup[] | null;
	/** Notes inside the view's folders/paths whose properties haven't synced. */
	unsynced: string[];
};

export const ROOT_FOLDER_LABEL = "—";
export const NO_VALUE_LABEL = "No value";
const BUILTIN_LABELS: Record<string, string> = {
	name: "Name",
	folder: "Folder",
	modified: "Modified",
	created: "Created",
};
const BUILTIN_ALIASES: Record<string, string> = {
	"file:folder": "folder",
	"file:modified": "modified",
	"file:created": "created",
};

const folderOf = (path: string) => {
	const i = path.lastIndexOf("/");
	return i < 0 ? "" : path.slice(0, i);
};
const nameOf = (path: string) =>
	path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

function fieldType(values: RowValue[]): FieldType {
	let sawNumber = false;
	let sawBool = false;
	let sawOther = false;
	for (const v of values) {
		if (v == null || v === "") continue;
		if (Array.isArray(v)) return "multiSelect";
		if (typeof v === "number") sawNumber = true;
		else if (typeof v === "boolean") sawBool = true;
		else sawOther = true;
	}
	if (sawNumber && !sawBool && !sawOther) return "number";
	if (sawBool && !sawNumber && !sawOther) return "boolean";
	return "text";
}

function formatCell(v: RowValue, id: string): string {
	if (v == null) return "";
	if (Array.isArray(v)) return v.join(", ");
	if (typeof v === "boolean") return v ? "Yes" : "No";
	if ((id === "modified" || id === "created") && typeof v === "number")
		return v > 0 ? new Date(v).toISOString().slice(0, 10) : "";
	return String(v);
}

const labelOf = (id: string) =>
	BUILTIN_LABELS[id] ?? id.replace(/^prop:/, "").replace(/^file:/, "");

/** Evaluates `view` over `docs` (pure; same rules as the Mac's saved views). */
export function evaluateSavedView(
	view: MdlyView,
	docs: readonly ViewDoc[],
): ViewResult {
	// Folder + path chips decide membership from the path alone, so they also
	// apply to notes whose properties haven't synced.
	const folderFilters = view.filters.filter((f) => f.kind === "folder");
	const pathEntries = view.filters.flatMap((f) =>
		f.kind === "path" ? splitEntries(f.pattern) : [],
	);
	const pathPattern = view.filters.some((f) => f.kind === "path")
		? new CompiledTextPattern(pathEntries)
		: null;
	const inScope = docs.filter(
		(d) =>
			matchesFolderFilters(d.path, folderFilters) &&
			(!pathPattern || pathPattern.matches(d.path)),
	);
	const unsynced = inScope
		.filter((d) => d.properties === null)
		.map((d) => d.path);
	const known = inScope.filter((d) => d.properties !== null);

	const rows: SourceRow[] = known.map((d) => {
		const row: SourceRow = {
			id: d.path,
			name: nameOf(d.path),
			folder: folderOf(d.path) || ROOT_FOLDER_LABEL,
			modified: d.modified,
			created: d.created ?? null,
		};
		for (const [key, value] of Object.entries(d.properties ?? {}))
			row[propertyFieldId(key)] = value;
		return row;
	});

	const valuesById = new Map<string, RowValue[]>();
	for (const r of rows)
		for (const [k, v] of Object.entries(r))
			if (k.startsWith("prop:")) {
				const list = valuesById.get(k) ?? [];
				list.push(v);
				valuesById.set(k, list);
			}
	const fields: FieldDefinition[] = [
		{ id: "name", label: "Name", type: "text" },
		{ id: "folder", label: "Folder", type: "text" },
		{ id: "modified", label: "Modified", type: "number" },
		{ id: "created", label: "Created", type: "number" },
		...[...valuesById].map(([id, values]) => ({
			id,
			label: labelOf(id),
			type: fieldType(values),
		})),
	];
	const typeOf = (id: string) => fields.find((f) => f.id === id)?.type;
	const resolve = (id: string) => BUILTIN_ALIASES[id] ?? id;

	const valueFilters = view.filters.filter(
		(f): f is Exclude<ViewFilter, { kind: "folder" | "path" }> =>
			f.kind === "has" || f.kind === "is" || f.kind === "missing",
	);
	// A chip on a property no note carries matches nothing ("is not set" matches all).
	const blocked = valueFilters.some(
		(f) => f.kind !== "missing" && !typeOf(resolve(f.fieldId)),
	);
	const columns = viewColumns(view);
	if (blocked)
		return { columns, rows: [], groups: emptyGroups(view), unsynced };

	const conditions: FilterCondition[] = valueFilters
		.filter((f) => typeOf(resolve(f.fieldId)))
		.map((f) => {
			const id = resolve(f.fieldId);
			if (f.kind === "has")
				return { kind: "condition", fieldId: id, operator: "is_not_empty" };
			if (f.kind === "missing")
				return { kind: "condition", fieldId: id, operator: "is_empty" };
			const type = typeOf(id) ?? "text";
			return {
				kind: "condition",
				fieldId: id,
				operator: type === "multiSelect" ? "contains" : "equals",
				value: coerceViewFilterValue(f.value, type),
			};
		});

	const sortId = resolve(view.sort.column);
	const sortType = typeOf(sortId);
	const sort: SortKey =
		sortType && sortType !== "multiSelect"
			? {
					fieldId: sortId,
					direction: view.sort.direction,
					...(sortType === "text" ? { collation: "caseless" as const } : {}),
				}
			: { fieldId: "modified", direction: "desc" };

	const result = evaluate(
		{
			specVersion: SPEC_VERSION,
			viewType: "table",
			filter: conditions.length
				? { kind: "group", combinator: "and", children: conditions }
				: undefined,
			sort: [sort],
		},
		rows,
		fields,
	);
	if (!result.ok)
		throw new Error(`view rejected: ${result.errors[0]?.message}`);

	const toRow = (r: SourceRow): ViewRow => ({
		path: String(r.id),
		cells: Object.fromEntries(
			columns.map((c) => [c.id, formatCell(r[resolve(c.id)], resolve(c.id))]),
		),
	});
	const ordered = result.rows;
	return {
		columns,
		rows: ordered.map(toRow),
		groups: groupRows(view, ordered, typeOf, toRow),
		unsynced,
	};
}

function viewColumns(view: MdlyView): ViewColumn[] {
	const order = view.columnOrder ?? [
		"folder",
		"modified",
		...view.propertyColumns,
	];
	const seen = new Set(["name"]);
	const ids = ["name"];
	for (const raw of order) {
		const id = BUILTIN_ALIASES[raw] ?? raw;
		if (seen.has(id)) continue;
		seen.add(id);
		ids.push(id);
	}
	return ids.map((id) => ({ id, label: labelOf(id) }));
}

function groupField(view: MdlyView): string | null {
	if (view.viewType === "board") return view.boardField;
	switch (view.groupBy) {
		case PATH_GROUPS.folder:
			return "folder";
		case PATH_GROUPS.topFolder:
			return "group:topFolder";
		case PATH_GROUPS.tag:
			return "prop:tags";
		case PATH_GROUPS["linked-from"]:
			return null; // needs the link graph; shown ungrouped on the phone
		default:
			return view.groupBy;
	}
}

function emptyGroups(view: MdlyView): ViewGroup[] | null {
	return groupField(view) ? [] : null;
}

function groupRows(
	view: MdlyView,
	ordered: SourceRow[],
	typeOf: (id: string) => FieldType | undefined,
	toRow: (r: SourceRow) => ViewRow,
): ViewGroup[] | null {
	const field = groupField(view);
	if (!field) return null;
	let source = ordered;
	let fieldId = BUILTIN_ALIASES[field] ?? field;
	if (fieldId === "group:topFolder") {
		source = ordered.map((r) => ({
			...r,
			"group:topFolder": String(r.folder).split("/")[0] ?? null,
		}));
	}
	if (fieldId !== "group:topFolder" && !typeOf(fieldId)) fieldId = field;
	const tree: GroupNode[] = buildGroupTree(source, [
		{ fieldId, multiValue: typeOf(fieldId) === "multiSelect" },
	]);
	let groups: ViewGroup[] = tree.map((node) => {
		const key =
			node.key == null || node.key === ""
				? null
				: formatCell(node.key, fieldId);
		return {
			key,
			label: key ?? NO_VALUE_LABEL,
			rows: (node.rows ?? []).map(toRow),
		};
	});
	if (view.viewType === "board") {
		const { columnOrder, hiddenColumns, hideEmptyColumns } = view.board;
		const present = new Set(groups.map((g) => g.key));
		for (const name of columnOrder)
			if (!present.has(name)) groups.push({ key: name, label: name, rows: [] });
		const rank = (g: ViewGroup) => {
			if (g.key === null) return Number.MAX_SAFE_INTEGER;
			const i = columnOrder.indexOf(g.key);
			return i < 0 ? columnOrder.length : i;
		};
		groups = groups
			.map((g, i) => ({ g, i }))
			.sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i)
			.map(({ g }) => g)
			.filter((g) => g.key === null || !hiddenColumns.includes(g.key))
			.filter((g) => !hideEmptyColumns || g.rows.length > 0);
	}
	return groups;
}
