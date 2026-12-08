import { describe, expect, it } from "vitest";
import { type CachedRow, planCatchUp, type ServerRow } from "../src/catchUp.js";

const server = (p: Partial<ServerRow> & { path: string }): ServerRow => ({
	contentHash: "h1",
	updatedAt: 100,
	deleted: false,
	content: null,
	size: 5,
	updatedByName: null,
	...p,
});
const cached = (p: Partial<CachedRow> & { path: string }): CachedRow => ({
	contentHash: "h1",
	updatedAt: 50,
	content: "body",
	size: 4,
	updatedByName: null,
	...p,
});

describe("planCatchUp", () => {
	it("keeps a cached body when the hash didn't move, drops it when it did", () => {
		const cache = new Map([
			["same.md", cached({ path: "same.md" })],
			["moved.md", cached({ path: "moved.md" })],
		]);
		const plan = planCatchUp(
			cache,
			[
				server({ path: "same.md" }),
				server({ path: "moved.md", contentHash: "h2" }),
			],
			0,
		);
		const byPath = new Map(plan.upserts.map((r) => [r.path, r]));
		expect(byPath.get("same.md")?.content).toBe("body");
		expect(byPath.get("moved.md")?.content).toBeNull();
	});

	it("tombstones delete cached rows; a later re-create in the same delta wins", () => {
		const cache = new Map([["gone.md", cached({ path: "gone.md" })]]);
		const plan = planCatchUp(
			cache,
			[
				server({ path: "gone.md", deleted: true }),
				server({ path: "never.md", deleted: true }),
				server({ path: "back.md", deleted: true }),
				server({ path: "back.md", content: "new", size: null, updatedAt: 120 }),
			],
			0,
		);
		expect(plan.deletes).toEqual(["gone.md"]);
		expect(plan.upserts.map((r) => r.path)).toEqual(["back.md"]);
		expect(plan.upserts[0]?.size).toBe(3);
	});

	it("since advances with overlap and never goes backwards", () => {
		expect(
			planCatchUp(new Map(), [server({ path: "a.md", updatedAt: 200 })], 10)
				.nextSince,
		).toBe(199);
		expect(
			planCatchUp(new Map(), [server({ path: "a.md", updatedAt: 5 })], 10)
				.nextSince,
		).toBe(10);
		expect(planCatchUp(new Map(), [], 42).nextSince).toBe(42);
	});
});
