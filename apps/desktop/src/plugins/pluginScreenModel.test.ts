import { describe, expect, it } from "vitest";
import {
	type ScreenColumn,
	type ScreenRowData,
	ScreenTable,
} from "./pluginScreenEngine";
import {
	actionConfirmText,
	boardMove,
	buildBoardModel,
	buildListModel,
	type ChildLoad,
	childFilePath,
	childKey,
	displayItemKey,
	evaluateScreenForTest,
	headingColumn,
	lockedReason,
	placeScreenDetails,
	previewPlan,
	reconcileSelection,
	screenColumnWidths,
	screenFields,
	stepDisplayItem,
	stepRow,
	withExpandedChildren,
} from "./pluginScreenModel";

const columns: ScreenColumn[] = [
	{ key: "title", title: "Title" },
	{ key: "status", title: "Status", type: "badge" },
	{ key: "post_at", title: "Post at", type: "date" },
	{ key: "uses", title: "Uses", type: "number" },
];
const rows: ScreenRowData[] = [
	{ id: "a", title: "Zeta", status: "Draft", post_at: 30, uses: 2 },
	{ id: "b", title: "alpha", status: "Ready", post_at: 10, uses: 9 },
	{ id: "c", title: "Beta 10", status: " draft ", post_at: 20 },
	{ id: "d", title: "Beta 2", status: "", uses: 1 },
	{ id: "e", title: "Gamma", status: "Posted", post_at: 5, locked: "recent" },
];
const all = (n: number) => Uint32Array.from({ length: n }, (_, i) => i);
const ids = (idx: ArrayLike<number>) =>
	Array.from(idx, (i) => (rows[i] as ScreenRowData).id);

describe("engine parity", () => {
	it("ScreenTable sort order equals the engine's evaluate for every column", async () => {
		const t = new ScreenTable(rows, columns);
		await t.index();
		for (const key of ["title", "status", "post_at", "uses"]) {
			for (const dir of ["asc", "desc"] as const) {
				const mine = Array.from(
					t.order("", { key, dir }),
					(i) => t.rows[i]?.id,
				);
				expect(mine, `${key} ${dir}`).toEqual(
					evaluateScreenForTest(rows, columns, { key, dir }),
				);
			}
		}
	});
	it("maps plugin column types onto engine field types", () => {
		expect(screenFields(columns).map((f) => f.type)).toEqual([
			"text",
			"text",
			"number",
			"number",
		]);
	});
});

describe("buildListModel", () => {
	it("no groupBy: rows only", () => {
		const m = buildListModel(rows, columns, all(5), undefined);
		expect(m.items.every((i) => i.kind === "row")).toBe(true);
		expect(m.visibleRows).toHaveLength(5);
	});
	it("groups ascending, empty group last, case/space variants stay separate groups of the same label text", () => {
		const m = buildListModel(rows, columns, all(5), "status");
		const heads = m.items.filter((i) => i.kind === "group");
		expect(heads.map((h) => (h.kind === "group" ? h.label : ""))).toEqual([
			" draft ",
			"Draft",
			"Posted",
			"Ready",
			"No value",
		]);
	});
	it("a collapsed group hides its rows but keeps its count", () => {
		const m = buildListModel(
			rows,
			columns,
			all(5),
			"status",
			new Set(["g:Draft"]),
		);
		const head = m.items.find((i) => i.kind === "group" && i.id === "g:Draft");
		expect(head).toMatchObject({ count: 1, expanded: false });
		expect(m.visibleRows).toHaveLength(4);
	});
	it("empty rows and an unknown groupBy do not throw", () => {
		expect(
			buildListModel([], columns, new Uint32Array(0), "status").items,
		).toEqual([]);
		expect(buildListModel(rows, columns, all(5), "ghost").items).toHaveLength(
			5,
		);
	});
	it("numeric groups sort numerically", () => {
		const m = buildListModel(rows, columns, all(5), "uses");
		const labels = m.items.flatMap((i) =>
			i.kind === "group" ? [i.label] : [],
		);
		expect(labels).toEqual(["1", "2", "9", "No value"]);
	});
});

