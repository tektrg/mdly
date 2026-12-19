import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readScopeEvents } from "@mdly/agent-hook";
import type { AnyCommentEvent } from "@mdly/doc-comments";
import { generateId } from "@mdly/doc-history";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveHookTarget } from "./agentHookWiring";
import { deliverPulledComments, newPulledComments } from "./pulledComments";
import { createScopeWatchService } from "./scopeWatchWiring";

const T0 = Date.parse("2026-12-19T10:00:00Z");
const human = { kind: "human" as const, id: "phone-user" };
const opened = (at: number, by = human): AnyCommentEvent =>
	({
		id: generateId(at),
		threadId: "t",
		kind: "thread-opened",
		prev: null,
		by,
		anchor: { quote: "q" },
		text: "hi",
	}) as unknown as AnyCommentEvent;
const replied = (at: number): AnyCommentEvent =>
	({
		id: generateId(at),
		threadId: "t",
		kind: "replied",
		prev: "x",
		by: human,
		text: "re",
	}) as AnyCommentEvent;

describe("newPulledComments (diff pulled comment logs by id + id time)", () => {
	it("a new mobile comment made after sync started counts", () => {
		const c = opened(T0 + 1000);
		expect(newPulledComments(new Set(), [c], T0)).toEqual([c]);
	});

	it("a re-pull of the same comment does not", () => {
		const c = opened(T0 + 1000);
		expect(newPulledComments(new Set([c.id]), [c], T0)).toEqual([]);
	});

	it("an initial full sync (no local log, old comments) does not flood", () => {
		const old = [opened(T0 - 86_400_000), replied(T0 - 3_600_000)];
		expect(newPulledComments(null, old, T0)).toEqual([]);
	});

	it("a reply newer than the local copy counts even if older than the session", () => {
		const local = opened(T0 - 60_000);
		const r = replied(T0 - 30_000);
		expect(newPulledComments(new Set([local.id]), [local, r], T0)).toEqual([r]);
	});

	it("resolves/reopens/deletes never count", () => {
		const resolved = {
			...replied(T0 + 5),
			kind: "resolved",
		} as unknown as AnyCommentEvent;
		expect(newPulledComments(new Set(), [resolved], T0)).toEqual([]);
	});
});

describe("deliverPulledComments (one place for scope + file watchers)", () => {
	let ws: string;
	let appData: string;
	beforeEach(async () => {
		ws = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "pulled-")));
		appData = path.join(ws, ".appdata");
		await fs.mkdir(path.join(ws, ".mdly"), { recursive: true });
		await fs.mkdir(path.join(ws, "notes"));
	});
	afterEach(async () => {
		await fs.rm(ws, { recursive: true, force: true });
	});

	async function setup() {
		let clock = T0;
		const typed: string[] = [];
		const service = createScopeWatchService({
			appDataDir: appData,
			workspaces: () => [ws],
			now: () => clock,
			listLive: async () => [],
			deliver: async (_a, line) => {
				typed.push(line);
				return "ok";
			},
			emitDocChanged: async () => {},
		});
		await service.add({
			id: "w",
			workspaceRoot: ws,
			target: { kind: "folder", path: path.join(ws, "notes") },
			agent: { name: "Claude", herdrPaneId: "p", actorId: "agent-1" },
			createdAt: "",
		});
		const doc = path.join(ws, "notes", "a.md");
		const target = resolveHookTarget(doc, [ws], appData);
		const { cursor } = await readScopeEvents(appData, {
			kind: "file",
			path: doc,
		});
		const fileEvents = async () =>
			(await readScopeEvents(appData, { kind: "file", path: doc }, cursor))
				.events;
		const flush = async () => {
			clock += 5_000;
			await service.tick();
		};
		return { service, doc, target, typed, fileEvents, flush };
	}

	it("a new mobile comment wakes the scope watcher and the file watcher", async () => {
		const s = await setup();
		await deliverPulledComments(s.target, [opened(T0 + 1), replied(T0 + 2)], {
			onActivity: s.service.onActivity,
		});
		await s.flush();
		expect(s.typed).toHaveLength(1);
		expect(s.typed[0]).toContain("1 comment, 1 reply");
		expect((await s.fileEvents()).map((e) => e.event.type)).toEqual([
			"comment.added",
			"comment.replied",
		]);
	});

	it("the agent's own pulled comment wakes nobody", async () => {
		const s = await setup();
		await deliverPulledComments(
			s.target,
			[opened(T0 + 1, { kind: "agent", id: "agent-1" } as never)],
			{ onActivity: s.service.onActivity },
		);
		await s.flush();
		expect(s.typed).toEqual([]);
		// Recorded as origin agent: file watchers skip agent origin by default.
		expect(await s.fileEvents()).toEqual([]);
	});
});
