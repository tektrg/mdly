import { describe, expect, it } from "vitest";
import { layoutThreads } from "../layoutThreads.js";

const h = (entries: Record<string, number>) => new Map(Object.entries(entries));

describe("layoutThreads", () => {
	it("returns nothing for empty input", () => {
		expect(layoutThreads([], new Map(), null, 8).size).toBe(0);
	});

	it("places non-overlapping threads exactly at their anchors", () => {
		const out = layoutThreads(
			[
				{ id: "a", anchorTop: 0 },
				{ id: "b", anchorTop: 200 },
			],
			h({ a: 50, b: 50 }),
			null,
			8,
		);
		expect(out.get("a")).toBe(0);
		expect(out.get("b")).toBe(200);
	});

	it("pushes later threads down with the gap, sorted by anchor top", () => {
		const out = layoutThreads(
			[
				{ id: "b", anchorTop: 10 },
				{ id: "a", anchorTop: 0 },
				{ id: "c", anchorTop: 20 },
			],
			h({ a: 100, b: 100, c: 100 }),
			null,
			8,
		);
		expect(out.get("a")).toBe(0);
		expect(out.get("b")).toBe(108);
		expect(out.get("c")).toBe(216);
	});

	it("pins the active thread at its anchor and shifts the others around it", () => {
		const out = layoutThreads(
			[
				{ id: "a", anchorTop: 0 },
				{ id: "b", anchorTop: 10 },
				{ id: "c", anchorTop: 20 },
			],
			h({ a: 100, b: 100, c: 100 }),
			"b",
			8,
		);
		expect(out.get("b")).toBe(10);
		expect(out.get("a")).toBe(10 - 8 - 100);
		expect(out.get("c")).toBe(118);
	});

	it("sends threads with a missing anchor to the bottom, in input order", () => {
		const out = layoutThreads(
			[
				{ id: "x", anchorTop: null },
				{ id: "a", anchorTop: 0 },
				{ id: "y", anchorTop: null },
			],
			h({ a: 40, x: 30, y: 30 }),
			"x",
			8,
		);
		expect(out.get("a")).toBe(0);
		expect(out.get("x")).toBe(48);
		expect(out.get("y")).toBe(86);
	});

	it("never overlaps on a huge list and stays fast", () => {
		const n = 5000;
		const anchors = Array.from({ length: n }, (_, i) => ({
			id: `t${i}`,
			anchorTop: (i * 7919) % 20000,
		}));
		const heights = new Map(anchors.map((a) => [a.id, 60]));
		const start = performance.now();
		const out = layoutThreads(anchors, heights, "t2500", 8);
		expect(performance.now() - start).toBeLessThan(200);
		const tops = [...out.values()].sort((x, y) => x - y);
		for (let i = 1; i < tops.length; i++) {
			expect(tops[i] - tops[i - 1]).toBeGreaterThanOrEqual(68);
		}
		expect(out.get("t2500")).toBe((2500 * 7919) % 20000);
	});
});
