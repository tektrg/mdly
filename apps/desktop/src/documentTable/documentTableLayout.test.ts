// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from "vitest";
import { resolveColumnDrop } from "./columnOrder";
import {
	clampColumnWidth,
	columnDropSlot,
	columnWidthsFor,
	gridTemplateFor,
	moveColumnOrder,
	normalizeColumnOrder,
	secondaryColumnFor,
} from "./documentTableLayout";

describe("documentTableLayout", () => {
	beforeEach(() => {
		localStorage.clear();
	});

	it("never moves Name out of first place", () => {
		expect(moveColumnOrder(["name", "folder", "modified"], 1, 2)).toEqual([
			"name",
			"modified",
			"folder",
		]);
		expect(moveColumnOrder(["name", "folder", "modified"], 2, 1)).toEqual([
			"name",
			"modified",
			"folder",
		]);
		// Index 0 is pinned: moves from or to it are no-ops.
		expect(moveColumnOrder(["name", "folder", "modified"], 0, 2)).toEqual([
			"name",
			"folder",
			"modified",
		]);
		expect(moveColumnOrder(["name", "folder", "modified"], 1, 0)).toEqual([
			"name",
			"folder",
			"modified",
		]);
	});

	it("repairs stale saves back to a Name-first permutation", () => {
		expect(normalizeColumnOrder(["modified", "name"])).toEqual([
			"name",
			"modified",
			"folder",
			"created",
		]);
		expect(normalizeColumnOrder(["bogus"])).toEqual([
			"name",
			"folder",
			"modified",
			"created",
		]);
		expect(normalizeColumnOrder(null)).toEqual([
			"name",
			"folder",
			"modified",
			"created",
		]);
	});

	it("clamps resize drags to the usable band", () => {
		expect(clampColumnWidth(200)).toBe(200);
		expect(clampColumnWidth(10)).toBe(80);
		expect(clampColumnWidth(9999)).toBe(640);
		expect(clampColumnWidth(Number.NaN)).toBe(80);
	});

	it("unmeasured: Name fills with a 12rem floor, others at defaults", () => {
		expect(
			gridTemplateFor(["name", "folder", "modified", "created"], []),
		).toEqual({
			gridTemplateColumns: "minmax(192px,1fr) 176px 160px 160px",
		});
	});

	it("measured: Name takes the leftover after gaps; saved widths in live order", () => {
		// 1000 content - 2 gaps (16) = 984; 984 - 200 - 176 = 608 for Name.
		expect(
			gridTemplateFor(
				["name", "modified", "folder"],
				[{ fieldId: "modified", widthPx: 200 }],
				1000,
			),
		).toEqual({ gridTemplateColumns: "608px 200px 176px" });
	});

	it("measured narrow: others shrink toward 80 before Name drops below 192", () => {
		const { widths } = columnWidthsFor(["name", "folder", "modified"], [], 400);
		expect(widths[0]).toBe(192);
		expect(widths[1] + widths[2]).toBe(400 - 8 * 2 - 192);
	});

	it("picks the secondary line as the first data column in order", () => {
		expect(secondaryColumnFor(["name", "folder", "modified"])).toBe("folder");
		expect(secondaryColumnFor(["name", "modified", "folder"])).toBe("modified");
	});
});

describe("header column drop resolution", () => {
	const centers = [50, 150, 250, 350, 450, 550];

	it("maps any pointer x to an insertion slot, gaps included", () => {
		expect(columnDropSlot(centers, -20)).toBe(0);
		expect(columnDropSlot(centers, 100)).toBe(1);
		expect(columnDropSlot(centers, 151)).toBe(2);
		expect(columnDropSlot(centers, 9999)).toBe(6);
		expect(columnDropSlot([], 10)).toBe(0);
	});

	it("moves any column anywhere after Name; own edges are no-ops", () => {
		// Cells: Name, Folder, Modified, Created, Status, Due (6).
		expect(resolveColumnDrop(1, 3, 6)).toEqual({ slot: 3, to: 2 });
		expect(resolveColumnDrop(1, 1, 6)).toEqual({ slot: 1, to: null });
		expect(resolveColumnDrop(1, 2, 6)).toEqual({ slot: 2, to: null });
		expect(resolveColumnDrop(3, 0, 6)).toEqual({ slot: 1, to: 1 });
		// Across groups: a built-in after the properties, a property before Folder.
		expect(resolveColumnDrop(1, 6, 6)).toEqual({ slot: 6, to: 5 });
		expect(resolveColumnDrop(5, 0, 6)).toEqual({ slot: 1, to: 1 });
		expect(resolveColumnDrop(5, 6, 6)).toEqual({ slot: 6, to: null });
		expect(resolveColumnDrop(4, 2, 6)).toEqual({ slot: 2, to: 2 });
	});

	it("interleaves property tracks in the unified order", () => {
		expect(
			gridTemplateFor(
				["name", "prop:due", "folder", "prop:tag"],
				[{ fieldId: "prop:due", widthPx: 120 }],
			),
		).toEqual({
			gridTemplateColumns: "minmax(192px,1fr) 120px 176px 144px",
		});
	});
});
