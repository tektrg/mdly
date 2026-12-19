import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	addActivity,
	addScopeWatch,
	createBatchState,
	formatScopeBatch,
	readScopeWatches,
	removeScopeWatch,
	resolveViewRef,
	type ScopeWatch,
	scopeTargetCovers,
	scopeWatchEnd,
	takeDueBatches,
	type ViewIndex,
	watchesCovering,
} from "./scopeWatch.js";

const ws = "/ws";
const folderWatch = (over: Partial<ScopeWatch> = {}): ScopeWatch => ({
	id: "w1",
	workspaceRoot: ws,
	target: { kind: "folder", path: "/ws/notes" },
	agent: { name: "Claude", herdrPaneId: "w1:p1", actorId: "agent-1" },
	createdAt: "2026-12-19T00:00:00.000Z",
	...over,
});
const viewWatch = (over: Partial<ScopeWatch> = {}): ScopeWatch => ({
	id: "w2",
	workspaceRoot: ws,
	target: { kind: "view", viewId: "v1", viewName: "Review" },
	agent: { name: "Codex", herdrPaneId: "w1:p2" },
	createdAt: "2026-12-19T00:00:00.000Z",
	...over,
});
const views: ViewIndex = new Map([
	["v1", { name: "Review", paths: new Set(["/ws/a.md", "/ws/notes/b.md"]) }],
]);

describe("scope membership", () => {
	it("folder covers docs below it, recursively, and nothing else", () => {
		const t = folderWatch().target;
		expect(scopeTargetCovers(t, "/ws/notes/x.md")).toBe(true);
		expect(scopeTargetCovers(t, "/ws/notes/deep/y.md")).toBe(true);
		expect(scopeTargetCovers(t, "/ws/notes")).toBe(false);
		expect(scopeTargetCovers(t, "/ws/notes-old/z.md")).toBe(false);
		expect(scopeTargetCovers(t, "/ws/a.md")).toBe(false);
	});

	it("view covers exactly the docs its filter currently matches", () => {
		const t = viewWatch().target;
		expect(scopeTargetCovers(t, "/ws/a.md", views.get("v1"))).toBe(true);
		expect(scopeTargetCovers(t, "/ws/c.md", views.get("v1"))).toBe(false);
		// Membership unknown (workspace not open): never matches.
		expect(scopeTargetCovers(t, "/ws/a.md", undefined)).toBe(false);
	});

	it("overlapping scopes: every covering watch is returned", () => {
		const covering = watchesCovering(
			[folderWatch(), viewWatch()],
			"/ws/notes/b.md",
			() => views,
		);
		expect(covering.map((w) => w.id)).toEqual(["w1", "w2"]);
	});
});

describe("watch ends", () => {
	it("folder gone ends the watch with a message", () => {
		expect(scopeWatchEnd(folderWatch(), { folderExists: false })).toMatchObject(
			{
				reason: "folder-missing",
			},
		);
		expect(scopeWatchEnd(folderWatch(), { folderExists: true })).toBeNull();
	});

	it("view deleted or renamed ends it; unknown membership does not", () => {
		expect(scopeWatchEnd(viewWatch(), { views: new Map() })).toMatchObject({
			reason: "view-deleted",
		});
		const renamed: ViewIndex = new Map([
			["v1", { name: "Done", paths: new Set() }],
		]);
		const end = scopeWatchEnd(viewWatch(), { views: renamed });
		expect(end?.reason).toBe("view-renamed");
		expect(end?.message).toContain("Done");
		expect(scopeWatchEnd(viewWatch(), { views: undefined })).toBeNull();
		expect(scopeWatchEnd(viewWatch(), { views })).toBeNull();
	});

	it("a gone pane drops the watch", () => {
		expect(
			scopeWatchEnd(viewWatch(), { views, paneAlive: false })?.reason,
		).toBe("pane-gone");
	});
});

