import {
	type ColumnLayout,
	type ColumnSizeSpec,
	type ColumnSizingResult,
	computeColumnWidths,
} from "@tektrg/table-core";
import { type RefObject, useLayoutEffect, useState } from "react";

/**
 * Glue between MDLY's tables and the portfolio column-sizing rule
 * (`@tektrg/table-core` computeColumnWidths / setColumnWidth / resetColumnWidths).
 * Saved widths are stored as table-core `ColumnLayout[]` (`{ fieldId, widthPx }`).
 */

/**
 * Reads a stored layout: the current `ColumnLayout[]` shape, or the legacy
 * `{ [columnId]: px }` record written before table-core sizing. Drops the flex
 * column (its width is never saved) and anything that isn't a positive number.
 */
export function parseStoredWidths(
	raw: unknown,
	flexId: string,
): ColumnLayout[] {
	const out: ColumnLayout[] = [];
	const push = (fieldId: unknown, widthPx: unknown) => {
		if (typeof fieldId !== "string" || fieldId === flexId) return;
		if (typeof widthPx !== "number" || !Number.isFinite(widthPx)) return;
		if (widthPx <= 0 || out.some((c) => c.fieldId === fieldId)) return;
		out.push({ fieldId, widthPx: Math.round(widthPx) });
	};
	if (Array.isArray(raw)) {
		for (const entry of raw) {
			if (typeof entry === "object" && entry !== null) {
				const { fieldId, widthPx } = entry as Record<string, unknown>;
				push(fieldId, widthPx);
			}
		}
	} else if (typeof raw === "object" && raw !== null) {
		for (const [key, value] of Object.entries(raw)) push(key, value);
	}
	return out;
}

/**
 * Loads saved widths from `key`; when absent, migrates `legacyKey` (old record
 * shape) into `key` once and removes the legacy entry. Never throws.
 */
export function loadStoredWidths(
	key: string,
	legacyKey: string,
	flexId: string,
): ColumnLayout[] {
	try {
		const raw = localStorage.getItem(key);
		if (raw !== null) return parseStoredWidths(JSON.parse(raw), flexId);
		const legacy = localStorage.getItem(legacyKey);
		if (legacy === null) return [];
		const migrated = parseStoredWidths(JSON.parse(legacy), flexId);
		localStorage.setItem(key, JSON.stringify(migrated));
		localStorage.removeItem(legacyKey);
		return migrated;
	} catch {
		return [];
	}
}

export function saveStoredWidths(key: string, columns: ColumnLayout[]) {
	try {
		localStorage.setItem(key, JSON.stringify(columns));
	} catch {
		// Storage full or unavailable — widths still apply for this session.
	}
}

/** `{ id: px }` view of a saved layout, for `computeColumnWidths({ saved })`. */
export function savedWidthMap(columns: ColumnLayout[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const c of columns)
		if (c.widthPx !== undefined) out[c.fieldId] = c.widthPx;
	return out;
}

/**
 * Widths for `ids` (display order). `availableWidth` is the measured content
 * width minus inter-column gaps; `null` while unmeasured, in which case every
 * non-flex column gets its saved/default width and the flex column its floor.
 */
export function layoutColumns(
	specs: ColumnSizeSpec[],
	ids: readonly string[],
	saved: ColumnLayout[],
	availableWidth: number | null,
): ColumnSizingResult {
	const byId = new Map(specs.map((s) => [s.id, s]));
	const columns = ids.flatMap((id) => {
		const s = byId.get(id);
		return s ? [s] : [];
	});
	const input = { columns, order: [...ids], saved: savedWidthMap(saved) };
	if (availableWidth !== null) {
		return computeColumnWidths({ ...input, availableWidth });
	}
	// Unmeasured: room for everyone, then the flex column back to its floor.
	const roomy = computeColumnWidths({
		...input,
		availableWidth: Number.MAX_SAFE_INTEGER / 2,
	});
	const flex = Math.max(
		0,
		columns.findIndex((c) => c.isFlex === true),
	);
	const widths = roomy.widths.map((w, i) =>
		i === flex ? (columns[i]?.min ?? 0) : w,
	);
	const totalWidth = widths.reduce((a, w) => a + w, 0);
	return { ids: roomy.ids, widths, totalWidth, overflow: false };
}

/**
 * CSS grid template from a sizing result. Unmeasured: the flex track becomes
 * `minmax(<floor>px,1fr)` so the first paint already fills the row.
 */
export function gridTemplateFromWidths(
	result: ColumnSizingResult,
	flexId: string,
	measured: boolean,
): string {
	return result.ids
		.map((id, i) =>
			!measured && id === flexId
				? `minmax(${result.widths[i]}px,1fr)`
				: `${result.widths[i]}px`,
		)
		.join(" ");
}

/**
 * Content-box width of `ref`, kept current with a ResizeObserver (whole px,
 * equal values skipped, so a resize re-renders only when the width changes;
 * nothing reads layout during render). `null` until first measured.
 */
export function useContentWidth(
	ref: RefObject<HTMLElement | null>,
): number | null {
	const [width, setWidth] = useState<number | null>(null);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver((entries) => {
			const box = entries[entries.length - 1]?.contentRect;
			if (!box) return;
			const next = Math.floor(box.width);
			setWidth((prev) => (prev === next ? prev : next));
		});
		observer.observe(el);
		return () => observer.disconnect();
	}, [ref]);
	return width;
}
