import { rowDate } from "@mdly/workspace-kit";
import {
	placeCardDetails,
	type CardDetail as SharedCardDetail,
} from "@tektrg/table-core";
import { type ColumnOrderKey, isBuiltinTableColumn } from "./columnOrder";
import type { DocumentTableRow } from "./documentTableView";
import { lastFolderName } from "./FolderChip";
import { type NavDensityTier, navDetailLimit } from "./navDensity";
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
 * Rule (table-core `placeCardDetails`): a condensed row shows the first N
 * columns after Name, in the view's column order, skipping empty values. N is
 * the tier's detail limit (`navDetailLimit`). Short values (dates, numbers,
 * booleans, text up to 14 chars) sit right of the title, max 2; the rest wrap.
 */
type Candidate = { detail: CardDetail; shared: SharedCardDetail };

type CardRow = Pick<
	DocumentTableRow,
	"modifiedAt" | "createdAt" | "folderLabel" | "properties"
>;

function detailFor(
	row: CardRow,
	column: ColumnOrderKey,
	now: Date,
): Candidate | null {
	const make = (
		kind: SharedCardDetail["kind"],
		detail: Omit<CardDetail, "column">,
	): Candidate => ({
		detail: { column, ...detail },
		shared: {
			field: column,
			kind,
			label: detail.label,
			...(detail.chips ? { chips: detail.chips } : {}),
		},
	});
	if (column === "modified" || column === "created") {
		const date = rowDate(
			row.modifiedAt * 1000,
			row.createdAt * 1000,
			column,
			now,
		);
		return date.label
			? make("date", { kind: "short", label: date.label, title: date.title })
			: null;
	}
	if (column === "folder") {
		return lastFolderName(row.folderLabel) === ""
			? null
			: make("folder", { kind: "folder", label: row.folderLabel });
	}
	if (isBuiltinTableColumn(column)) return null;
	const value = row.properties?.[column];
	if (Array.isArray(value)) {
		const chips = value
			.map((item) => String(item).trim())
			.filter((item) => item.length > 0);
		return chips.length > 0
			? make("chips", { kind: "chips", label: chips.join(", "), chips })
			: null;
	}
	const label = formatPropertyValue(value, column).trim();
	if (!label) return null;
	const kind =
		typeof value === "number"
			? "number"
			: typeof value === "boolean"
				? "boolean"
				: "text";
	return make(kind, { kind: "short", label, title: label });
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
	const candidates: Candidate[] = [];
	const byShared = new Map<SharedCardDetail, CardDetail>();
	for (const column of dataColumns) {
		const candidate = detailFor(row, column, now);
		if (!candidate) continue;
		candidates.push(candidate);
		byShared.set(candidate.shared, candidate.detail);
	}
	const placed = placeCardDetails(
		candidates.map((candidate) => candidate.shared),
		navDetailLimit(navTier),
	);
	const back = (shared: SharedCardDetail): CardDetail => {
		const detail = byShared.get(shared) as CardDetail;
		// Text that landed below is shown as one truncated line.
		return detail.kind === "short" && shared.kind === "text"
			? { ...detail, kind: "long" }
			: detail;
	};
	const inline = placed.inline.map(back);
	const below = placed.below.map(back);
	return { inline, below };
}
