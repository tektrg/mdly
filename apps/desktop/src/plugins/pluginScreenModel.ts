/**
 * Pure model of a plugin screen on the shared table engine (`@tektrg/table-core`).
 * Rows stay plain data (the host's parsed rows, never copied per keystroke);
 * this file only DERIVES: which columns are engine fields, the grouped list,
 * the board lanes, the stacked-row details, and the preview plan of a row.
 *
 * What the engine gives us here, and what it does not (see the report in the
 * commit message): grouping (`buildGroupTree`), column sizing
 * (`computeColumnWidths`), adaptive list shape (`resolveListDensity`) and card
 * detail placement (`placeCardDetails`) are the engine's. Filter and sort stay
 * on `ScreenTable` (pluginScreenEngine.ts): `evaluate` re-folds every row on
 * every call and runs on the main thread, which cannot hold the 50,000-row,
 * 100 ms budget; a parity test pins the two to the same order.
 */
import {
	buildGroupTree,
	type CardDetail,
	type ColumnSizeSpec,
	computeColumnWidths,
	evaluate,
	type FieldDefinition,
	naturalSortKey,
	placeCardDetails,
	type SourceRow,
	SPEC_VERSION,
} from "@tektrg/table-core";
import {
	cellText,
	type ScreenColumn,
	type ScreenRowData,
	type SortState,
} from "./pluginScreenEngine";

const isNumeric = (type?: string) =>
	type === "number" || type === "bytes" || type === "date";

/** Plugin column type -> engine field type (dates are epoch seconds, so numbers). */
export function screenFieldType(type?: string): "number" | "text" {
	return isNumeric(type) ? "number" : "text";
}

export function screenFields(
	columns: readonly ScreenColumn[],
): FieldDefinition[] {
	return columns.map((c) => ({
		id: c.key,
		label: c.title,
		type: screenFieldType(c.type),
	}));
}

/** One engine row per plugin row: the id plus each column as text or number (link cells become their label). */
export function toSourceRows(
	rows: readonly ScreenRowData[],
	columns: readonly ScreenColumn[],
): SourceRow[] {
	return rows.map((row) => {
		const out: SourceRow = { id: row.id };
		for (const c of columns) {
			const value = row[c.key];
			if (isNumeric(c.type)) {
				out[c.key] =
					typeof value === "number" && Number.isFinite(value) ? value : null;
			} else {
				const text = cellText(value, c.type);
				out[c.key] = text === "" ? null : text;
			}
		}
		return out;
	});
}

/**
 * The reference path: one engine `evaluate` for sort (+ optional contains
 * filter on the text columns). `tieBreak: sourceOrder` = the plugin's order,
 * the same tie rule as `ScreenTable.order`. Used by the parity test only.
 */
export function evaluateScreenForTest(
	rows: readonly ScreenRowData[],
	columns: readonly ScreenColumn[],
	sort: SortState | null,
): string[] {
	const result = evaluate(
		{
			specVersion: SPEC_VERSION,
			viewType: "table",
			tieBreak: "sourceOrder",
			...(sort
				? {
						sort: [
							{
								fieldId: sort.key,
								direction: sort.dir,
								...(isNumeric(columns.find((c) => c.key === sort.key)?.type)
									? {}
									: { collation: "natural" as const }),
							},
						],
					}
				: {}),
		},
		toSourceRows(rows, columns),
		screenFields(columns),
	);
	if (!result.ok) throw new Error(result.errors[0]?.message);
	return result.rows.map((r) => String(r.id));
}

// ---------------------------------------------------------------- headings

/** The title column: the view's `cardTitle`, else the first text column, else the first column. */
export function headingColumn(
	columns: readonly ScreenColumn[],
	cardTitle?: string,
): ScreenColumn {
	return (
		columns.find((c) => c.key === cardTitle) ??
		columns.find((c) => !c.type || c.type === "text") ??
		(columns[0] as ScreenColumn)
	);
}

// ------------------------------------------------------------------ groups

export const EMPTY_GROUP_LABEL = "No value";

