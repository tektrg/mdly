import { describe, expect, it } from "vitest";
import {
	cellText,
	formatBytes,
	type ScreenColumn,
	type ScreenRowData,
	ScreenTable,
} from "./pluginScreenEngine";

const columns: ScreenColumn[] = [
	{ key: "name", title: "Name" },
	{ key: "home", title: "Home" },
	{ key: "uses", title: "Uses", type: "number" },
	{ key: "size", title: "Size", type: "bytes" },
	{ key: "seen", title: "Seen", type: "date" },
	{ key: "tags", title: "Tags", type: "links" },
];

const rows: ScreenRowData[] = [
	{
		id: "a",
		name: "Zebra skill",
		home: "Global",
		uses: 3,
		size: 1500,
		seen: 1_700_000_000,
	},
	{ id: "b", name: "apple skill", home: "Project", uses: 12, size: 90 },
	{
		id: "c",
		name: "Éclair 10",
		home: "Global",
		uses: 0,
		tags: [{ label: "sweet", id: "x" }],
	},
	{ id: "d", name: "Éclair 2", home: "Plugin" },
];

async function table(r = rows) {
	const t = new ScreenTable(r, columns);
	await t.index();
	return t;
}
const ids = (t: ScreenTable, order: Uint32Array) =>
	Array.from(order, (i) => t.rows[i]?.id);

describe("cellText", () => {
	it("formats each column type and tolerates wrong shapes", () => {
		expect(cellText("x")).toBe("x");
		expect(cellText(7, "number")).toBe("7");
		expect(cellText(1500, "bytes")).toBe("1.5 KB");
		expect(cellText({ label: "L", id: "1" }, "link")).toBe("L");
		expect(cellText([{ label: "A" }, { label: "B" }], "links")).toBe("A, B");
		expect(cellText("nope", "number")).toBe("");
		expect(cellText({ x: 1 }, "link")).toBe("");
		expect(cellText(null, "date")).toBe("");
		expect(cellText(1_700_000_000, "date")).not.toBe("");
		expect(formatBytes(999)).toBe("999 B");
		expect(formatBytes(12_345_678)).toBe("12.3 MB");
	});
});

describe("ScreenTable", () => {
	it("keeps source order with no sort and no filter", async () => {
		const t = await table();
		expect(ids(t, t.order("", null))).toEqual(["a", "b", "c", "d"]);
	});

	it("filters on folded text across text cells, all words must match", async () => {
		const t = await table();
		expect(ids(t, t.order("ECLAIR", null))).toEqual(["c", "d"]);
		expect(ids(t, t.order("skill global", null))).toEqual(["a"]);
		expect(ids(t, t.order("sweet", null))).toEqual(["c"]);
		expect(ids(t, t.order("nothing-matches", null))).toEqual([]);
	});

	it("sorts text naturally (10 after 2), case and accent blind", async () => {
		const t = await table();
		expect(ids(t, t.order("", { key: "name", dir: "asc" }))).toEqual([
			"b",
			"d",
			"c",
			"a",
		]);
		expect(ids(t, t.order("", { key: "name", dir: "desc" }))).toEqual([
			"a",
			"c",
			"d",
			"b",
		]);
	});

	it("sorts numbers, keeps empty cells last in both directions, ties keep source order", async () => {
		const t = await table();
		expect(ids(t, t.order("", { key: "uses", dir: "asc" }))).toEqual([
			"c",
			"a",
			"b",
			"d",
		]);
		expect(ids(t, t.order("", { key: "uses", dir: "desc" }))).toEqual([
			"b",
			"a",
			"c",
			"d",
		]);
		expect(ids(t, t.order("", { key: "home", dir: "asc" }))).toEqual([
			"a",
			"c",
			"d",
			"b",
		]);
	});

	it("applies filter on top of a sort", async () => {
		const t = await table();
		expect(ids(t, t.order("global", { key: "uses", dir: "desc" }))).toEqual([
			"a",
			"c",
		]);
	});

	it("ignores the filter until indexed, and an unknown sort column", () => {
		const t = new ScreenTable(rows, columns);
		expect(t.ready).toBe(false);
		expect(ids(t, t.order("zebra", null))).toEqual(["a", "b", "c", "d"]);
		expect(ids(t, t.order("", { key: "ghost", dir: "asc" }))).toEqual([
			"a",
			"b",
			"c",
			"d",
		]);
	});

	it("an aborted index leaves the table not ready", async () => {
		const many = Array.from({ length: 30_000 }, (_, i) => ({
			id: `r${i}`,
			name: `n${i}`,
		}));
		const t = new ScreenTable(many, columns);
		const signal = { aborted: false };
		const run = t.index(signal);
		signal.aborted = true;
		await run;
		expect(t.ready).toBe(false);
	});

	it("handles rows with hostile text as plain data", async () => {
		const t = await table([
			{ id: "h", name: "$(echo INJECTED) <script>", home: "x" },
		]);
		expect(ids(t, t.order("injected", null))).toEqual(["h"]);
	});
});

describe("50,000 rows stay inside the 100 ms budget", () => {
	const big: ScreenRowData[] = Array.from({ length: 50_000 }, (_, i) => ({
		id: `row-${i}`,
		name: `Skill number ${(i * 7919) % 50_000} of the collection`,
		home: i % 3 === 0 ? "Global" : `Project · app${i % 40}`,
		uses: (i * 31) % 997,
		size: i * 13,
		seen: 1_600_000_000 + i * 60,
	}));

	it("indexes in slices, then filters and sorts within budget", async () => {
		const t = new ScreenTable(big, columns);
		let longest = 0;
		let last = performance.now();
		const tick = setInterval(() => {
			const now = performance.now();
			longest = Math.max(longest, now - last);
			last = now;
		}, 4);
		await t.index();
		clearInterval(tick);
		expect(t.ready).toBe(true);
		// The event loop was never blocked for long while indexing (no single stall near the budget).
		expect(longest).toBeLessThan(100);

		const time = (f: () => unknown) => {
			const s = performance.now();
			f();
			return performance.now() - s;
		};
		const filter = time(() => t.order("number 4 collection global", null));
		const sortText = time(() => t.order("", { key: "name", dir: "asc" }));
		const sortNum = time(() => t.order("", { key: "uses", dir: "desc" }));
		const both = time(() => t.order("app3", { key: "name", dir: "asc" }));
		const again = time(() => t.order("app3", { key: "name", dir: "desc" }));
		console.log(
			`50k: filter ${filter.toFixed(1)} ms, sort text ${sortText.toFixed(1)} ms, sort number ${sortNum.toFixed(1)} ms, filter+sorted ${both.toFixed(1)} ms, flip ${again.toFixed(1)} ms`,
		);
		for (const ms of [filter, sortText, sortNum, both, again])
			expect(ms).toBeLessThan(100);
	}, 30_000);
});
