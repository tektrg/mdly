/**
 * One column order for the document table: after the pinned Name, built-in
 * columns (Folder / Modified / Created) and property columns (front matter,
 * Word count, Size…) mix freely. Pure, so the store, the header and tests
 * share it.
 *
 * Persisted per view as `columnOrder` (saved views in views.json, the unsaved
 * view in workspace state). `propertyColumns` stays the source of WHICH
 * property columns show, kept in the same relative order, so the board, the
 * CLI and older builds keep reading it.
 */
import type { DocumentTableColumn } from "./documentTableView";
import type { PropertyFieldId } from "./properties/propertyFields";

/** A built-in column that can move (Name is pinned first). */
export type MovableBuiltinColumn = Exclude<DocumentTableColumn, "name">;
/** Any column after Name. */
export type ColumnOrderKey = MovableBuiltinColumn | PropertyFieldId;

const MOVABLE_BUILTINS: readonly MovableBuiltinColumn[] = [
	"folder",
	"modified",
	"created",
];

export function isBuiltinTableColumn(
	value: string,
): value is DocumentTableColumn {
	return value === "name" || (MOVABLE_BUILTINS as string[]).includes(value);
}

/**
 * The view's columns after Name.
 * - No stored order (old views): built-ins in `builtinFallback` (the old
 *   global order), then `propertyColumns` — the exact old visual order.
 * - Stored order: built-ins keep their stored slots; the stored property
 *   slots are filled with the visible properties in `propertyColumns` order
 *   (so an outside reorder/hide of `propertyColumns` still applies); missing
 *   built-ins and extra properties append.
 */
export function resolveColumnOrder(
	stored: readonly string[] | undefined,
	builtinFallback: readonly DocumentTableColumn[],
	propertyColumns: readonly PropertyFieldId[],
): ColumnOrderKey[] {
	const builtins = builtinFallback.filter(
		(column): column is MovableBuiltinColumn => column !== "name",
	);
	for (const column of MOVABLE_BUILTINS) {
		if (!builtins.includes(column)) builtins.push(column);
	}
	const properties = [...new Set(propertyColumns)];
	if (!stored) return [...builtins, ...properties];
	const visible = new Set<string>(properties);
	const result: ColumnOrderKey[] = [];
	const seen = new Set<string>();
	let nextProperty = 0;
	for (const entry of stored) {
		if (seen.has(entry)) continue;
		seen.add(entry);
		if ((MOVABLE_BUILTINS as string[]).includes(entry)) {
			result.push(entry as MovableBuiltinColumn);
		} else if (visible.has(entry) && nextProperty < properties.length) {
			result.push(properties[nextProperty] as PropertyFieldId);
			nextProperty += 1;
		}
	}
	for (const column of builtins) {
		if (!result.includes(column)) result.push(column);
	}
	return [...result, ...properties.slice(nextProperty)];
}

/** Splice move within the order (indexes after Name); same array when a no-op. */
export function moveInColumnOrder(
	order: readonly ColumnOrderKey[],
	from: number,
	to: number,
): readonly ColumnOrderKey[] {
	if (
		from === to ||
		from < 0 ||
		to < 0 ||
		from >= order.length ||
		to >= order.length
	) {
		return order;
	}
	const next = [...order];
	const [moved] = next.splice(from, 1);
	next.splice(to, 0, moved as ColumnOrderKey);
	return next;
}

/** The view fields to write for a new order. */
export function columnOrderEdit(order: readonly ColumnOrderKey[]): {
	columnOrder: string[];
	propertyColumns: PropertyFieldId[];
} {
	return {
		columnOrder: [...order],
		propertyColumns: order.filter(
			(key): key is PropertyFieldId => !isBuiltinTableColumn(key),
		),
	};
}

/**
 * Header drop: `slot` is the insertion point among all header cells (0 =
 * before Name). Clamped past Name; `to` is the target index after removal,
 * both counted over all cells. `to === null` = no-op.
 */
export function resolveColumnDrop(
	sourceIndex: number,
	slot: number,
	cellCount: number,
): { slot: number; to: number | null } {
	const clamped = Math.min(cellCount, Math.max(1, slot));
	const to = clamped > sourceIndex ? clamped - 1 : clamped;
	return { slot: clamped, to: to === sourceIndex ? null : to };
}
