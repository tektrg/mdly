import { BUILTIN_FIELD_IDS } from "./properties/builtinFields";
import { describe, expect, it } from "vitest";
import {
	columnOrderEdit,
	moveInColumnOrder,
	resolveColumnOrder,
} from "./columnOrder";
import {
	sanitizeDocumentViews,
	sanitizeSavedView,
	savedViewToRecord,
} from "./properties/documentViews";

const WORD_COUNT = BUILTIN_FIELD_IDS.wordCount;
const OLD_GLOBAL = ["name", "modified", "folder", "created"] as const;

describe("unified column order", () => {
	it("migrates an old view to the exact order it showed", () => {
		expect(
			resolveColumnOrder(undefined, [...OLD_GLOBAL], ["prop:a", "prop:b"]),
		).toEqual(["modified", "folder", "created", "prop:a", "prop:b"]);
	});

	it("keeps stored slots; property slots follow propertyColumns order", () => {
		const stored = ["prop:a", "folder", "prop:b", "modified", "created"];
		expect(resolveColumnOrder(stored, [...OLD_GLOBAL], ["prop:a", "prop:b"]))
			.toEqual(stored);
		// An outside tool (CLI/agent) reordered propertyColumns: honoured.
		expect(
			resolveColumnOrder(stored, [...OLD_GLOBAL], ["prop:b", "prop:a"]),
		).toEqual(["prop:b", "folder", "prop:a", "modified", "created"]);
	});

	it("drops hidden properties, appends new ones and missing built-ins", () => {
		expect(
			resolveColumnOrder(
				["prop:gone", "created", "prop:a"],
				[...OLD_GLOBAL],
				["prop:a", "prop:new"],
			),
		).toEqual(["created", "prop:a", "modified", "folder", "prop:new"]);
	});

	it("moves across built-ins and properties and writes both fields", () => {
		const order = resolveColumnOrder(
			undefined,
			["name", "folder", "modified", "created"],
			[WORD_COUNT],
		);
		const next = moveInColumnOrder(order, 3, 0);
		expect(columnOrderEdit(next)).toEqual({
			columnOrder: [WORD_COUNT, "folder", "modified", "created"],
			propertyColumns: [WORD_COUNT],
		});
		expect(moveInColumnOrder(order, 0, 9)).toBe(order);
	});
});

describe("column order persistence", () => {
	const record = {
		id: "v1",
		name: "Ordered",
		sort: { column: "modified", direction: "desc" },
		filters: [],
		groupBy: null,
		propertyColumns: [WORD_COUNT],
		viewType: "table",
		columnOrder: [WORD_COUNT, "folder", "bogus", 7, "modified"],
		futureKey: { kept: true },
	};

	it("round-trips a saved view's columnOrder through views.json", () => {
		const view = sanitizeSavedView(record);
		expect(view?.columnOrder).toEqual([
			WORD_COUNT,
			"folder",
			"modified",
		]);
		if (!view) throw new Error("unusable");
		const written = { ...record, ...savedViewToRecord(view) };
		expect(written.futureKey).toEqual({ kept: true });
		expect(sanitizeSavedView(written)?.columnOrder).toEqual(view.columnOrder);
	});

	it("leaves old records without columnOrder untouched", () => {
		const { columnOrder: _drop, ...old } = record;
		const view = sanitizeSavedView(old);
		expect(view && "columnOrder" in view).toBe(false);
	});

	it("keeps the unsaved view's columnOrder in workspace state", () => {
		expect(
			sanitizeDocumentViews({
				"/ws": { propertyColumns: [], columnOrder: ["created", "folder"] },
			}),
		).toEqual({
			"/ws": {
				propertyColumns: [],
				columnOrder: ["created", "folder"],
				saved: [],
			},
		});
	});
});