export type ListItem =
	| {
			kind: "group";
			id: string;
			label: string;
			count: number;
			expanded: boolean;
	  }
	| { kind: "row"; rowIndex: number };

export interface ListModel {
	items: ListItem[];
	/** Rows shown, in display order (collapsed groups excluded): what the arrow keys walk. */
	visibleRows: number[];
}

/**
 * The flat, virtualizable list. No `groupBy` = just the rows. With one: rows
 * regrouped under headers (groups ascending, empty group last, rows keep their
 * order inside a group); `collapsed` holds group ids.
 */
export function buildListModel(
	rows: readonly ScreenRowData[],
	columns: readonly ScreenColumn[],
	order: ArrayLike<number>,
	groupBy: string | undefined,
	collapsed: ReadonlySet<string> = new Set(),
): ListModel {
	const column = groupBy ? columns.find((c) => c.key === groupBy) : undefined;
	if (!column) {
		const items: ListItem[] = new Array(order.length);
		const visibleRows: number[] = new Array(order.length);
		for (let i = 0; i < order.length; i++) {
			const rowIndex = order[i] as number;
			items[i] = { kind: "row", rowIndex };
			visibleRows[i] = rowIndex;
		}
		return { items, visibleRows };
	}
	const numeric = isNumeric(column.type);
	type Bucket = { label: string; sort: number | string | null; rows: number[] };
	const buckets = new Map<string, Bucket>();
	for (let i = 0; i < order.length; i++) {
		const rowIndex = order[i] as number;
		const value = (rows[rowIndex] as ScreenRowData)[column.key];
		const label = cellText(value, column.type);
		let bucket = buckets.get(label);
		if (!bucket) {
			bucket = {
				label,
				sort:
					label === ""
						? null
						: numeric
							? typeof value === "number"
								? value
								: null
							: naturalSortKey(label),
				rows: [],
			};
			buckets.set(label, bucket);
		}
		bucket.rows.push(rowIndex);
	}
	const ordered = [...buckets.values()].sort((a, b) => {
		if (a.sort === b.sort) return 0;
		if (a.sort === null) return 1;
		if (b.sort === null) return -1;
		return a.sort < b.sort ? -1 : 1;
	});
	// Engine group tree over the regrouped rows (id = index into the table's rows).
	const shim: SourceRow[] = [];
	for (const b of ordered)
		for (const r of b.rows)
			shim.push({ id: r, g: b.label === "" ? null : b.label });
	const tree = buildGroupTree(shim, [{ fieldId: "g" }]);
	const items: ListItem[] = [];
	const visibleRows: number[] = [];
	for (const node of tree) {
		const label = node.key === null ? EMPTY_GROUP_LABEL : String(node.key);
		const id = `g:${node.key === null ? "" : String(node.key)}`;
		const expanded = !collapsed.has(id);
		items.push({ kind: "group", id, label, count: node.rowCount, expanded });
		if (!expanded) continue;
		for (const r of node.rows ?? []) {
			const rowIndex = r.id as number;
			items.push({ kind: "row", rowIndex });
			visibleRows.push(rowIndex);
		}
	}
	return { items, visibleRows };
}

// ------------------------------------------------------ expandable rows

/** One row's lazily fetched `open`-level rows (its children in the list). */
export type ChildLoad =
	| { status: "loading" }
	| { status: "error"; error: string }
	| { status: "ready"; rows: readonly ScreenRowData[] };

/** A list item plus the inline children of expanded rows. */
export type DisplayItem =
	| ListItem
	| {
			kind: "child";
			parentId: string;
			parentRowIndex: number;
			row: ScreenRowData;
	  }
	| {
			kind: "childStatus";
			parentId: string;
			status: "loading" | "error" | "empty";
	  };

/** Selection key of a child row (parents use their own id). */
export const childKey = (parentId: string, childId: string) =>
	`${parentId}\u0000${childId}`;

/**
 * Inserts each expanded row's children (or a loading / error / empty status
 * row) right under it. No expanded rows = the same array back (no copy at 50k).
 */