describe("buildBoardModel", () => {
	it("lanes in first-seen row order, case-insensitive, empty lane last", () => {
		const lanes = buildBoardModel(rows, columns, all(5), "status");
		expect(lanes.map((l) => l.label)).toEqual([
			"Draft",
			"Ready",
			"Posted",
			"No value",
		]);
		expect(ids(lanes[0]?.rowIndexes ?? [])).toEqual(["a", "c"]);
		expect(lanes[3]?.kind).toBe("empty");
	});
	it("a filter empties cards but keeps lanes", () => {
		const lanes = buildBoardModel(rows, columns, Uint32Array.of(1), "status");
		expect(lanes.map((l) => l.total)).toEqual([0, 1, 0, 0]);
	});
	it("no empty lane when every row has a value; unknown column = no lanes", () => {
		const full = rows.filter((r) => r.status);
		expect(
			buildBoardModel(full, columns, all(full.length), "status").some(
				(l) => l.kind === "empty",
			),
		).toBe(false);
		expect(buildBoardModel(rows, columns, all(5), "ghost")).toEqual([]);
	});
	it("folds past 30 values into Other; 0 rows is fine", () => {
		const many = Array.from({ length: 45 }, (_, i) => ({
			id: `r${i}`,
			status: `s${i}`,
		}));
		const lanes = buildBoardModel(many, columns, all(45), "status");
		expect(lanes).toHaveLength(31);
		expect(lanes[30]).toMatchObject({ kind: "other", total: 15 });
		expect(buildBoardModel([], columns, new Uint32Array(0), "status")).toEqual(
			[],
		);
	});
	it("lane values that look hostile stay plain labels", () => {
		const r = [{ id: "x", status: "$(echo INJECTED)" }];
		expect(buildBoardModel(r, columns, all(1), "status")[0]?.label).toBe(
			"$(echo INJECTED)",
		);
	});
	it("arrow keys move within and across lanes", () => {
		const lanes = buildBoardModel(rows, columns, all(5), "status");
		expect(boardMove(lanes, null, "ArrowDown")).toBe(0);
		expect(boardMove(lanes, 0, "ArrowDown")).toBe(2);
		expect(boardMove(lanes, 2, "ArrowDown")).toBe(2);
		expect(boardMove(lanes, 0, "ArrowRight")).toBe(1);
		expect(boardMove(lanes, 1, "ArrowLeft")).toBe(0);
		expect(boardMove(lanes, 0, "ArrowLeft")).toBe(0);
		expect(boardMove([], 0, "ArrowDown")).toBeNull();
	});
});

describe("selection and preview", () => {
	it("keeps a selection across reload, drops it when the row is gone", () => {
		expect(reconcileSelection("b", rows)).toBe("b");
		expect(reconcileSelection("gone", rows)).toBeNull();
		expect(reconcileSelection("b", null)).toBe("b");
		expect(reconcileSelection(null, rows)).toBeNull();
		expect(reconcileSelection("b", [])).toBeNull();
	});
	it("steps over visible rows and clamps", () => {
		expect(stepRow([4, 2, 9], null, "down")).toBe(4);
		expect(stepRow([4, 2, 9], 2, "down")).toBe(9);
		expect(stepRow([4, 2, 9], 9, "down")).toBe(9);
		expect(stepRow([4, 2, 9], 4, "up")).toBe(4);
		expect(stepRow([4, 2, 9], null, "last")).toBe(9);
		expect(stepRow([], 1, "down")).toBeNull();
	});
	it("plans the preview by path", () => {
		expect(previewPlan({ id: "1", path: "/a/b.MD" })).toEqual({
			kind: "editor",
			path: "/a/b.MD",
		});
		expect(previewPlan({ id: "1", path: "/a/b.markdown" }).kind).toBe("editor");
		expect(previewPlan({ id: "1", path: "/a/b.pdf" }).kind).toBe("file");
		expect(previewPlan({ id: "1", path: "" }).kind).toBe("details");
		expect(previewPlan({ id: "1", path: 5 }).kind).toBe("details");
		expect(previewPlan({ id: "1" }).kind).toBe("details");
		expect(previewPlan(null).kind).toBe("details");
	});
	it("reads a locked reason only from a non-empty string", () => {
		expect(lockedReason(rows[4] ?? null)).toBe("recent");
		expect(lockedReason(rows[0] ?? null)).toBeNull();
		expect(lockedReason({ id: "x", locked: true })).toBeNull();
	});
});

describe("layout helpers", () => {
	it("heading prefers cardTitle, else first text column", () => {
		expect(headingColumn(columns, "status").key).toBe("status");
		expect(headingColumn(columns).key).toBe("title");
		expect(headingColumn([{ key: "n", title: "N", type: "number" }]).key).toBe(
			"n",
		);
	});
	it("column widths fit the container, flex column absorbs", () => {
		const w = screenColumnWidths(columns, 900, "title");
		expect(w.widths).toHaveLength(4);
		expect(w.overflow).toBe(false);
		expect(Math.round(w.widths.reduce((a, b) => a + b, 0))).toBe(900);
		expect(screenColumnWidths(columns, 100, "title").overflow).toBe(true);
	});
	it("places short details beside the title, skips empties", () => {
		const p = placeScreenDetails(rows[2] as ScreenRowData, columns.slice(1), 3);
		expect(p.inline.map((c) => c.key)).toContain("post_at");
		expect(placeScreenDetails({ id: "z" }, columns.slice(1), 3)).toEqual({
			inline: [],
			below: [],
		});
	});
});

describe("50,000 rows: grouping and lanes are derived inside the 100 ms budget", () => {
	const big: ScreenRowData[] = Array.from({ length: 50_000 }, (_, i) => ({
		id: `r${i}`,
		title: `Post ${i}`,
		status: ["Idea", "Draft", "Ready", "Posted", ""][i % 5] as string,
		uses: i % 977,
	}));
	it("list grouping and board lanes", () => {
		const order = Uint32Array.from({ length: big.length }, (_, i) => i);
		const time = (f: () => unknown) => {
			const s = performance.now();
			f();
			return performance.now() - s;
		};
		const group = time(() => buildListModel(big, columns, order, "status"));
		const groupNum = time(() => buildListModel(big, columns, order, "uses"));
		const board = time(() => buildBoardModel(big, columns, order, "status"));
		console.log(
			`50k model: group text ${group.toFixed(1)} ms, group number ${groupNum.toFixed(1)} ms, board ${board.toFixed(1)} ms`,
		);
		for (const ms of [group, groupNum, board]) expect(ms).toBeLessThan(100);
	});
});

