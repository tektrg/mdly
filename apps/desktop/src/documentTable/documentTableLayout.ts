import type { CSSProperties } from "react";
import { useMemo, useSyncExternalStore } from "react";
import {
	type ColumnOrderKey,
	isBuiltinTableColumn,
	resolveColumnOrder,
} from "./columnOrder";
import type { DocumentTableColumn } from "./documentTableView";
import {
	isPropertyFieldId,
	type PropertyFieldId,
} from "./properties/propertyFields";
import { useCurrentDocumentView } from "./useDocumentTableRows";

/** Any column a width can be stored for: built-in or front-matter property. */
export type DocumentTableLayoutColumn = DocumentTableColumn | PropertyFieldId;

/** Default track of a property column (full table only). */
const PROPERTY_TRACK = "minmax(0,9rem)";
/** Name's track once property columns exist: a floor so they can't squeeze it to 0. */
const NAME_TRACK_WITH_PROPERTIES = "minmax(12rem,1fr)";

/**
 * Column order + widths for the All-documents table, shared by the
 * full-width header, the body rows, and the narrow list's secondary line.
 *
 * One external store (not component state) so the header and the virtualized
 * rows — mounted together but in different subtrees — can never disagree.
 * Persisted globally in localStorage: the column set is fixed, so there is
 * nothing per-workspace to key on. Name is pinned first; only folder,
 * modified and created participate in reorder.
 */

export const DEFAULT_COLUMN_ORDER: DocumentTableColumn[] = [
	"name",
	"folder",
	"modified",
	"created",
];

const DEFAULT_TRACK: Record<DocumentTableColumn, string> = {
	// Mirrors DOCUMENT_TABLE_GRID_TEMPLATE literal for literal, so the default
	// render is byte-identical with or without this module in the path.
	name: "minmax(0,1fr)",
	folder: "minmax(0,11rem)",
	modified: "minmax(0,10rem)",
	created: "minmax(0,10rem)",
};

const ORDER_STORAGE_KEY = "mdly-doc-table-column-order";
const WIDTH_STORAGE_KEY = "mdly-doc-table-column-widths";

export const MIN_COLUMN_WIDTH_PX = 80;
export const MAX_COLUMN_WIDTH_PX = 640;

function isTableColumn(value: unknown): value is DocumentTableColumn {
	return (
		value === "name" ||
		value === "folder" ||
		value === "modified" ||
		value === "created"
	);
}

/** Pure reorder with the Name-first pin baked in: index 0 never moves. */
export function moveColumnOrder(
	columns: DocumentTableColumn[],
	from: number,
	to: number,
): DocumentTableColumn[] {
	if (from < 1 || to < 1 || from >= columns.length || to >= columns.length) {
		return columns;
	}
	if (from === to) return columns;
	const next = [...columns];
	const [moved] = next.splice(from, 1);
	next.splice(to, 0, moved);
	return next;
}

/**
 * Insertion slot (0..centers.length) for a pointer at `clientX`: the number of
 * header cells whose horizontal center lies left of the pointer. Works over
 * gaps, padding and the pinned Name cell, so a drop never lands "nowhere".
 */
export function columnDropSlot(
	centers: readonly number[],
	clientX: number,
): number {
	let slot = 0;
	for (const center of centers) if (clientX > center) slot += 1;
	return slot;
}

/** Pure clamp for resize drags. */
export function clampColumnWidth(widthPx: number): number {
	if (!Number.isFinite(widthPx)) return MIN_COLUMN_WIDTH_PX;
	return Math.min(
		MAX_COLUMN_WIDTH_PX,
		Math.max(MIN_COLUMN_WIDTH_PX, Math.round(widthPx)),
	);
}

/**
 * Totally-ordered merge for loaded saves: unknown entries drop out, columns
 * added since the save (none today, but free) append, Name forced first so a
 * stale save can never unpin it.
 */
export function normalizeColumnOrder(saved: unknown): DocumentTableColumn[] {
	const kept = Array.isArray(saved) ? saved.filter(isTableColumn) : [];
	const missing = DEFAULT_COLUMN_ORDER.filter(
		(column) => !kept.includes(column),
	);
	const merged = [...kept, ...missing];
	return ["name", ...merged.filter((column) => column !== "name")];
}

function loadOrder(): DocumentTableColumn[] {
	try {
		const raw = localStorage.getItem(ORDER_STORAGE_KEY);
		if (!raw) return [...DEFAULT_COLUMN_ORDER];
		return normalizeColumnOrder(JSON.parse(raw) as unknown);
	} catch {
		return [...DEFAULT_COLUMN_ORDER];
	}
}

function loadWidths(): Partial<Record<DocumentTableLayoutColumn, number>> {
	try {
		const raw = localStorage.getItem(WIDTH_STORAGE_KEY);
		if (!raw) return {};
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) return {};
		const widths: Partial<Record<DocumentTableLayoutColumn, number>> = {};
		for (const [key, value] of Object.entries(
			parsed as Record<string, unknown>,
		)) {
			if (
				(isTableColumn(key) || isPropertyFieldId(key)) &&
				typeof value === "number"
			) {
				widths[key] = clampColumnWidth(value);
			}
		}
		return widths;
	} catch {
		return {};
	}
}

function persist(order: DocumentTableColumn[], widths: object) {
	try {
		localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(order));
		localStorage.setItem(WIDTH_STORAGE_KEY, JSON.stringify(widths));
	} catch {
		// Storage full or unavailable — layout still applies for this session.
	}
}

type LayoutSnapshot = {
	order: DocumentTableColumn[];
	widths: Partial<Record<DocumentTableLayoutColumn, number>>;
};