export function withExpandedChildren(
	items: readonly ListItem[],
	rows: readonly ScreenRowData[],
	expanded: ReadonlySet<string>,
	children: ReadonlyMap<string, ChildLoad>,
): readonly DisplayItem[] {
	if (expanded.size === 0) return items;
	const out: DisplayItem[] = [];
	for (const item of items) {
		out.push(item);
		if (item.kind !== "row") continue;
		const parentId = (rows[item.rowIndex] as ScreenRowData).id;
		if (!expanded.has(parentId)) continue;
		const load = children.get(parentId) ?? { status: "loading" as const };
		if (load.status !== "ready") {
			out.push({ kind: "childStatus", parentId, status: load.status });
		} else if (load.rows.length === 0) {
			out.push({ kind: "childStatus", parentId, status: "empty" });
		} else {
			for (const row of load.rows)
				out.push({
					kind: "child",
					parentId,
					parentRowIndex: item.rowIndex,
					row,
				});
		}
	}
	return out;
}

/** Selection key of an item: a row's id, a child's `childKey`, else null (headers, status rows). */
export function displayItemKey(
	item: DisplayItem,
	rows: readonly ScreenRowData[],
): string | null {
	if (item.kind === "row") return (rows[item.rowIndex] as ScreenRowData).id;
	if (item.kind === "child") return childKey(item.parentId, item.row.id);
	return null;
}

/** Index of the next selectable item (row or child) from `at`; null when there is none. */
export function stepDisplayItem(
	items: readonly DisplayItem[],
	at: number,
	step: "down" | "up" | "first" | "last",
): number | null {
	const ok = (i: number) => {
		const k = items[i]?.kind;
		return k === "row" || k === "child";
	};
	if (step === "first" || (step === "down" && at < 0)) {
		for (let i = 0; i < items.length; i++) if (ok(i)) return i;
		return null;
	}
	if (step === "last") {
		for (let i = items.length - 1; i >= 0; i--) if (ok(i)) return i;
		return null;
	}
	if (step === "down") {
		for (let i = at + 1; i < items.length; i++) if (ok(i)) return i;
		return at >= 0 && ok(at) ? at : null;
	}
	for (let i = Math.min(at, items.length) - 1; i >= 0; i--) if (ok(i)) return i;
	return at >= 0 && ok(at) ? at : stepDisplayItem(items, -1, "first");
}

/** A child row's file: its `path`, else its id, when absolute. */
export function childFilePath(row: ScreenRowData): string | null {
	for (const v of [row.path, row.id])
		if (typeof v === "string" && v.startsWith("/")) return v;
	return null;
}

// ------------------------------------------------------------------- board

export const BOARD_LANE_CARD_LIMIT = 100;
export const BOARD_MAX_LANES = 30;

export interface BoardLane {
	key: string;
	kind: "value" | "empty" | "other";
	label: string;
	/** Cards in this lane that pass the filter. */
	total: number;
	/** Row indexes (into the table's rows), in the screen's sort order. */
	rowIndexes: number[];
}

const normalizeLane = (text: string) =>
	text.trim().replace(/\s+/g, " ").toLocaleLowerCase();

export const EMPTY_LANE_KEY = "\u0000empty";
export const OTHER_LANE_KEY = "\u0000other";

/**
 * Lanes come from the rows: one per distinct `boardBy` value, in the order the
 * plugin printed them (so a plugin that lists rows by stage gets its stages in
 * order), whatever the user's sort; DONE / done / " done " are one lane.
 * Empty values go to a last "No value" lane; past 30 values the rest fold into
 * "Other". Lanes come from ALL rows, cards only from `order` (the filter), so a
 * filter never makes a lane vanish.
 */
