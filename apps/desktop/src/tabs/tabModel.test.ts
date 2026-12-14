import { describe, expect, it } from "vitest";
import {
	EMPTY_TABS,
	MAX_CLOSED_TABS,
	normalizeTabs,
	reduceTabs,
	type TabAction,
	type TabsState,
	tabPathLabel,
	tabUrl,
	titleForPath,
} from "./tabModel";

const run = (actions: TabAction[], start: TabsState = EMPTY_TABS) =>
	actions.reduce(reduceTabs, start);
const paths = (s: TabsState) => s.tabs.map((t) => t.path);
const activePath = (s: TabsState) =>
	s.tabs.find((t) => t.id === s.activeId)?.path ?? null;

const three = run([
	{ type: "navigate", path: "/w/a.md", id: "a" },
	{ type: "open", path: "/w/b.md", id: "b", focus: false },
	{ type: "open", path: "/w/c.md", id: "c", focus: false },
]);

describe("tab model", () => {
	it("navigate opens a first tab, then reuses the current tab", () => {
		const s = run([
			{ type: "navigate", path: "/w/a.md", id: "1" },
			{ type: "navigate", path: "/w/b.md", id: "2" },
		]);
		expect(paths(s)).toEqual(["/w/b.md"]);
		expect(s.tabs[0]).toMatchObject({ id: "1", title: "b" });
	});

	it("navigate to a note already open focuses its tab instead of duplicating", () => {
		const s = reduceTabs(three, { type: "navigate", path: "/w/c.md", id: "x" });
		expect(paths(s)).toEqual(paths(three));
		expect(activePath(s)).toBe("/w/c.md");
	});

	it("background open inserts after the current tab and keeps focus", () => {
		// b then c each inserted right after a (current): c lands before b.
		expect(paths(three)).toEqual(["/w/a.md", "/w/c.md", "/w/b.md"]);
		expect(activePath(three)).toBe("/w/a.md");
	});

	it("focused open activates the new tab; open of an existing path just focuses", () => {
		const s = reduceTabs(three, {
			type: "open",
			path: "/w/d.md",
			id: "d",
			focus: true,
		});
		expect(activePath(s)).toBe("/w/d.md");
		const again = reduceTabs(s, {
			type: "open",
			path: "/w/b.md",
			id: "z",
			focus: true,
		});
		expect(again.tabs).toHaveLength(4);
		expect(activePath(again)).toBe("/w/b.md");
		const bg = reduceTabs(s, {
			type: "open",
			path: "/w/b.md",
			id: "z",
			focus: false,
		});
		expect(bg).toBe(s);
	});

	it("background open into an empty window still sets a current tab", () => {
		const s = reduceTabs(EMPTY_TABS, {
			type: "open",
			path: "/w/a.md",
			id: "a",
			focus: false,
		});
		expect(s.activeId).toBe("a");
	});

	it("activateIndex: ⌘9 = last, out of range = no-op", () => {
		expect(
			activePath(reduceTabs(three, { type: "activateIndex", index: -1 })),
		).toBe("/w/b.md");
		expect(
			activePath(reduceTabs(three, { type: "activateIndex", index: 1 })),
		).toBe("/w/c.md");
		expect(reduceTabs(three, { type: "activateIndex", index: 7 })).toBe(three);
	});

	it("cycle wraps both ways", () => {
		expect(activePath(reduceTabs(three, { type: "cycle", delta: -1 }))).toBe(
			"/w/b.md",
		);
		const s = run(
			[
				{ type: "cycle", delta: 1 },
				{ type: "cycle", delta: 1 },
				{ type: "cycle", delta: 1 },
			],
			three,
		);
		expect(activePath(s)).toBe("/w/a.md");
	});

	it("close lands on the right neighbour, else the left, else nothing", () => {
		const s = reduceTabs(three, { type: "close", id: "a" });
		expect(activePath(s)).toBe("/w/c.md");
		const last = reduceTabs(
			{ ...three, activeId: "b" },
			{ type: "close", id: "b" },
		);
		expect(activePath(last)).toBe("/w/c.md");
		const empty = run(
			[
				{ type: "close", id: "a" },
				{ type: "close", id: "b" },
				{ type: "close", id: "c" },
			],
			three,
		);
		expect(empty.activeId).toBeNull();
		expect(empty.closed).toHaveLength(3);
	});

	it("closing a background tab keeps the current one", () => {
		const s = reduceTabs(three, { type: "close", id: "b" });
		expect(activePath(s)).toBe("/w/a.md");
	});

	it("restoreClosed puts the tab back where it was and focuses it", () => {
		const s = run(
			[{ type: "close", id: "c" }, { type: "restoreClosed" }],
			three,
		);
		expect(paths(s)).toEqual(paths(three));
		expect(activePath(s)).toBe("/w/c.md");
		expect(s.closed).toHaveLength(0);
		expect(reduceTabs(EMPTY_TABS, { type: "restoreClosed" })).toBe(EMPTY_TABS);
	});

	it("closed stack is bounded", () => {
		let s = EMPTY_TABS;
		for (let i = 0; i < MAX_CLOSED_TABS + 5; i++) {
			s = run(
				[
					{ type: "navigate", path: `/w/${i}.md`, id: `i${i}` },
					{ type: "close", id: `i${i}` },
				],
				s,
			);
		}
		expect(s.closed).toHaveLength(MAX_CLOSED_TABS);
	});

	it("closeOthers keeps one tab", () => {
		const s = reduceTabs(three, { type: "closeOthers", id: "c" });
		expect(paths(s)).toEqual(["/w/c.md"]);
		expect(s.closed).toHaveLength(2);
	});

	it("reorder moves before a target or to the end; no-op returns same state", () => {
		expect(
			paths(reduceTabs(three, { type: "reorder", id: "b", beforeId: "a" })),
		).toEqual(["/w/b.md", "/w/a.md", "/w/c.md"]);
		expect(
			paths(reduceTabs(three, { type: "reorder", id: "a", beforeId: null })),
		).toEqual(["/w/c.md", "/w/b.md", "/w/a.md"]);
		expect(reduceTabs(three, { type: "reorder", id: "a", beforeId: "c" })).toBe(
			three,
		);
	});

	it("rename keeps the tab (id + focus), updates title; folder rename moves children", () => {
		const s = reduceTabs(three, {
			type: "renamePath",
			from: "/w/a.md",
			to: "/w/z.md",
		});
		expect(s.tabs[0]).toMatchObject({ id: "a", path: "/w/z.md", title: "z" });
		expect(s.activeId).toBe("a");
		const f = reduceTabs(three, {
			type: "renamePath",
			from: "/w",
			to: "/v",
			isFolder: true,
		});
		expect(paths(f)).toEqual(["/v/a.md", "/v/c.md", "/v/b.md"]);
		// a sibling with a shared prefix is not a child
		const sib = reduceTabs(three, {
			type: "renamePath",
			from: "/w/a",
			to: "/w/q",
			isFolder: true,
		});
		expect(sib).toBe(three);
	});

	it("delete marks tabs; a later listing that has the file revives it", () => {
		const s = reduceTabs(three, { type: "deletePath", path: "/w/b.md" });
		expect(s.tabs.find((t) => t.id === "b")?.deleted).toBe(true);
		const synced = reduceTabs(s, {
			type: "syncExisting",
			paths: ["/w/a.md", "/w/b.md"],
		});
		expect(synced.tabs.find((t) => t.id === "b")?.deleted).toBeUndefined();
		expect(synced.tabs.find((t) => t.id === "c")?.deleted).toBe(true);
		const stable = reduceTabs(synced, {
			type: "syncExisting",
			paths: ["/w/a.md", "/w/b.md"],
		});
		expect(stable).toBe(synced);
	});

	it("navigating to a deleted tab's note that loads again revives it", () => {
		const s = run(
			[
				{ type: "deletePath", path: "/w/b.md" },
				{ type: "navigate", path: "/w/b.md", id: "q" },
			],
			three,
		);
		expect(s.tabs.find((t) => t.id === "b")?.deleted).toBeUndefined();
		expect(s.activeId).toBe("b");
	});

	it("normalize repairs garbage, duplicates and a dangling active id", () => {
		const s = normalizeTabs({
			tabs: [
				{ id: "1", path: "/a.md" },
				{ id: "1", path: "/b.md" },
				{ id: "2", path: "/a.md" },
				null,
				{ id: 3 },
			],
			activeId: "nope",
			closed: "x",
		});
		expect(paths(s)).toEqual(["/a.md"]);
		expect(s.activeId).toBe("1");
		expect(normalizeTabs(null)).toEqual(EMPTY_TABS);
	});

	it("titles and URLs", () => {
		expect(titleForPath("/w/My Note.markdown")).toBe("My Note");
		expect(titleForPath("/w/data.txt")).toBe("data.txt");
		expect(tabUrl("/w", "/w/a b.md")).toBe(
			"mdly://open?workspace=%2Fw&path=%2Fw%2Fa+b.md",
		);
		// inert sentinel: odd characters stay inside the query value
		expect(tabUrl(null, "/w/$(echo INJECTED)&x=1.md")).toBe(
			"mdly://open?path=%2Fw%2F%24%28echo+INJECTED%29%26x%3D1.md",
		);
	});
});

describe("tabPathLabel", () => {
	it("is relative inside the workspace", () => {
		expect(tabPathLabel("/Users/me/notes/a/b.md", "/Users/me/notes")).toBe(
			"a/b.md",
		);
		expect(tabPathLabel("/Users/me/notes/b.md", "/Users/me/notes/")).toBe(
			"b.md",
		);
	});
	it("shortens home to ~ outside it, and leaves other paths alone", () => {
		expect(tabPathLabel("/Users/me/other/b.md", "/Users/me/notes")).toBe(
			"~/other/b.md",
		);
		expect(tabPathLabel("/Users/me/notesX/b.md", "/Users/me/notes")).toBe(
			"~/notesX/b.md",
		);
		expect(tabPathLabel("/Volumes/x/b.md", null)).toBe("/Volumes/x/b.md");
	});
});
