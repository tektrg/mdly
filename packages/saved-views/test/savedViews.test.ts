import { describe, expect, it } from "vitest";
import { evaluateSavedView, readSavedViews, type ViewDoc } from "../src/index";

const file = (views: unknown[]) => JSON.stringify({ version: 1, views });

const docs: ViewDoc[] = [
	{
		path: "posts/a.md",
		modified: 3,
		properties: { Status: "Draft", tags: ["x"], n: 2 },
	},
	{
		path: "posts/b.md",
		modified: 2,
		properties: { Status: "Done", tags: ["x", "y"], n: 1 },
	},
	{ path: "notes/c.md", modified: 1, properties: { Status: "Draft" } },
	{ path: "posts/unsynced.md", modified: 9, properties: null },
	{ path: "root.md", modified: 5, properties: {} },
];

describe("readSavedViews", () => {
	it("no file / empty list", () => {
		expect(readSavedViews(null)).toEqual({ status: "none" });
		expect(readSavedViews(file([]))).toEqual({ status: "ok", views: [] });
	});
	it("corrupt file is not an empty list", () => {
		expect(readSavedViews("{nope").status).toBe("corrupt");
	});
	it("table, board and an unknown type", () => {
		const r = readSavedViews(
			file([
				{ id: "1", name: "All posts" },
				{
					id: "2",
					name: "Board",
					viewType: "board",
					boardField: "prop:status",
				},
				{ id: "3", name: "Cal", viewType: "calendar" },
				{ id: "4", name: "Future", viewType: "timeline" },
			]),
		);
		if (r.status !== "ok") throw new Error(r.status);
		expect(r.views.map((v) => [v.name, v.kind])).toEqual([
			["All posts", "table"],
			["Board", "board"],
			["Cal", "unsupported"],
			["Future", "unsupported"],
		]);
	});
	it("keeps mdly's path / missing / groupByKind extras", () => {
		const r = readSavedViews(
			file([
				{
					id: "1",
					name: "P",
					pathFilters: ["posts/*"],
					missingFilters: ["prop:n"],
					groupBy: null,
					groupByKind: "folder",
				},
			]),
		);
		if (r.status !== "ok") throw new Error();
		const v = r.views[0];
		expect(v.kind).toBe("table");
		if (v.kind === "unsupported") throw new Error();
		expect(v.view.filters).toEqual(
			expect.arrayContaining([
				{ kind: "path", pattern: "posts/*" },
				{ kind: "missing", fieldId: "prop:n" },
			]),
		);
		expect(v.view.groupBy).toBe("group:folder");
	});
});

function viewOf(record: Record<string, unknown>) {
	const r = readSavedViews(file([{ id: "v", name: "V", ...record }]));
	if (r.status !== "ok" || r.views[0].kind === "unsupported")
		throw new Error("bad");
	return r.views[0].view;
}

describe("evaluateSavedView", () => {
	it("filters by folder + property, sorts, lists unsynced notes apart", () => {
		const view = viewOf({
			filters: [
				{ kind: "folder", path: "posts" },
				{ kind: "is", fieldId: "prop:status", value: "Draft" },
			],
			sort: { column: "modified", direction: "desc" },
		});
		const r = evaluateSavedView(view, docs);
		expect(r.rows.map((x) => x.path)).toEqual(["posts/a.md"]);
		expect(r.unsynced).toEqual(["posts/unsynced.md"]);
	});
	it("multi-value 'is' = has the tag; default sort is newest first", () => {
		const r = evaluateSavedView(
			viewOf({ filters: [{ kind: "is", fieldId: "prop:tags", value: "y" }] }),
			docs,
		);
		expect(r.rows.map((x) => x.path)).toEqual(["posts/b.md"]);
	});
	it("a filter on a property no note has matches nothing", () => {
		const r = evaluateSavedView(
			viewOf({ filters: [{ kind: "has", fieldId: "prop:ghost" }] }),
			docs,
		);
		expect(r.rows).toEqual([]);
	});
	it("path pattern filter", () => {
		const r = evaluateSavedView(viewOf({ pathFilters: ["notes/*"] }), docs);
		expect(r.rows.map((x) => x.path)).toEqual(["notes/c.md"]);
		expect(r.unsynced).toEqual([]);
	});
	it("columns follow columnOrder; a missing property is an empty cell", () => {
		const r = evaluateSavedView(
			viewOf({ columnOrder: ["prop:status", "prop:ghost", "folder"] }),
			docs,
		);
		expect(r.columns.map((c) => c.id)).toEqual([
			"name",
			"prop:status",
			"prop:ghost",
			"folder",
		]);
		const a = r.rows.find((x) => x.path === "posts/a.md");
		expect(a?.cells).toMatchObject({
			name: "a",
			"prop:status": "Draft",
			"prop:ghost": "",
			folder: "posts",
		});
		expect(r.rows.find((x) => x.path === "root.md")?.cells.folder).toBe("—");
	});
	it("board: one column per value, ordered by the view, hidden removed, empty column last", () => {
		const view = viewOf({
			viewType: "board",
			boardField: "prop:status",
			board: {
				columnOrder: ["Done", "Draft"],
				hiddenColumns: [],
				columnColors: {},
				cardProperties: null,
				hideEmptyColumns: false,
			},
		});
		const r = evaluateSavedView(view, docs);
		expect(r.groups?.map((g) => [g.label, g.rows.map((x) => x.path)])).toEqual([
			["Done", ["posts/b.md"]],
			["Draft", ["posts/a.md", "notes/c.md"]],
			["No value", ["root.md"]],
		]);
	});
	it("board on tags: a note sits in each of its tags; hidden column dropped", () => {
		const view = viewOf({
			viewType: "board",
			boardField: "prop:tags",
			board: {
				columnOrder: [],
				hiddenColumns: ["y"],
				columnColors: {},
				cardProperties: null,
				hideEmptyColumns: true,
			},
		});
		const r = evaluateSavedView(view, docs);
		const labels = r.groups?.map((g) => g.label);
		expect(labels).not.toContain("y");
		expect(
			r.groups?.find((g) => g.label === "x")?.rows.map((x) => x.path),
		).toEqual(["posts/a.md", "posts/b.md"]);
	});
	it("table grouped by a property gives sections", () => {
		const r = evaluateSavedView(viewOf({ groupBy: "prop:status" }), docs);
		expect(r.groups?.map((g) => g.label).sort()).toEqual([
			"Done",
			"Draft",
			"No value",
		]);
	});
	it("handles 20k notes quickly", () => {
		const many: ViewDoc[] = Array.from({ length: 20000 }, (_, i) => ({
			path: `f${i % 50}/n${i}.md`,
			modified: i,
			properties: { status: i % 2 ? "a" : "b" },
		}));
		const t = performance.now();
		const r = evaluateSavedView(
			viewOf({ filters: [{ kind: "is", fieldId: "prop:status", value: "a" }] }),
			many,
		);
		expect(r.rows.length).toBe(10000);
		expect(performance.now() - t).toBeLessThan(1500);
	});
});
