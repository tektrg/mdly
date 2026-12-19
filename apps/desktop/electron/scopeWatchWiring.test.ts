import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ScopeWatch, Subscriber } from "@mdly/agent-hook";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createScopeWatchService, isOwnActivity } from "./scopeWatchWiring";

let ws: string;
let appData: string;
let clock: number;
let typed: { pane: string; line: string }[];
let gone: Set<string>;
let docChanged: string[];
let live: Subscriber[];

beforeEach(async () => {
	ws = await fs.mkdtemp(path.join(os.tmpdir(), "scope-wiring-"));
	appData = path.join(ws, ".appdata");
	await fs.mkdir(path.join(ws, "notes"), { recursive: true });
	clock = 1_000_000;
	typed = [];
	gone = new Set();
	docChanged = [];
	live = [];
});
afterEach(async () => {
	await fs.rm(ws, { recursive: true, force: true });
});

function service() {
	return createScopeWatchService({
		appDataDir: appData,
		workspaces: () => [ws],
		now: () => clock,
		listLive: async () => live,
		deliver: async (agent, line) => {
			if (gone.has(agent.herdrPaneId)) return "gone";
			typed.push({ pane: agent.herdrPaneId, line });
			return "ok";
		},
		emitDocChanged: async (p) => {
			docChanged.push(p);
		},
	});
}

const watch = (over: Partial<ScopeWatch> = {}): ScopeWatch => ({
	id: "w1",
	workspaceRoot: ws,
	target: { kind: "folder", path: path.join(ws, "notes") },
	agent: { name: "Claude", herdrPaneId: "p1", actorId: "agent-1" },
	createdAt: "2026-12-19T00:00:00.000Z",
	...over,
});

describe("scope watch service", () => {
	it("batches edits + comments into one line per pane per window", async () => {
		const s = service();
		await s.add(watch());
		const a = path.join(ws, "notes", "a.md");
		await s.onActivity(a, "edit", { kind: "human", id: "me" });
		await s.onActivity(a, "edit", { kind: "human", id: "me" });
		await s.onActivity(a, "comment", { kind: "human", id: "me" });
		await s.tick();
		expect(typed).toEqual([]);
		clock += 5_000;
		await s.tick();
		expect(typed).toHaveLength(1);
		expect(typed[0].line).toContain("2 edits, 1 comment");
		clock += 5_000;
		await s.tick();
		expect(typed).toHaveLength(1);
	});

	it("skips the agent's own activity; overlapping watchers both get it", async () => {
		const s = service();
		await s.add(watch());
		await s.add(
			watch({
				id: "w2",
				agent: { name: "Codex", herdrPaneId: "p2" },
				target: { kind: "view", viewId: "v1", viewName: "Review" },
			}),
		);
		const a = path.join(ws, "notes", "a.md");
		await s.setViews(ws, [{ id: "v1", name: "Review", paths: [a] }]);
		await s.onActivity(a, "edit", { kind: "agent", id: "agent-1" });
		clock += 5_000;
		await s.tick();
		expect(typed.map((t) => t.pane)).toEqual(["p2"]);
		await s.onActivity(a, "comment", { kind: "human", id: "me" });
		clock += 5_000;
		await s.tick();
		expect(typed.map((t) => t.pane).sort()).toEqual(["p1", "p2", "p2"]);
	});

	it("view renamed ends the watch with a message; gone pane drops it", async () => {
		const s = service();
		await s.add(
			watch({ target: { kind: "view", viewId: "v1", viewName: "Review" } }),
		);
		await s.setViews(ws, [{ id: "v1", name: "Done" }]);
		await s.tick();
		expect(typed[0].line).toContain('renamed to "Done"');
		expect(await s.list()).toEqual([]);

		await s.add(watch());
		gone.add("p1");
		await s.onActivity(path.join(ws, "notes", "a.md"), "edit", null);
		clock += 5_000;
		await s.tick();
		expect(await s.list()).toEqual([]);
	});

	it("folder deleted ends the watch; watches survive a new service (restart)", async () => {
		await service().add(watch());
		const restarted = service();
		expect((await restarted.list()).map((w) => w.id)).toEqual(["w1"]);
		await fs.rm(path.join(ws, "notes"), { recursive: true });
		await restarted.tick();
		expect(typed[0].line).toContain("renamed or deleted");
		expect(await restarted.list()).toEqual([]);
	});

	it("Send routes to a covering scope watcher; none = false", async () => {
		const s = service();
		expect(await s.routeSend(path.join(ws, "notes", "a.md"))).toBe(false);
		await s.add(watch());
		expect(await s.routeSend(path.join(ws, "notes", "a.md"))).toBe(true);
		await s.tick();
		expect(typed[0].line).toContain("sent to you");
	});

	it("edits reach CLI folder watchers as doc.changed events", async () => {
		live = [
			{
				id: "c1",
				scope: { kind: "folder", root: path.join(ws, "notes") },
				name: "Agent",
				machine: "m",
				host: "h",
				pid: 1,
				startedAt: "",
				heartbeatAt: "",
			},
		];
		const s = service();
		const a = path.join(ws, "notes", "a.md");
		await s.onActivity(a, "edit", null);
		await s.onActivity(path.join(ws, "b.md"), "edit", null);
		expect(docChanged).toEqual([a]);
	});

	it("own-activity check uses the identity rule", () => {
		expect(isOwnActivity(watch(), { kind: "agent", id: "agent-1" })).toBe(true);
		expect(isOwnActivity(watch(), { kind: "human", id: "agent-1" })).toBe(
			false,
		);
		expect(isOwnActivity(watch(), null)).toBe(false);
	});
});
