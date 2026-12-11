import { describe, expect, it } from "vitest";
import {
	NAV_RAIL_MIN_WIDTH,
	PEEK_DOCUMENT_MIN_WIDTH,
	WINDOW_MIN_WIDTH,
} from "../lib/navLayout";
import {
	COLUMN_PRIORITY,
	clampPeekListWidth,
	columnsForTier,
	densityTier,
	NAV_INDENT_MAX_LEVELS,
	NAV_TABLE_MIN_WIDTH,
	navDetailLimit,
	navIndentRem,
	navLockedMinWidth,
	resolveNavDensity,
	resolvePeekNavDensity,
} from "./navDensity";

describe("resolveNavDensity (R9 on table-core's shared list-density rule)", () => {
	it("walks Rail -> List -> Card -> Table; Table starts at NAV_TABLE_MIN_WIDTH", () => {
		expect(NAV_TABLE_MIN_WIDTH).toBe(440);
		expect(densityTier(180)).toBe("rail");
		expect(densityTier(259)).toBe("rail");
		expect(densityTier(260)).toBe("list");
		expect(densityTier(319)).toBe("list");
		expect(densityTier(320)).toBe("card");
		expect(densityTier(439)).toBe("card");
		expect(densityTier(440)).toBe("table");
		expect(densityTier(1600)).toBe("table");
	});

	it("never reads a window width, so an identical container gives an identical tier", () => {
		expect(densityTier(300)).toBe(densityTier(300));
	});

	it("degrades to Rail on zero; an unmeasured width keeps the previous tier", () => {
		expect(densityTier(0)).toBe("rail");
		expect(resolveNavDensity({ width: -1 }).tier).toBe("list");
		expect(resolveNavDensity({ width: -1, previous: "card" }).tier).toBe(
			"card",
		);
	});

	it("holds the previous tier inside the hysteresis band", () => {
		// Leaving Table needs the width 16px under its edge.
		expect(resolveNavDensity({ width: 430, previous: "table" }).tier).toBe(
			"table",
		);
		expect(resolveNavDensity({ width: 423, previous: "table" }).tier).toBe(
			"card",
		);
		// Entering Table from Card needs 16px past the edge.
		expect(resolveNavDensity({ width: 450, previous: "card" }).tier).toBe(
			"card",
		);
		expect(resolveNavDensity({ width: 456, previous: "card" }).tier).toBe(
			"table",
		);
	});

	it("a per-view lock wins at any width; table layout is one line under headers", () => {
		const locked = resolveNavDensity({ width: 200, mode: "table" });
		expect(locked).toMatchObject({
			tier: "table",
			layout: "row",
			locked: true,
		});
		expect(resolveNavDensity({ width: 900, mode: "rail" }).tier).toBe("rail");
		expect(resolveNavDensity({ width: 900, mode: "auto" }).locked).toBe(false);
	});

	it("details next to the title = the tier's fields minus the title", () => {
		expect(navDetailLimit("rail")).toBe(0);
		expect(navDetailLimit("list")).toBe(1);
		expect(navDetailLimit("card")).toBe(3);
		expect(navDetailLimit("table")).toBe(3);
	});
});

describe("columnsForTier (R9, EC-21)", () => {
	it("gives each tier a PREFIX of the one column-priority order", () => {
		expect(columnsForTier("rail")).toEqual(["name"]);
		expect(columnsForTier("list")).toEqual(["name", "modified"]);
		expect(columnsForTier("card")).toEqual([
			"name",
			"modified",
			"folder",
			"tags",
		]);
		expect(columnsForTier("table")).toEqual([
			"name",
			"modified",
			"folder",
			"tags",
		]);
	});

	it("never introduces a field a narrower tier did not already have", () => {
		const ladder = (["rail", "list", "card", "table"] as const).map(
			columnsForTier,
		);
		ladder.forEach((wider, index) => {
			const narrower = index === 0 ? [] : ladder[index - 1];
			expect(wider.slice(0, narrower.length)).toEqual(narrower);
		});
		expect(ladder[ladder.length - 1]).toEqual([...COLUMN_PRIORITY]);
	});
});

describe("navIndentRem (A10, EC-45/EC-96)", () => {
	it("grows per level up to the ceiling and then stops", () => {
		expect(navIndentRem(0)).toBeCloseTo(0.5);
		expect(navIndentRem(1)).toBeCloseTo(1.25);
		expect(navIndentRem(4)).toBeCloseTo(3.5);
		expect(navIndentRem(7)).toBeCloseTo(3.5);
		expect(navIndentRem(40)).toBe(navIndentRem(NAV_INDENT_MAX_LEVELS));
	});

	it("takes depth ONLY -- the ceiling is a constant, not per-tier config", () => {
		expect(navIndentRem.length).toBe(1);
		expect(NAV_INDENT_MAX_LEVELS).toBe(4);
	});
});

