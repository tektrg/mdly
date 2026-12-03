// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
	clampColumnWidth,
	columnDropSlot,
	gridTemplateFor,
	moveColumnOrder,
	normalizeColumnOrder,
	resolveColumnDrop,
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

	it("leaves the Tailwind literal alone while the layout is stock", () => {
		expect(
			gridTemplateFor(["name", "folder", "modified", "created"], {}),
		).toBeUndefined();
	});

	it("emits per-column tracks in live order once customized", () => {
		expect(
			gridTemplateFor(["name", "modified", "folder"], { modified: 200 }),
		).toEqual({
			gridTemplateColumns: "minmax(0,1fr) 200px minmax(0,11rem)",
		});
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

	it("moves a built-in forward/backward and treats its own edges as no-ops", () => {
		const folder = { group: "builtin", index: 1 } as const;
		expect(resolveColumnDrop(folder, 3, 4, 2)).toEqual({ slot: 3, to: 2 });
		expect(resolveColumnDrop(folder, 1, 4, 2)).toEqual({ slot: 1, to: null });
		expect(resolveColumnDrop(folder, 2, 4, 2)).toEqual({ slot: 2, to: null });
		const created = { group: "builtin", index: 3 } as const;
		expect(resolveColumnDrop(created, 0, 4, 2)).toEqual({ slot: 1, to: 1 });
	});

	it("clamps each group so built-ins and properties never interleave", () => {
		const folder = { group: "builtin", index: 1 } as const;
		expect(resolveColumnDrop(folder, 6, 4, 2)).toEqual({ slot: 4, to: 3 });
		const due = { group: "property", index: 1 } as const;
		expect(resolveColumnDrop(due, 0, 4, 2)).toEqual({ slot: 4, to: 0 });
		expect(resolveColumnDrop(due, 6, 4, 2)).toEqual({ slot: 6, to: null });
		const status = { group: "property", index: 0 } as const;
		expect(resolveColumnDrop(status, 6, 4, 2)).toEqual({ slot: 6, to: 1 });
	});
});
