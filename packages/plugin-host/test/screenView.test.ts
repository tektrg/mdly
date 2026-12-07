import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseManifest, resolveScreenView } from "../src";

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

describe("first-party manifests", () => {
	const home = os.homedir();
	const cases: Array<[string, string, Record<string, unknown>]> = [
		[
			path.join(
				home,
				"01_Project/file-views/plugins/content-review/plugin.json",
			),
			"review",
			{
				type: "board",
				boardBy: "status",
				cardTitle: "title",
				cardFields: ["channels", "post_at"],
			},
		],
		[
			path.join(home, "01_Project/IndieLibKit/plugins/skills/plugin.json"),
			"skills",
			{ type: "table", groupBy: "home" },
		],
	];
	for (const [file, screenId, expected] of cases) {
		it.skipIf(!fs.existsSync(file))(
			`${screenId}: view survives cleaning unchanged`,
			() => {
				const parsed = parseManifest(fs.readFileSync(file));
				expect(parsed.ok).toBe(true);
				if (!parsed.ok) return;
				const screen = parsed.manifest.contributes?.sidebar?.find(
					(s) => s.id === screenId,
				);
				expect(screen).toBeDefined();
				expect(
					resolveScreenView(screen?.view, screen?.list.columns ?? []),
				).toEqual(expected);
			},
		);
	}
});