describe("clampPeekListWidth (R13, EC-28..EC-31, EC-69)", () => {
	it("passes the desired width through when the document still fits", () => {
		expect(
			clampPeekListWidth({ availableWidth: 1400, desiredWidth: 500 }),
		).toEqual({ listWidth: 500, documentWidth: 900, outcome: "desired" });
	});

	it("cannot push the document under its readable minimum (EC-28)", () => {
		const split = clampPeekListWidth({
			availableWidth: 1000,
			desiredWidth: 900,
		});
		expect(split.listWidth).toBe(400);
		expect(split.documentWidth).toBe(PEEK_DOCUMENT_MIN_WIDTH);
		expect(split.outcome).toBe("clamped");
	});

	it("re-clamps on shrink and restores the SAME desired width on widen (EC-29/EC-30)", () => {
		const desiredWidth = 500;
		expect(
			clampPeekListWidth({ availableWidth: 1000, desiredWidth }).listWidth,
		).toBe(400);
		// Nothing was written back, so widening hands the user their own choice.
		expect(
			clampPeekListWidth({ availableWidth: 1400, desiredWidth }).listWidth,
		).toBe(desiredWidth);
	});

	it("never lets the list fall below the rail minimum", () => {
		expect(
			clampPeekListWidth({ availableWidth: 1400, desiredWidth: 40 }).listWidth,
		).toBe(NAV_RAIL_MIN_WIDTH);
	});

	it("NAMES the degenerate outcome below the window floor, never zero or negative (EC-69)", () => {
		const split = clampPeekListWidth({
			availableWidth: WINDOW_MIN_WIDTH - 100,
			desiredWidth: 400,
		});
		expect(split.outcome).toBe("degenerate");
		expect(split.listWidth).toBe(NAV_RAIL_MIN_WIDTH);
		expect(split.documentWidth).toBe(
			WINDOW_MIN_WIDTH - 100 - NAV_RAIL_MIN_WIDTH,
		);
		expect(split.documentWidth).toBeGreaterThan(0);
	});

	it("still returns a non-negative document width at an absurd zero split", () => {
		const split = clampPeekListWidth({ availableWidth: 0, desiredWidth: 400 });
		expect(split.outcome).toBe("degenerate");
		expect(split.listWidth).toBe(NAV_RAIL_MIN_WIDTH);
		expect(split.documentWidth).toBe(0);
	});

	it("is exactly at the boundary at the window floor itself (A11)", () => {
		const split = clampPeekListWidth({
			availableWidth: WINDOW_MIN_WIDTH,
			desiredWidth: 400,
		});
		expect(split.outcome).toBe("clamped");
		expect(split.listWidth).toBe(NAV_RAIL_MIN_WIDTH);
		expect(split.documentWidth).toBe(PEEK_DOCUMENT_MIN_WIDTH);
	});
});

describe("navLockedMinWidth (locked tiers never squeeze below their rung)", () => {
	it("each locked tier keeps its own threshold; Table uses MDLY's 440", () => {
		expect(navLockedMinWidth("card")).toBe(320);
		expect(navLockedMinWidth("list")).toBe(260);
		expect(navLockedMinWidth("table")).toBe(NAV_TABLE_MIN_WIDTH);
		expect(navLockedMinWidth("rail")).toBe(0);
	});
	it("matches the shared rule's minWidth on a locked result", () => {
		expect(resolveNavDensity({ width: 100, mode: "card" }).minWidth).toBe(320);
		expect(resolveNavDensity({ width: 100 }).minWidth).toBe(0);
	});
});

describe("resolvePeekNavDensity (unmeasured width)", () => {
	it("unmeasured (0) keeps the previous tier and does not change it", () => {
		const out = resolvePeekNavDensity({ measuredWidth: 0, previous: "table" });
		expect(out.density.tier).toBe("table");
		expect(out.previous).toBe("table");
	});
	it("unmeasured with no previous = list, and previous stays unset", () => {
		const out = resolvePeekNavDensity({
			measuredWidth: 0,
			previous: undefined,
		});
		expect(out.density.tier).toBe("list");
		expect(out.previous).toBeUndefined();
	});
	it("a measured width records the auto tier", () => {
		const out = resolvePeekNavDensity({
			measuredWidth: 420,
			previous: undefined,
		});
		expect(out.density.tier).toBe("card");
		expect(out.previous).toBe("card");
	});
	it("a locked tier never overwrites the auto history", () => {
		const out = resolvePeekNavDensity({
			measuredWidth: 100,
			previous: "list",
			mode: "table",
		});
		expect(out.density.tier).toBe("table");
		expect(out.previous).toBe("list");
	});
});
