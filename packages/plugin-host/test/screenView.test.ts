import { describe, expect, it } from "vitest";
import { resolveScreenView } from "../src";

const columns = [
	{ key: "title" },
	{ key: "status" },
	{ key: "post_at" },
] as const;

describe("resolveScreenView", () => {
	it("defaults to a plain table for missing or non-object input", () => {
		for (const raw of [undefined, null, "board", 7, [], true]) {
			expect(resolveScreenView(raw, columns)).toEqual({ type: "table" });
		}
	});

	it("keeps a valid board and its column keys", () => {
		expect(
			resolveScreenView(
				{
					type: "board",
					boardBy: "status",
					cardTitle: "title",
					cardFields: ["post_at"],
					sort: { key: "post_at", dir: "desc" },
				},
				columns,
			),
		).toEqual({
			type: "board",
			boardBy: "status",
			cardTitle: "title",
			cardFields: ["post_at"],
			sort: { key: "post_at", dir: "desc" },
		});
	});

	it("drops bad keys instead of throwing", () => {
		const view = resolveScreenView(
			{
				type: "board",
				groupBy: "nope",
				boardBy: "status",
				cardTitle: 5,
				cardFields: ["title", "nope", 3, "title"],
				sort: { key: "nope", dir: "asc" },
				colour: "red",
			},
			columns,
		);
		expect(view).toEqual({
			type: "board",
			boardBy: "status",
			cardFields: ["title"],
		});
	});

	it("unknown type falls back to table; a board without a valid lane column too", () => {
		expect(resolveScreenView({ type: "carousel" }, columns).type).toBe("table");
		expect(resolveScreenView({ type: "board" }, columns).type).toBe("table");
		expect(
			resolveScreenView({ type: "board", boardBy: "nope" }, columns).type,
		).toBe("table");
	});

	it("a bad sort direction drops the sort; boardBy is ignored outside a board", () => {
		expect(
			resolveScreenView({ sort: { key: "title", dir: "up" } }, columns),
		).toEqual({ type: "table" });
		expect(
			resolveScreenView({ type: "list", boardBy: "status" }, columns),
		).toEqual({ type: "list" });
	});

	it("caps card fields and survives prototype-ish keys (inert sentinels)", () => {
		const many = Array.from({ length: 40 }, (_, i) => `c${i}`);
		const cols = many.map((key) => ({ key }));
		expect(
			resolveScreenView({ cardFields: many }, cols).cardFields?.length,
		).toBe(12);
		expect(
			resolveScreenView(
				{ type: "table", groupBy: "$(echo INJECTED)", __proto__: { x: 1 } },
				columns,
			),
		).toEqual({ type: "table" });
	});
});
