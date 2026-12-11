import {
	type ListDensityMode,
	type ListDensityResult,
	type ListDensityTier,
	resolveListDensity,
} from "@tektrg/table-core";
import { NAV_RAIL_MIN_WIDTH, PEEK_DOCUMENT_MIN_WIDTH } from "../lib/navLayout";

/**
 * R9's four density tiers, and R13's divider clamp, as pure arithmetic.
 *
 * Nothing here reads the DOM or `window`: density is driven by the CONTAINER
 * width the caller measured, so the same number always yields the same tier no
 * matter how wide the window around it is (EC-20). It also keeps every claim in
 * this file provable under happy-dom, which has no layout at all.
 */

export type NavDensityTier = ListDensityTier;
/** Per-view lock persisted as the view's `listDensity` (absent = auto). */
export type NavDensityMode = ListDensityMode;

/**
 * The fields a row can show, in the order they earn their place as the list
 * widens. A tier never *picks* fields — it takes a PREFIX of this one array
 * (table-core `resolveListDensity`).
 */
export const COLUMN_PRIORITY = ["name", "modified", "folder", "tags"] as const;

export type NavColumn = (typeof COLUMN_PRIORITY)[number];

/**
 * Table (one line under column headers) starts here instead of table-core's
 * default 560: the peek list can only grow to the split minus the document's
 * minimum, so on a 1280px window with the sidebar open it tops out at 460 and
 * 560 would never be reached. 440 keeps the ladder non-decreasing (card 320).
 */
export const NAV_TABLE_MIN_WIDTH = 440;

/** Card starts at 320 (table-core default 400): cards fit a narrow peek list (owner, 2026-12-11). */
export const NAV_CARD_MIN_WIDTH = 320;

const NAV_DENSITY_THRESHOLDS = {
	card: NAV_CARD_MIN_WIDTH,
	table: NAV_TABLE_MIN_WIDTH,
} as const;

/**
 * R9 on the shared rule: tier from the measured CONTAINER width (never the
 * window), with hysteresis from `previous` and the per-view lock in `mode`.
 */
export function resolveNavDensity({
	width,
	previous,
	mode,
}: {
	width: number;
	previous?: NavDensityTier;
	mode?: NavDensityMode;
}): ListDensityResult {
	return resolveListDensity({
		width,
		fields: COLUMN_PRIORITY,
		previous,
		mode,
		thresholds: NAV_DENSITY_THRESHOLDS,
	});
}

/**
 * Min width the rows keep under a LOCKED tier (shared rule's `minWidth`): Card
 * 320, List 260, Table {@link NAV_TABLE_MIN_WIDTH}, Rail 0. Below it the list
 * scrolls sideways instead of squeezing.
 */
export function navLockedMinWidth(tier: NavDensityTier): number {
	return resolveNavDensity({ width: -1, mode: tier }).minWidth;
}

/**
 * The peek list's tier from its MEASURED width plus the auto history to keep.
 * Unmeasured (<= 0) = previous tier else List (shared rule), and the history
 * is never written from a guess; a locked tier never writes it either.
 */
export function resolvePeekNavDensity({
	measuredWidth,
	previous,
	mode,
}: {
	measuredWidth: number;
	previous?: NavDensityTier;
	mode?: NavDensityMode;
}): { density: ListDensityResult; previous?: NavDensityTier } {
	const measured = Number.isFinite(measuredWidth) && measuredWidth > 0;
	const density = resolveNavDensity({
		width: measured ? measuredWidth : -1,
		previous,
		mode,
	});
	return {
		density,
		previous: measured && !density.locked ? density.tier : previous,
	};
}

/** R9: the tier for a measured CONTAINER width, no history, no lock. */
export function densityTier(containerWidth: number): NavDensityTier {
	return resolveNavDensity({ width: Math.max(0, containerWidth) }).tier;
}

/** The columns a tier shows: a prefix of {@link COLUMN_PRIORITY}. */
export function columnsForTier(tier: NavDensityTier): NavColumn[] {
	return resolveNavDensity({ width: -1, mode: tier }).fields as NavColumn[];
}

/** How many details a stacked row shows beside its title on this tier. */
export function navDetailLimit(tier: NavDensityTier): number {
	return resolveNavDensity({ width: -1, mode: tier }).detailLimit;
}

/** A10: indentation grows per level up to this depth, then stops. */
export const NAV_INDENT_MAX_LEVELS = 4;

const NAV_INDENT_BASE_REM = 0.5;
const NAV_INDENT_STEP_REM = 0.75;

/**
 * A10's indent ceiling. Takes `depth` and NOTHING else: the ceiling is one
 * constant in this module, not per-tier configuration, so a seven-deep document
 * is inset identically at Rail and at Table and the disclosure arrows carry the
 * hierarchy past level 4.
 */
export function navIndentRem(depth: number): number {
	const level = Math.min(Math.max(depth, 0), NAV_INDENT_MAX_LEVELS);
	return NAV_INDENT_BASE_REM + level * NAV_INDENT_STEP_REM;
}

/**
 * How a clamped peek split was reached. The degenerate case is NAMED rather
 * than returned as a silently-laid-out number: below `documentMinWidth +
 * NAV_RAIL_MIN_WIDTH` of split width there is no honest answer, so the list
 * takes the rail minimum and the document takes whatever remains — never zero,
 * never negative.
 */
export type PeekWidthOutcome = "desired" | "clamped" | "degenerate";

export type PeekSplitWidths = {
	listWidth: number;
	documentWidth: number;
	outcome: PeekWidthOutcome;
};

/**
 * R13's floor, applied at RENDER time to the user's persisted DESIRED width.
 *
 * The desired width is never overwritten by this function — that is the whole
 * mechanism behind EC-30: shrinking clamps the render, widening lets the same
 * stored desire through again untouched.
 *
 * A11 makes the degenerate branch unreachable by dragging the window, but the
 * split container can still be narrower than `WINDOW_MIN_WIDTH` mid-transition,
 * so it stays reachable in code and is reported rather than hidden.
 */
export function clampPeekListWidth({
	availableWidth,
	desiredWidth,
	documentMinWidth = PEEK_DOCUMENT_MIN_WIDTH,
}: {
	availableWidth: number;
	desiredWidth: number;
	documentMinWidth?: number;
}): PeekSplitWidths {
	const maxListWidth = availableWidth - documentMinWidth;
	if (maxListWidth < NAV_RAIL_MIN_WIDTH) {
		return {
			listWidth: NAV_RAIL_MIN_WIDTH,
			documentWidth: Math.max(0, availableWidth - NAV_RAIL_MIN_WIDTH),
			outcome: "degenerate",
		};
	}
	const listWidth = Math.min(
		Math.max(desiredWidth, NAV_RAIL_MIN_WIDTH),
		maxListWidth,
	);
	return {
		listWidth,
		documentWidth: availableWidth - listWidth,
		outcome: listWidth === desiredWidth ? "desired" : "clamped",
	};
}
