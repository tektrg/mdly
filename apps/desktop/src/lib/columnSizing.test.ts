// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from "vitest";
import { loadStoredWidths, parseStoredWidths } from "./columnSizing";

describe("stored column widths", () => {
	beforeEach(() => localStorage.clear());

	it("reads the legacy record and drops the flex column and junk", () => {
		expect(
			parseStoredWidths(
				{
					name: 300,
					folder: 200.4,
					created: "x",
					modified: -5,
					"prop:due": 120,
				},
				"name",
			),
		).toEqual([
			{ fieldId: "folder", widthPx: 200 },
			{ fieldId: "prop:due", widthPx: 120 },
		]);
	});

	it("reads the ColumnLayout[] shape", () => {
		expect(
			parseStoredWidths(
				[
					{ fieldId: "folder", widthPx: 210 },
					{ fieldId: "name", widthPx: 9 },
					null,
				],
				"name",
			),
		).toEqual([{ fieldId: "folder", widthPx: 210 }]);
	});

	it("migrates the legacy key once, then reads the new key", () => {
		localStorage.setItem("old", JSON.stringify({ name: 400, folder: 220 }));
		expect(loadStoredWidths("new", "old", "name")).toEqual([
			{ fieldId: "folder", widthPx: 220 },
		]);
		expect(localStorage.getItem("old")).toBeNull();
		expect(JSON.parse(localStorage.getItem("new") ?? "null")).toEqual([
			{ fieldId: "folder", widthPx: 220 },
		]);
		localStorage.setItem("old", JSON.stringify({ folder: 999 }));
		expect(loadStoredWidths("new", "old", "name")).toEqual([
			{ fieldId: "folder", widthPx: 220 },
		]);
	});

	it("survives corrupt storage", () => {
		localStorage.setItem("old", "{not json");
		expect(loadStoredWidths("new", "old", "name")).toEqual([]);
	});
});

describe("Notion database widths", () => {
	beforeEach(() => localStorage.clear());

	it("migrates the per-database record, dropping the Row (flex) width", async () => {
		const { loadSavedColumnWidths } = await import(
			"../components/NotionDatabaseViewer"
		);
		localStorage.setItem(
			"mdly-desktop-db-column-widths:src1",
			JSON.stringify({ __row: 300, Status: 210 }),
		);
		expect(loadSavedColumnWidths("src1")).toEqual([
			{ fieldId: "Status", widthPx: 210 },
		]);
		expect(
			localStorage.getItem("mdly-desktop-db-column-widths:src1"),
		).toBeNull();
		expect(loadSavedColumnWidths("other")).toEqual([]);
	});
});
