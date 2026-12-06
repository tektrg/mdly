import { describe, expect, it } from "vitest";
import { cardDetails } from "./cardDetails";
import type { ColumnOrderKey } from "./columnOrder";
import type { PropertyFieldId } from "./properties/propertyFields";

const now = new Date(2026, 11, 4, 12, 0);
const at = (y: number, m: number, d: number) =>
	new Date(y, m, d, 9, 0).getTime() / 1000;

const STATUS = "prop:status" as PropertyFieldId;
const SUMMARY = "prop:summary" as PropertyFieldId;
const TAGS = "prop:tags" as PropertyFieldId;
const PRIORITY = "prop:priority" as PropertyFieldId;

function row(properties: Record<string, unknown> = {}, folderLabel = "notes") {
	return {
		modifiedAt: at(2026, 7, 27),
		createdAt: at(2025, 0, 2),
		folderLabel,
		properties: properties as never,
	};
}

const cols = (...keys: string[]) => keys as ColumnOrderKey[];
const columnsOf = (d: ReturnType<typeof cardDetails>) => ({
	inline: d.inline.map((x) => x.column),
	below: d.below.map((x) => x.column),
});

describe("cardDetails", () => {
	it("follows the view's column order, Name skipped", () => {
		const d = cardDetails(
			row({ [STATUS]: "Draft" }),
			cols("name", STATUS, "modified", "folder"),
			"card",
			undefined,
			now,
		);
		expect(columnsOf(d)).toEqual({
			inline: [STATUS, "modified"],
			below: ["folder"],
		});
		expect(d.inline[0].label).toBe("Draft");
	});

	it("caps the count by tier", () => {
		const order = cols("modified", "created", "folder", STATUS);
		const r = row({ [STATUS]: "Draft" });
		// Shared rule: tier fields (name, modified, folder, tags) minus the title.
		expect(
			cardDetails(r, order, "list", undefined, now).inline.map((x) => x.column),
		).toEqual(["modified"]);
		const card = cardDetails(r, order, "card", undefined, now);
		expect(card.inline.length + card.below.length).toBe(3);
		const table = cardDetails(r, order, "table", undefined, now);
		expect(table.inline.length + table.below.length).toBe(3);
	});

	it("skips empty values without leaving a gap", () => {
		const d = cardDetails(
			row({ [STATUS]: "", [TAGS]: [] }, ""),
			cols("folder", STATUS, TAGS, "modified", PRIORITY),
			"list",
			undefined,
			now,
		);
		expect(columnsOf(d)).toEqual({ inline: ["modified"], below: [] });
	});

	it("puts long text and multi-values below, short values inline (max 2)", () => {
		const d = cardDetails(
			row({
				[SUMMARY]: "A fairly long one-line summary of the document",
				[TAGS]: ["a", "b"],
				[PRIORITY]: 3,
			}),
			cols(SUMMARY, PRIORITY, "modified", TAGS),
			"table",
			undefined,
			now,
		);
		expect(columnsOf(d)).toEqual({
			inline: [PRIORITY, "modified"],
			below: [SUMMARY],
		});
		const withTags = cardDetails(
			row({ [TAGS]: ["a", "b"] }),
			cols(TAGS),
			"card",
			undefined,
			now,
		);
		expect(withTags.below[0].chips).toEqual(["a", "b"]);
		expect(d.inline[0].label).toBe("3");
	});

	it("formats dates compactly with a full tooltip", () => {
		const d = cardDetails(row(), cols("created"), "card", undefined, now);
		expect(d.inline[0].label).toContain("2025");
		expect(d.inline[0].title).toMatch(/^Modified .*\nCreated /);
	});

	it("falls back to the sort date when the view has no data columns", () => {
		expect(
			cardDetails(row(), cols("name"), "card", undefined, now).inline.map(
				(x) => x.column,
			),
		).toEqual(["modified"]);
		expect(
			cardDetails(row(), cols(), "card", "created", now).inline.map(
				(x) => x.column,
			),
		).toEqual(["created"]);
	});
});