describe("batching", () => {
	it("one batch per pane per window, with per-doc counts", () => {
		let state = createBatchState();
		state = addActivity(state, "w1:p1", "folder notes", {
			path: "/ws/notes/a.md",
			kind: "edit",
			at: 1000,
		});
		state = addActivity(state, "w1:p1", "folder notes", {
			path: "/ws/notes/a.md",
			kind: "edit",
			at: 1500,
		});
		state = addActivity(state, "w1:p1", "view Review", {
			path: "/ws/notes/b.md",
			kind: "comment",
			at: 2000,
		});
		const early = takeDueBatches(state, 5999, 5000);
		expect(early.due).toEqual([]);
		const { due, state: after } = takeDueBatches(early.state, 6000, 5000);
		expect(due).toHaveLength(1);
		expect(due[0].key).toBe("w1:p1");
		expect(due[0].scopes).toEqual(["folder notes", "view Review"]);
		expect(due[0].docs).toEqual([
			{ path: "/ws/notes/a.md", edit: 2, comment: 0, reply: 0, sent: 0 },
			{ path: "/ws/notes/b.md", edit: 0, comment: 1, reply: 0, sent: 0 },
		]);
		expect(after.pending.size).toBe(0);
	});

	it("separate panes never share a batch; inputs are not mutated", () => {
		const empty = createBatchState();
		const a = addActivity(empty, "p1", "s", {
			path: "/x.md",
			kind: "edit",
			at: 0,
		});
		const b = addActivity(a, "p2", "s", {
			path: "/x.md",
			kind: "reply",
			at: 0,
		});
		expect(empty.pending.size).toBe(0);
		expect(a.pending.size).toBe(1);
		expect(takeDueBatches(b, 5000, 5000).due.map((d) => d.key)).toEqual([
			"p1",
			"p2",
		]);
	});

	it("a flood still yields one line, capped, naming how to read", () => {
		let state = createBatchState();
		for (let i = 0; i < 40; i++)
			state = addActivity(state, "p", "folder notes", {
				path: `/ws/notes/n${i}.md`,
				kind: i % 2 ? "edit" : "comment",
				at: 0,
			});
		const [batch] = takeDueBatches(state, 5000, 5000).due;
		const line = formatScopeBatch(batch);
		expect(line).not.toContain("\n");
		expect(line).toContain("40 docs");
		expect(line).toContain("+32 more");
		expect(line).toContain("list_threads");
		expect(line).toContain("read_thread");
	});

	it("control characters in paths never reach the pane", () => {
		const state = addActivity(createBatchState(), "p", "s", {
			path: "/ws/evil\nrm.md",
			kind: "edit",
			at: 0,
		});
		const [batch] = takeDueBatches(state, 5000, 5000).due;
		const line = formatScopeBatch(batch);
		expect([...line].some((ch) => ch.charCodeAt(0) < 0x20)).toBe(false);
	});
});

describe("view reference", () => {
	const index = [
		{ workspace: "/ws", id: "v1", name: "Review" },
		{ workspace: "/ws2", id: "v9", name: "Review" },
		{ workspace: "/ws", id: "v2", name: "Drafts" },
	];
	it("resolves by id, or by a unique name (case-insensitive)", () => {
		expect(resolveViewRef(index, "v2")).toMatchObject({ id: "v2" });
		expect(resolveViewRef(index, "drafts")).toMatchObject({ id: "v2" });
		expect(resolveViewRef(index, "Review", "/ws2")).toMatchObject({ id: "v9" });
	});
	it("ambiguous or unknown names are errors", () => {
		expect(resolveViewRef(index, "Review")).toMatch(/2 views/);
		expect(resolveViewRef(index, "Nope")).toMatch(/No saved view/);
	});
});

describe("per-workspace store", () => {
	let tmp: string;
	beforeEach(async () => {
		tmp = await fs.mkdtemp(path.join(os.tmpdir(), "scope-watch-"));
	});
	afterEach(async () => {
		await fs.rm(tmp, { recursive: true, force: true });
	});

	it("survives a reload; re-watching the same scope from the same pane replaces", async () => {
		const w = folderWatch({ workspaceRoot: tmp });
		await addScopeWatch(tmp, w);
		await addScopeWatch(tmp, { ...w, id: "w1b" });
		await addScopeWatch(tmp, viewWatch({ workspaceRoot: tmp }));
		const stored = await readScopeWatches(tmp);
		expect(stored.map((s) => s.id)).toEqual(["w1b", "w2"]);
		await removeScopeWatch(tmp, "w1b");
		expect((await readScopeWatches(tmp)).map((s) => s.id)).toEqual(["w2"]);
	});

	it("a missing or corrupt file reads as no watches", async () => {
		expect(await readScopeWatches(tmp)).toEqual([]);
		await fs.mkdir(path.join(tmp, ".mdly", "agent-hook"), { recursive: true });
		await fs.writeFile(
			path.join(tmp, ".mdly", "agent-hook", "scope-watches.json"),
			"{nope",
		);
		expect(await readScopeWatches(tmp)).toEqual([]);
	});
});
