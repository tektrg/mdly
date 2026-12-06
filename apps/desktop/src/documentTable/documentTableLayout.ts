import {
	type ColumnLayout,
	type ColumnSizeSpec,
	clampColumnWidthFor,
	DEFAULT_USER_MAX_WIDTH_PX,
	DEFAULT_USER_MIN_WIDTH_PX,
	resetColumnWidths,
	setColumnWidth,
} from "@tektrg/table-core";
import type { CSSProperties } from "react";
import { useMemo, useSyncExternalStore } from "react";
import {
	gridTemplateFromWidths,
	layoutColumns,
	loadStoredWidths,
	saveStoredWidths,
} from "../lib/columnSizing";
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

/** Gap between grid cells (`gap-2` in DOCUMENT_TABLE_GRID_TEMPLATE). */
export const COLUMN_GAP_PX = 8;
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

/**
 * Column sizing (table-core rule): Name is the one flex column (floor 12rem);
 * the others keep their saved or default width and never grow on resize.
 */
const BUILTIN_SPECS: Record<DocumentTableColumn, ColumnSizeSpec> = {
	name: { id: "name", defaultWidth: 192, min: 192, max: 640, isFlex: true },
	folder: { id: "folder", defaultWidth: 176, min: 80, max: 640 },
	modified: { id: "modified", defaultWidth: 160, min: 80, max: 640 },
	created: { id: "created", defaultWidth: 160, min: 80, max: 640 },
};
const PROPERTY_DEFAULT_WIDTH_PX = 144;

export function columnSpecFor(
	column: DocumentTableLayoutColumn,
): ColumnSizeSpec {
	return isTableColumn(column)
		? BUILTIN_SPECS[column]
		: {
				id: column,
				defaultWidth: PROPERTY_DEFAULT_WIDTH_PX,
				min: 80,
				max: 640,
			};
}

const ORDER_STORAGE_KEY = "mdly-doc-table-column-order";
/** Saved widths, table-core `ColumnLayout[]`. */
const WIDTH_STORAGE_KEY = "mdly-doc-table-columns";
/** Pre-table-core `{ column: px }` record; migrated once into WIDTH_STORAGE_KEY. */
export const LEGACY_WIDTH_STORAGE_KEY = "mdly-doc-table-column-widths";

export const MIN_COLUMN_WIDTH_PX = DEFAULT_USER_MIN_WIDTH_PX;
export const MAX_COLUMN_WIDTH_PX = DEFAULT_USER_MAX_WIDTH_PX;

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

/** Pure clamp for resize drags: the column's own range, capped at 640. */
export function clampColumnWidth(
	widthPx: number,
	column: DocumentTableLayoutColumn = "folder",
): number {
	return clampColumnWidthFor(columnSpecFor(column), widthPx);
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

function isLayoutColumn(id: string): id is DocumentTableLayoutColumn {
	return isTableColumn(id) || isPropertyFieldId(id);
}

function loadWidths(): ColumnLayout[] {
	return loadStoredWidths(
		WIDTH_STORAGE_KEY,
		LEGACY_WIDTH_STORAGE_KEY,
		"name",
	).filter((c) => isLayoutColumn(c.fieldId));
}

function persist(order: DocumentTableColumn[], widths: ColumnLayout[]) {
	try {
		localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(order));
	} catch {
		// Storage full or unavailable — layout still applies for this session.
	}
	saveStoredWidths(WIDTH_STORAGE_KEY, widths);
}

type LayoutSnapshot = {
	order: DocumentTableColumn[];
	widths: ColumnLayout[];
	/** Header row content width (ResizeObserver); null until measured. Not persisted. */
	contentWidth: number | null;
};

let snapshot: LayoutSnapshot = {
	order: loadOrder(),
	widths: loadWidths(),
	contentWidth: null,
};
let version = 0;
const listeners = new Set<() => void>();

function notify() {
	version += 1;
	for (const listener of listeners) listener();
}

function emit() {
	persist(snapshot.order, snapshot.widths);
	notify();
}

/** Header row measured (content box). Re-renders only on an actual change. */
export function setDocumentTableContentWidth(widthPx: number | null) {
	if (snapshot.contentWidth === widthPx) return;
	snapshot = { ...snapshot, contentWidth: widthPx };
	notify();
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

/** A resize drag; Name (flex) is never saved. */
export function setDocumentTableColumnWidth(
	column: DocumentTableLayoutColumn,
	widthPx: number,
) {
	const next = setColumnWidth(snapshot.widths, column, widthPx, {
		column: columnSpecFor(column),
	});
	const before = snapshot.widths.find((c) => c.fieldId === column)?.widthPx;
	const after = next.find((c) => c.fieldId === column)?.widthPx;
	if (next === snapshot.widths || before === after) return;
	snapshot = { ...snapshot, widths: next };
	emit();
}

export function resetDocumentTableColumnWidth(
	column: DocumentTableLayoutColumn,
) {
	if (!snapshot.widths.some((c) => c.fieldId === column)) return;
	snapshot = {
		...snapshot,
		widths: resetColumnWidths(snapshot.widths, column).filter(
			(c) => c.widthPx !== undefined,
		),
	};
	emit();
}

export function resetDocumentTableLayout() {
	snapshot = { ...snapshot, order: [...DEFAULT_COLUMN_ORDER], widths: [] };
	emit();
}

/** Test seam: re-reads storage so fixtures cannot leak between cases. */
export function resetDocumentTableLayoutForTests() {
	snapshot = { order: loadOrder(), widths: loadWidths(), contentWidth: null };
	notify();
}

/**
 * Pixel widths for an ordered column set (table-core computeColumnWidths).
 * `contentWidth` = the header row's content box; gaps are taken off first.
 */
export function columnWidthsFor(
	tableColumns: readonly DocumentTableLayoutColumn[],
	widths: ColumnLayout[],
	contentWidth: number | null,
) {
	const available =
		contentWidth === null
			? null
			: Math.max(0, contentWidth - COLUMN_GAP_PX * (tableColumns.length - 1));
	return layoutColumns(
		tableColumns.map(columnSpecFor),
		tableColumns,
		widths,
		available,
	);
}

/** Inline grid template for an ordered column set (header and body rows share it). */
export function gridTemplateFor(
	tableColumns: readonly DocumentTableLayoutColumn[],
	widths: ColumnLayout[],
	contentWidth: number | null = null,
): CSSProperties {
	return {
		gridTemplateColumns: gridTemplateFromWidths(
			columnWidthsFor(tableColumns, widths, contentWidth),
			"name",
			contentWidth !== null,
		),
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
	/** Saved (user-dragged) widths, table-core `ColumnLayout[]`. */
	widths: ColumnLayout[];
	gridStyle: CSSProperties;
	secondaryColumn: DocumentTableColumn;
	isCustomized: boolean;
};

export function useDocumentTableLayout(): DocumentTableLayout {
	useSyncExternalStore(subscribe, getVersion, getVersion);
	const { order, widths, contentWidth } = getSnapshot();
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
			gridStyle: gridTemplateFor(tableColumns, widths, contentWidth),
			secondaryColumn: secondaryColumnFor(columns),
			isCustomized:
				widths.length > 0 ||
				columnOrder !== undefined ||
				order.join("|") !== DEFAULT_COLUMN_ORDER.join("|"),
		};
	}, [order, widths, contentWidth, visible, columnOrder]);
}