describe("expandable rows", () => {
	const rows = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];
	const base = buildListModel(rows, [], [0, 1, 2], undefined).items;

	it("no expanded rows returns the same items (no copy)", () => {
		expect(withExpandedChildren(base, rows, new Set(), new Map())).toBe(base);
	});

	it("inserts children, loading, error and empty rows right under their parent", () => {
		const children = new Map<string, ChildLoad>([
			["p1", { status: "ready", rows: [{ id: "/a/x.md" }, { id: "/a/y" }] }],
			["p2", { status: "error", error: "boom" }],
			["p3", { status: "ready", rows: [] }],
		]);
		const out = withExpandedChildren(
			base,
			rows,
			new Set(["p1", "p2", "p3"]),
			children,
		);
		expect(
			out.map((i) =>
				i.kind === "row"
					? rows[i.rowIndex]?.id
					: i.kind === "child"
						? i.row.id
						: `${i.kind}:${"status" in i ? i.status : ""}`,
			),
		).toEqual([
			"p1",
			"/a/x.md",
			"/a/y",
			"p2",
			"childStatus:error",
			"p3",
			"childStatus:empty",
		]);
		const unfetched = withExpandedChildren(
			base,
			rows,
			new Set(["p2"]),
			new Map(),
		);
		expect(unfetched[2]).toEqual({
			kind: "childStatus",
			parentId: "p2",
			status: "loading",
		});
	});

	it("children stay hidden under a collapsed group", () => {
		const grouped = [
			{ id: "a", g: "x" },
			{ id: "b", g: "y" },
		];
		const cols = [{ key: "g", title: "G" }];
		const items = buildListModel(
			grouped,
			cols,
			[0, 1],
			"g",
			new Set(["g:x"]),
		).items;
		const out = withExpandedChildren(
			items,
			grouped,
			new Set(["a", "b"]),
			new Map([
				["a", { status: "ready" as const, rows: [{ id: "a1" }] }],
				["b", { status: "ready" as const, rows: [{ id: "b1" }] }],
			]),
		);
		expect(
			out
				.filter((i) => i.kind === "child")
				.map((i) => i.kind === "child" && i.row.id),
		).toEqual(["b1"]);
	});

	it("steps over headers and status rows; keys identify rows and children", () => {
		const out = withExpandedChildren(
			base,
			rows,
			new Set(["p1", "p2"]),
			new Map<string, ChildLoad>([
				["p1", { status: "ready", rows: [{ id: "c" }] }],
			]),
		);
		// p1, c, p2, loading, p3
		expect(stepDisplayItem(out, -1, "down")).toBe(0);
		expect(stepDisplayItem(out, 0, "down")).toBe(1);
		expect(stepDisplayItem(out, 2, "down")).toBe(4);
		expect(stepDisplayItem(out, 4, "up")).toBe(2);
		expect(stepDisplayItem(out, 4, "down")).toBe(4);
		expect(stepDisplayItem(out, 0, "up")).toBe(0);
		expect(stepDisplayItem(out, 2, "last")).toBe(4);
		expect(displayItemKey(out[1] as never, rows)).toBe(childKey("p1", "c"));
		expect(displayItemKey(out[3] as never, rows)).toBeNull();
	});

	it("50k rows with one expanded row flattens fast", () => {
		const big = Array.from({ length: 50_000 }, (_, i) => ({ id: `r${i}` }));
		const items = buildListModel(
			big,
			[],
			Uint32Array.from(big.keys()),
			undefined,
		).items;
		const t = performance.now();
		const out = withExpandedChildren(
			items,
			big,
			new Set(["r10"]),
			new Map([["r10", { status: "ready" as const, rows: [{ id: "k" }] }]]),
		);
		expect(out.length).toBe(50_001);
		expect(performance.now() - t).toBeLessThan(100);
	});

	it("a child's file is its absolute path, else its absolute id", () => {
		expect(childFilePath({ id: "/s/SKILL.md" })).toBe("/s/SKILL.md");
		expect(childFilePath({ id: "x", path: "/p/a.md" })).toBe("/p/a.md");
		expect(childFilePath({ id: "rel/a.md", path: "rel" })).toBeNull();
	});
});

describe("actionConfirmText", () => {
	it("uses confirm text, asks for destructive actions without one, skips plain ones", () => {
		expect(actionConfirmText({ title: "Trash", confirm: "Sure?" })).toBe(
			"Sure?",
		);
		expect(
			actionConfirmText({ title: "Move to Trash", destructive: true }),
		).toBe("Move to Trash?");
		expect(actionConfirmText({ title: "Mark" })).toBeNull();
	});
});