export function buildBoardModel(
	rows: readonly ScreenRowData[],
	columns: readonly ScreenColumn[],
	order: ArrayLike<number>,
	boardBy: string,
): BoardLane[] {
	const column = columns.find((c) => c.key === boardBy);
	if (!column) return [];
	const lanes = new Map<string, BoardLane>();
	const laneOf = (rowIndex: number): string => {
		const text = cellText(
			(rows[rowIndex] as ScreenRowData)[column.key],
			column.type,
		).trim();
		return text === "" ? EMPTY_LANE_KEY : `v:${normalizeLane(text)}`;
	};
	const laneKeys = new Array<string>(rows.length);
	for (let r = 0; r < rows.length; r++) {
		const key = laneOf(r);
		laneKeys[r] = key;
		if (lanes.has(key)) continue;
		const text = cellText(
			(rows[r] as ScreenRowData)[column.key],
			column.type,
		).trim();
		lanes.set(key, {
			key,
			kind: key === EMPTY_LANE_KEY ? "empty" : "value",
			label: key === EMPTY_LANE_KEY ? EMPTY_GROUP_LABEL : text,
			total: 0,
			rowIndexes: [],
		});
	}
	const valueLanes = [...lanes.values()].filter((l) => l.kind === "value");
	const shown = new Set(valueLanes.slice(0, BOARD_MAX_LANES).map((l) => l.key));
	let other: BoardLane | null = null;
	if (valueLanes.length > BOARD_MAX_LANES) {
		other = {
			key: OTHER_LANE_KEY,
			kind: "other",
			label: "Other",
			total: 0,
			rowIndexes: [],
		};
	}
	for (let i = 0; i < order.length; i++) {
		const rowIndex = order[i] as number;
		const key = laneKeys[rowIndex] as string;
		const lane =
			key === EMPTY_LANE_KEY || shown.has(key) ? lanes.get(key) : other;
		if (!lane) continue;
		lane.total++;
		lane.rowIndexes.push(rowIndex);
	}
	const result = valueLanes.filter((l) => shown.has(l.key));
	if (other) result.push(other);
	const empty = lanes.get(EMPTY_LANE_KEY);
	// The "No value" lane exists only when some row has no value (even if filtered out).
	if (empty) result.push(empty);
	return result;
}

/** Arrow-key move on a board: left/right = neighbouring non-empty lane (same height when possible), up/down = within the lane. */
export function boardMove(
	lanes: readonly BoardLane[],
	selectedRowIndex: number | null,
	key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
): number | null {
	const filled = lanes.filter((l) => l.rowIndexes.length > 0);
	if (filled.length === 0) return null;
	if (selectedRowIndex === null) return filled[0]?.rowIndexes[0] ?? null;
	const laneAt = filled.findIndex((l) =>
		l.rowIndexes.includes(selectedRowIndex),
	);
	if (laneAt < 0) return filled[0]?.rowIndexes[0] ?? null;
	const lane = filled[laneAt] as BoardLane;
	const at = lane.rowIndexes.indexOf(selectedRowIndex);
	if (key === "ArrowUp") return lane.rowIndexes[Math.max(0, at - 1)] ?? null;
	if (key === "ArrowDown")
		return (
			lane.rowIndexes[Math.min(lane.rowIndexes.length - 1, at + 1)] ?? null
		);
	const nextLane =
		filled[key === "ArrowLeft" ? laneAt - 1 : laneAt + 1] ?? lane;
	return (
		nextLane.rowIndexes[Math.min(nextLane.rowIndexes.length - 1, at)] ?? null
	);
}

// ----------------------------------------------------- list navigation / ids

/** Next/previous visible row; clamps at the ends; no selection starts at the first (or last for -1... never: Up with none = first). */
export function stepRow(
	visibleRows: readonly number[],
	current: number | null,
	step: "down" | "up" | "first" | "last",
): number | null {
	if (visibleRows.length === 0) return null;
	if (step === "first") return visibleRows[0] ?? null;
	if (step === "last") return visibleRows[visibleRows.length - 1] ?? null;
	const at = current === null ? -1 : visibleRows.indexOf(current);
	if (step === "up")
		return visibleRows[at < 0 ? 0 : Math.max(0, at - 1)] ?? null;
	return visibleRows[Math.min(visibleRows.length - 1, at + 1)] ?? null;
}

/**
 * Keeps a selection across a reload: the same id when the row still exists,
 * else nothing (a removed row never leaves a ghost selection or a stale preview).
 */
export function reconcileSelection(
	selectedId: string | null,
	rows: readonly ScreenRowData[] | null,
): string | null {
	if (selectedId === null || rows === null) return selectedId;
	return rows.some((r) => r.id === selectedId) ? selectedId : null;
}