let snapshot: LayoutSnapshot = {
	order: loadOrder(),
	widths: loadWidths(),
};
let version = 0;
const listeners = new Set<() => void>();

function emit() {
	version += 1;
	persist(snapshot.order, snapshot.widths);
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function getVersion(): number {
	return version;
}

function getSnapshot(): LayoutSnapshot {
	return snapshot;
}

/**
 * The old global built-in order: now only the fallback for views that have no
 * stored `columnOrder` yet (so they keep the order they had).
 */
export function getGlobalBuiltinColumnOrder(): DocumentTableColumn[] {
	return snapshot.order;
}

export function moveDocumentTableColumn(from: number, to: number) {
	const next = moveColumnOrder(snapshot.order, from, to);
	if (next === snapshot.order) return;
	snapshot = { ...snapshot, order: next };
	emit();
}

export function setDocumentTableColumnWidth(
	column: DocumentTableLayoutColumn,
	widthPx: number,
) {
	const nextWidth = clampColumnWidth(widthPx);
	if (snapshot.widths[column] === nextWidth) return;
	snapshot = {
		...snapshot,
		widths: { ...snapshot.widths, [column]: nextWidth },
	};
	emit();
}

export function resetDocumentTableColumnWidth(
	column: DocumentTableLayoutColumn,
) {
	if (snapshot.widths[column] === undefined) return;
	const next = { ...snapshot.widths };
	delete next[column];
	snapshot = { ...snapshot, widths: next };
	emit();
}

export function resetDocumentTableLayout() {
	snapshot = { order: [...DEFAULT_COLUMN_ORDER], widths: {} };
	emit();
}

/** Test seam: re-reads storage so fixtures cannot leak between cases. */
export function resetDocumentTableLayoutForTests() {
	snapshot = { order: loadOrder(), widths: loadWidths() };
	version += 1;
	for (const listener of listeners) listener();
}

/**
 * Inline grid template for an ordered column set. Returns undefined while the
 * layout is stock, so the Tailwind grid literal stays the single source of
 * truth — inline style only ever overrides it, never duplicates it.
 */
export function gridTemplateFor(
	tableColumns: readonly DocumentTableLayoutColumn[],
	widths: Partial<Record<DocumentTableLayoutColumn, number>>,
): CSSProperties | undefined {
	const hasProperties = tableColumns.some(
		(column) => !isBuiltinTableColumn(column),
	);
	const customWidths = tableColumns.some(
		(column) => widths[column] !== undefined,
	);
	const reordered = tableColumns.join("|") !== DEFAULT_COLUMN_ORDER.join("|");
	if (!customWidths && !reordered && !hasProperties) {
		return undefined;
	}
	const track = (column: DocumentTableLayoutColumn, fallback: string) =>
		widths[column] !== undefined ? `${widths[column]}px` : fallback;
	return {
		gridTemplateColumns: tableColumns
			.map((column) =>
				track(
					column,
					!isBuiltinTableColumn(column)
						? PROPERTY_TRACK
						: column === "name" && hasProperties
							? NAME_TRACK_WITH_PROPERTIES
							: DEFAULT_TRACK[column],
				),
			)
			.join(" "),
	};
}

/**
 * Grid template for the peek list's one-line grid (`DocumentNarrowList`).
 * The full table's tracks (fixed 10-11rem data columns, `1fr` name) leave the
 * name column 0px wide at peek-list widths, so here every column shares the
 * width and the name keeps a floor. Follows the live column order; ignores
 * widths dragged in the full table, which were sized for a wider surface.
 */
export function narrowGridStyleFor(
	columns: DocumentTableColumn[],
): CSSProperties {
	return {
		gridTemplateColumns: columns
			.map((column) =>
				column === "name" ? "minmax(6rem,1.6fr)" : "minmax(0,1fr)",
			)
			.join(" "),
	};
}

/** The narrow list's secondary line: first data column in the live order. */
export function secondaryColumnFor(
	columns: DocumentTableColumn[],
): DocumentTableColumn {
	return columns.find((column) => column !== "name") ?? "folder";
}

export type DocumentTableLayout = {
	/** Built-in columns (Name first) in the view's order. */
	columns: DocumentTableColumn[];
	/** Visible property columns of the current view, in the view's order. */
	propertyColumns: PropertyFieldId[];
	/** Every full-table column, Name first, built-ins and properties mixed. */
	tableColumns: DocumentTableLayoutColumn[];
	widths: Partial<Record<DocumentTableLayoutColumn, number>>;
	gridStyle: CSSProperties | undefined;
	secondaryColumn: DocumentTableColumn;
	isCustomized: boolean;
};

export function useDocumentTableLayout(): DocumentTableLayout {
	useSyncExternalStore(subscribe, getVersion, getVersion);
	const { order, widths } = getSnapshot();
	const { propertyColumns: visible, columnOrder } = useCurrentDocumentView();
	return useMemo(() => {
		const unified: ColumnOrderKey[] = resolveColumnOrder(
			columnOrder,
			order,
			visible,
		);
		const tableColumns: DocumentTableLayoutColumn[] = ["name", ...unified];
		const columns = tableColumns.filter(isBuiltinTableColumn);
		const propertyColumns = unified.filter(
			(key): key is PropertyFieldId => !isBuiltinTableColumn(key),
		);
		return {
			columns,
			propertyColumns,
			tableColumns,
			widths,
			gridStyle: gridTemplateFor(tableColumns, widths),
			secondaryColumn: secondaryColumnFor(columns),
			isCustomized:
				Object.keys(widths).length > 0 ||
				columnOrder !== undefined ||
				order.join("|") !== DEFAULT_COLUMN_ORDER.join("|"),
		};

	}, [order, widths, visible, columnOrder]);}
