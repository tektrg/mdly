import { rowDate } from "@mdly/workspace-kit";
import { type ColumnOrderKey, isBuiltinTableColumn } from "./columnOrder";
import type { DocumentTableRow } from "./documentTableView";
import { lastFolderName } from "./FolderChip";
import type { NavDensityTier } from "./navDensity";
import { isBuiltinFieldId } from "./properties/builtinFields";
import { formatPropertyValue } from "./properties/propertyFields";

/**
 * One detail a condensed (card-layout) row shows for a column.
 * - `short`: sits right of the title (dates, numbers, short words).
 * - `long`: truncated on the line under the title.
 * - `chips`: one chip per value (multi-select / tags), on the line under the title.
 * - `folder`: the folder chip, on the line under the title.
 */
export type CardDetail = {
	column: ColumnOrderKey;
	kind: "short" | "long" | "chips" | "folder";
	label: string;
	title?: string;
	chips?: string[];
};

/**
 * Rule: a condensed row shows the first N columns after Name, in the view's
 * column order, skipping columns whose value is empty for that row (so empties
 * never leave a gap and the next column moves up). N grows with the tier:
 * list (260–399px) 2, card (400–559px) 3, table (560px+) 4.
 */
export const CARD_DETAIL_LIMIT: Record<NavDensityTier, number> = {
	rail: 0,
	list: 2,
	card: 3,
	table: 4,
};

/** At most this many short details share the title line; the rest wrap below. */
export const CARD_INLINE_LIMIT = 2;

/** A plain text value up to this length reads as short (inline right of the title). */
const SHORT_TEXT_MAX = 14;

type CardRow = Pick<
	DocumentTableRow,
	"modifiedAt" | "createdAt" | "folderLabel" | "properties"
>;

function detailFor(
	row: CardRow,
	column: ColumnOrderKey,
	now: Date,
): CardDetail | null {
	if (column === "modified" || column === "created") {
		const date = rowDate(
			row.modifiedAt * 1000,
			row.createdAt * 1000,
			column,
			now,
		);
		return date.label
			? { column, kind: "short", label: date.label, title: date.title }
			: null;
	}
	if (column === "folder") {
		return lastFolderName(row.folderLabel) === ""
			? null
			: { column, kind: "folder", label: row.folderLabel };
	}
	if (isBuiltinTableColumn(column)) return null;
	const value = row.properties?.[column];
	if (Array.isArray(value)) {
		const chips = value
			.map((item) => String(item).trim())
			.filter((item) => item.length > 0);
		return chips.length > 0
			? { column, kind: "chips", label: chips.join(", "), chips }
			: null;
	}
	const label = formatPropertyValue(value, column).trim();
	if (!label) return null;
	const short =
		isBuiltinFieldId(column) ||
		typeof value === "number" ||
		typeof value === "boolean" ||
		label.length <= SHORT_TEXT_MAX;
	return { column, kind: short ? "short" : "long", label, title: label };
}

/**
 * The details a condensed row shows, split into the title line (`inline`) and
 * the line below (`below`), both in column order. `order` is the view's
 * columns (Name may be included; it is skipped). With no data column at all,
 * falls back to the one date the old card showed (the sort date, else modified).
 */
export function cardDetails(
	row: CardRow,
	order: readonly ColumnOrderKey[] | readonly string[],
	navTier: NavDensityTier,
	sortColumn: string | undefined,
	now = new Date(),
): { inline: CardDetail[]; below: CardDetail[] } {
	const dataColumns = (order as readonly string[]).filter(
		(column) => column !== "name",
	) as ColumnOrderKey[];
	if (dataColumns.length === 0) {
		const date = rowDate(
			row.modifiedAt * 1000,
			row.createdAt * 1000,
			sortColumn,
			now,
		);
		return {
			inline: date.label
				? [
						{
							column: date.field,
							kind: "short",
							label: date.label,
							title: date.title,
						},
					]
				: [],
			below: [],
		};
	}
	const limit = CARD_DETAIL_LIMIT[navTier];
	const picked: CardDetail[] = [];
	for (const column of dataColumns) {
		if (picked.length >= limit) break;
		const detail = detailFor(row, column, now);
		if (detail) picked.push(detail);
	}
	const inline: CardDetail[] = [];
	const below: CardDetail[] = [];
	for (const detail of picked) {
		if (detail.kind === "short" && inline.length < CARD_INLINE_LIMIT) {
			inline.push(detail);
		} else {
			below.push(detail);
		}
	}
	return { inline, below };
}
