/**
 * Filter + sort for a plugin screen's rows. Pure and headless.
 *
 * The screen has to stay instant at 50,000 rows ("UI never waits", <= 100 ms
 * per action), so the expensive work is split by when it can happen:
 *
 *  - `index()` folds every row's text ONCE, in short time slices that yield to
 *    the event loop, so the rows paint first and typing/scrolling never stall;
 *  - `order()` is then plain loops over precomputed arrays: a filter is one
 *    `includes` pass, a sort is one comparator pass over precomputed keys
 *    (cached per column + direction, so a repeat click or a filter change on
 *    top of a sort costs only the filter pass).
 *
 * Text folding and natural order come from `@tektrg/table-core`, the same
 * rules every other table in the portfolio uses.
 */
import { foldText, naturalSortKey } from "@tektrg/table-core";

export interface ScreenColumn {
	key: string;
	title: string;
	type?: string;
}

export type ScreenRowData = { id: string; [key: string]: unknown };
export interface SortState {
	key: string;
	dir: "asc" | "desc";
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

export function formatBytes(n: number): string {
	if (!Number.isFinite(n) || n < 0) return "";
	if (n < 1000) return `${n} B`;
	const units = ["KB", "MB", "GB", "TB"];
	let v = n / 1000;
	let u = 0;
	while (v >= 1000 && u < units.length - 1) {
		v /= 1000;
		u++;
	}
	return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10} ${units[u]}`;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** Display text of one cell (spec "Row links": date = epoch seconds, bytes/number = number, link = {label}). */
export function cellText(value: unknown, type?: string): string {
	if (value === null || value === undefined) return "";
	switch (type) {
		case "link":
			return isRecord(value) && typeof value.label === "string"
				? value.label
				: "";
		case "links":
			return Array.isArray(value)
				? value
						.map((v) =>
							isRecord(v) && typeof v.label === "string" ? v.label : "",
						)
						.filter(Boolean)
						.join(", ")
				: "";
		case "number":
			return typeof value === "number" ? String(value) : "";
		case "bytes":
			return typeof value === "number" ? formatBytes(value) : "";
		case "date":
			return typeof value === "number" && value > 0
				? dateFormat.format(new Date(value * 1000))
				: "";
		default:
			return typeof value === "string" || typeof value === "number"
				? String(value)
				: "";
	}
}

/** Comparable value of a cell; empty cells are `null` and always sort last. */
function sortValue(value: unknown, type?: string): number | string | null {
	if (type === "number" || type === "bytes" || type === "date") {
		return typeof value === "number" && Number.isFinite(value) ? value : null;
	}
	const text = cellText(value, type);
	return text === "" ? null : naturalSortKey(text);
}

const SLICE_MS = 8;
const yieldToEventLoop = () => new Promise<void>((r) => setTimeout(r, 0));

export class ScreenTable {
	readonly rows: readonly ScreenRowData[];
	readonly columns: readonly ScreenColumn[];
	private haystack: string[] = [];
	private done = false;
	private readonly sortKeys = new Map<string, Array<number | string | null>>();
	private readonly sorted = new Map<string, Uint32Array>();
	private readonly identity: Uint32Array;
	private lastFilter = "";
	private lastMask: Uint8Array | null = null;

	constructor(
		rows: readonly ScreenRowData[],
		columns: readonly ScreenColumn[],
	) {
		this.rows = rows;
		this.columns = columns;
		this.identity = Uint32Array.from({ length: rows.length }, (_, i) => i);
	}

	/** True once every row's text is folded; until then a filter cannot be applied. */
	get ready(): boolean {
		return this.done;
	}

	/** Folds all rows in <= 8 ms slices. Resolves early (not ready) when `signal` aborts. */
	async index(signal?: { aborted: boolean }): Promise<void> {
		const textColumns = this.columns.filter(
			(c) => c.type !== "number" && c.type !== "bytes" && c.type !== "date",
		);
		const out: string[] = new Array(this.rows.length);
		let i = 0;
		while (i < this.rows.length) {
			const sliceEnd = performance.now() + SLICE_MS;
			do {
				const row = this.rows[i] as ScreenRowData;
				let text = "";
				for (const c of textColumns) {
					const t = cellText(row[c.key], c.type);
					if (t) text += `${t}\n`;
				}
				out[i] = foldText(text);
				i++;
			} while (i < this.rows.length && performance.now() < sliceEnd);
			if (i < this.rows.length) {
				await yieldToEventLoop();
				if (signal?.aborted) return;
			}
		}
		this.haystack = out;
		this.done = true;
	}

	private keysFor(column: ScreenColumn) {
		let keys = this.sortKeys.get(column.key);
		if (!keys) {
			keys = this.rows.map((row) => sortValue(row[column.key], column.type));
			this.sortKeys.set(column.key, keys);
		}
		return keys;
	}

	private sortedOrder(sort: SortState): Uint32Array {
		const column = this.columns.find((c) => c.key === sort.key);
		if (!column) return this.identity;
		const cacheKey = `${sort.key}:${sort.dir}`;
		const cached = this.sorted.get(cacheKey);
		if (cached) return cached;
		const keys = this.keysFor(column);
		const sign = sort.dir === "asc" ? 1 : -1;
		const order = Uint32Array.from(this.identity);
		order.sort((a, b) => {
			const x = keys[a] as number | string | null;
			const y = keys[b] as number | string | null;
			if (x === y) return a - b;
			if (x === null) return 1;
			if (y === null) return -1;
			return x < y ? -sign : sign;
		});
		this.sorted.set(cacheKey, order);
		return order;
	}

	private maskFor(filter: string): Uint8Array | null {
		const words = foldText(filter).split(/\s+/).filter(Boolean);
		if (words.length === 0 || !this.done) return null;
		const key = words.join(" ");
		if (key === this.lastFilter && this.lastMask) return this.lastMask;
		const mask = new Uint8Array(this.rows.length);
		const hay = this.haystack;
		outer: for (let i = 0; i < hay.length; i++) {
			const h = hay[i] as string;
			for (const w of words) if (!h.includes(w)) continue outer;
			mask[i] = 1;
		}
		this.lastFilter = key;
		this.lastMask = mask;
		return mask;
	}

	/** Row indexes to show, in order. Before `ready`, the filter is ignored (the caller re-asks when indexing ends). */
	order(filter: string, sort: SortState | null): Uint32Array {
		const base = sort ? this.sortedOrder(sort) : this.identity;
		const mask = this.maskFor(filter);
		if (!mask) return base;
		let count = 0;
		for (let i = 0; i < base.length; i++)
			count += mask[base[i] as number] as number;
		const out = new Uint32Array(count);
		let n = 0;
		for (let i = 0; i < base.length; i++) {
			const r = base[i] as number;
			if (mask[r]) out[n++] = r;
		}
		return out;
	}
}
