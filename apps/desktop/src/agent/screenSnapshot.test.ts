import { describe, expect, it } from "vitest";
import {
	buildScreenSnapshot,
	SCREEN_SELECTION_MAX_CHARS,
	type ScreenInputs,
	sanitizeScreenSnapshot,
} from "./screenSnapshot";

const base: ScreenInputs = {
	workspaceRoot: "/ws",
	notePath: null,
	plugin: null,
	savedView: null,
	now: 1000,
};

describe("buildScreenSnapshot", () => {
	it("home when no workspace and no note", () => {
		expect(buildScreenSnapshot({ ...base, workspaceRoot: null })).toEqual({
			kind: "home",
			title: "Welcome",
			updatedAt: 1000,
		});
	});

	it("table with filter and layout", () => {
		const s = buildScreenSnapshot({
			...base,
			unsavedLayout: "board",
			filter: " todo ",
		});
		expect(s).toMatchObject({
			kind: "table",
			title: "All documents",
			workspaceRoot: "/ws",
			layout: "board",
			filter: "todo",
		});
	});

	it("saved view", () => {
		const s = buildScreenSnapshot({
			...base,
			savedView: { id: "v1", name: "Drafts", layout: "table" },
		});
		expect(s).toMatchObject({ kind: "view", title: "Drafts", viewId: "v1" });
	});

	it("note wins over view, keeps view context, selection and scroll", () => {
		const s = buildScreenSnapshot({
			...base,
			notePath: "/ws/a/Plan.md",
			savedView: { id: "v1", name: "Drafts" },
			selectionText: "  hello  ",
			scroll: { percent: 142.7, topHeading: "Intro" },
		});
		expect(s).toMatchObject({
			kind: "note",
			title: "Plan",
			path: "/ws/a/Plan.md",
			viewName: "Drafts",
			selection: { text: "hello" },
			scroll: { percent: 100, topHeading: "Intro" },
		});
	});

	it("plugin screen wins over everything", () => {
		const s = buildScreenSnapshot({
			...base,
			notePath: "/ws/x.md",
			plugin: { pluginId: "p", screenId: "s", drillRowId: "r1" },
		});
		expect(s).toMatchObject({
			kind: "plugin",
			pluginId: "p",
			screenId: "s",
			drillRowId: "r1",
			path: "/ws/x.md",
		});
	});

	it("caps long selections and drops selection off-note", () => {
		const long = "x".repeat(SCREEN_SELECTION_MAX_CHARS + 50);
		const note = buildScreenSnapshot({
			...base,
			notePath: "/ws/n.md",
			selectionText: long,
		});
		expect(note.selection?.text).toHaveLength(SCREEN_SELECTION_MAX_CHARS);
		expect(note.selection?.truncated).toBe(true);
		const table = buildScreenSnapshot({ ...base, selectionText: "hi" });
		expect(table.selection).toBeUndefined();
	});
});

describe("sanitizeScreenSnapshot", () => {
	it("rejects garbage", () => {
		expect(sanitizeScreenSnapshot(null)).toBeNull();
		expect(sanitizeScreenSnapshot({ kind: "nope" })).toBeNull();
	});

	it("keeps known string fields, drops wrong types, clamps", () => {
		const s = sanitizeScreenSnapshot({
			kind: "note",
			title: "T",
			path: "/ws/a.md",
			viewId: 5,
			selection: { text: "y".repeat(5000) },
			scroll: { percent: -3, topHeading: 7 },
			updatedAt: 9,
			evil: "x",
		});
		expect(s).toEqual({
			kind: "note",
			title: "T",
			path: "/ws/a.md",
			selection: {
				text: "y".repeat(SCREEN_SELECTION_MAX_CHARS),
				truncated: true,
			},
			scroll: { percent: 0 },
			updatedAt: 9,
		});
	});
});