// ------------------------------------------------------------------ sizing

const SIZE_BY_TYPE: Record<string, [number, number, number]> = {
	number: [88, 64, 140],
	bytes: [88, 64, 140],
	date: [120, 88, 180],
	badge: [104, 72, 200],
};

/** Column widths on the engine's sizing rule: the heading column flexes, the rest keep their default and shrink toward their floor. */
export function screenColumnWidths(
	columns: readonly ScreenColumn[],
	availableWidth: number,
	flexKey?: string,
): { widths: number[]; totalWidth: number; overflow: boolean } {
	const specs: ColumnSizeSpec[] = columns.map((c, i) => {
		const [defaultWidth, min, max] = SIZE_BY_TYPE[c.type ?? ""] ?? [
			i === 0 ? 240 : 160,
			i === 0 ? 160 : 96,
			640,
		];
		return {
			id: c.key,
			defaultWidth,
			min,
			max,
			...(c.key === flexKey ? { isFlex: true } : {}),
		};
	});
	const sized = computeColumnWidths({
		columns: specs,
		availableWidth: Math.max(0, availableWidth),
	});
	return {
		widths: columns.map((c) => sized.widths[sized.ids.indexOf(c.key)] ?? 0),
		totalWidth: sized.totalWidth,
		overflow: sized.overflow,
	};
}

// ------------------------------------------------------------- card details

export interface PlacedDetails {
	inline: ScreenColumn[];
	below: ScreenColumn[];
}

/**
 * Stacked rows and board cards: which columns sit beside the title (short
 * values, at most 2) and which on the line under it (engine `placeCardDetails`).
 * `fields` = the columns to consider in priority order (title excluded).
 */
export function placeScreenDetails(
	row: ScreenRowData,
	fields: readonly ScreenColumn[],
	limit: number,
): PlacedDetails {
	const byKey = new Map(fields.map((c) => [c.key, c]));
	const details: CardDetail[] = [];
	for (const c of fields) {
		const value = row[c.key];
		const label = cellText(value, c.type);
		if (label === "") continue;
		details.push({
			field: c.key,
			kind:
				c.type === "date"
					? "date"
					: c.type === "number" || c.type === "bytes"
						? "number"
						: "text",
			label,
		});
	}
	const placed = placeCardDetails(details, limit);
	const pick = (list: CardDetail[]) =>
		list.map((d) => byKey.get(d.field) as ScreenColumn);
	return { inline: pick(placed.inline), below: pick(placed.below) };
}

// ----------------------------------------------------------------- preview

export type PreviewPlan =
	| { kind: "editor"; path: string }
	| { kind: "file"; path: string }
	| { kind: "details" };

const MARKDOWN_PATH = /\.(md|markdown|mdown)$/i;

export const isMarkdownPath = (path: string) => MARKDOWN_PATH.test(path);

/** What selecting ONE row shows: the editable editor (.md), the details card plus an "Open" for other files, or details only. */
export function previewPlan(row: ScreenRowData | null): PreviewPlan {
	if (!row) return { kind: "details" };
	const path = row.path;
	if (typeof path !== "string" || path === "") return { kind: "details" };
	return isMarkdownPath(path)
		? { kind: "editor", path }
		: { kind: "file", path };
}

/** What to ask before running an action: its `confirm` text; a `destructive` action without one still asks. */
export function actionConfirmText(action: {
	title: string;
	confirm?: string;
	destructive?: boolean;
}): string | null {
	if (action.confirm) return action.confirm;
	return action.destructive ? `${action.title}?` : null;
}

/** A row is locked when it carries a non-empty `locked` reason (spec); its actions are off. */
export function lockedReason(row: ScreenRowData | null): string | null {
	if (!row) return null;
	const reason = row.locked;
	return typeof reason === "string" && reason !== "" ? reason : null;
}

/** The view's sort as the screen's initial sort state. */
export function initialSort(
	view: { sort?: SortState } | undefined,
): SortState | null {
	return view?.sort ? { ...view.sort } : null;
}
