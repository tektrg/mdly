import { describe, expect, it } from "vitest";
import type { PropertyFieldId } from "./properties/propertyFields";
import { cardFields, toggleField } from "./viewFields";

const id = (value: string) => value as PropertyFieldId;

describe("cardFields", () => {
	it("follows the view's property columns when the board has no own list", () => {
		expect(
			cardFields({ cardProperties: null }, [id("status"), id("owner")]),
		).toEqual({ source: "view", fields: ["status", "owner"] });
	});

	it("uses the board's own list only when explicitly set (even empty)", () => {
		expect(cardFields({ cardProperties: [] }, [id("status")])).toEqual({
			source: "own",
			fields: [],
		});
	});

	// Replays 3f3a5ad: "Add property" on a board with its own list edited the
	// table's columns, so the property never showed on cards.
	it("Add property on a board with its own list edits that list", () => {
		const cards = cardFields({ cardProperties: [id("status")] }, [id("owner")]);
		expect(cards.source).toBe("own");
		expect(toggleField(cards.fields, id("due"))).toEqual(["status", "due"]);
		expect(toggleField(cards.fields, id("status"))).toEqual([]);
	});
});
