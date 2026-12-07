/**
 * The optional `view` of a sidebar screen (spec "Screen view"): how the host
 * shows the list rows. Authors get strict errors from the spec test; a HOST is
 * tolerant, so everything here drops what it cannot use and never throws.
 */
import type { ColumnSpec } from "./manifest";

export type ScreenViewType = "table" | "board" | "list";

/** A cleaned `view`: every key that names a column is a real column key. */
export interface ScreenView {
	type: ScreenViewType;
	groupBy?: string;
	boardBy?: string;
	cardTitle?: string;
	cardFields?: string[];
	sort?: { key: string; dir: "asc" | "desc" };
}

export const DEFAULT_SCREEN_VIEW: ScreenView = { type: "table" };
const TYPES: readonly string[] = ["table", "board", "list"];
export const MAX_CARD_FIELDS = 12;

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/** Cleans a raw manifest `view` against the screen's columns. Bad or unknown keys are dropped. */
export function resolveScreenView(
	raw: unknown,
	columns: readonly Pick<ColumnSpec, "key">[],
): ScreenView {
	if (!isObject(raw)) return { ...DEFAULT_SCREEN_VIEW };
	const keys = new Set(columns.map((c) => c.key));
	const column = (v: unknown): string | undefined =>
		typeof v === "string" && keys.has(v) ? v : undefined;
	const type: ScreenViewType =
		typeof raw.type === "string" && TYPES.includes(raw.type)
			? (raw.type as ScreenViewType)
			: "table";
	const view: ScreenView = { type };
	const groupBy = column(raw.groupBy);
	if (groupBy) view.groupBy = groupBy;
	// A board without a lane column cannot be drawn: the plain table is the fallback.
	const boardBy = column(raw.boardBy);
	if (boardBy && type === "board") view.boardBy = boardBy;
	if (type === "board" && !view.boardBy) view.type = "table";
	const cardTitle = column(raw.cardTitle);
	if (cardTitle) view.cardTitle = cardTitle;
	if (Array.isArray(raw.cardFields)) {
		const fields = raw.cardFields
			.map(column)
			.filter((k): k is string => k !== undefined);
		const unique = [...new Set(fields)].slice(0, MAX_CARD_FIELDS);
		if (unique.length > 0) view.cardFields = unique;
	}
	if (isObject(raw.sort)) {
		const key = column(raw.sort.key);
		const dir = raw.sort.dir;
		if (key && (dir === "asc" || dir === "desc")) view.sort = { key, dir };
	}
	return view;
}
