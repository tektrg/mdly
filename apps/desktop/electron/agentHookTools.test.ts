import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
	listLiveSubscribers,
	PRESENCE_MS,
	STALE_AFTER_MS,
	writeOpenDocs,
	writeViewIndex,
} from "@mdly/agent-hook";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	PROPOSE_EDIT_TOOL,
	recordAgentPresence,
	WATCH_EVENTS_TOOL,
	WATCH_SCOPE_TOOL,
} from "./agentHookTools";
import { emitHookEvent, resolveHookTarget } from "./agentHookWiring";
import type { AgentToolContext } from "./agentToolContract";
import { createScopeWatchService } from "./scopeWatchWiring";

let root: string;
let appData: string;
let ws: string;
beforeEach(async () => {
	root = await fs.realpath(
		await fs.mkdtemp(path.join(os.tmpdir(), "hook-tools-")),
	);
	appData = path.join(root, "appdata");
	ws = path.join(root, "ws");
	await fs.mkdir(path.join(ws, ".mdly"), { recursive: true });
	await fs.writeFile(path.join(ws, "a.md"), "a");
	await fs.writeFile(path.join(ws, "b.md"), "b");
});
afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

function ctx(openDocumentPath: string | null = null): AgentToolContext {
	return {
		grantedRoots: [ws],
		actorId: "t",
		openDocumentPath,
		notifyCommentsChanged: () => {},
		appDataDir: appData,
	};
}

const comment = (doc: string, text: string) =>
	emitHookEvent(
		resolveHookTarget(doc, [ws], appData),
		"comment.added",
		"user",
		{
			text,
		},
	);

type Polled = {
	events: { text: string; path: string; doc: string }[];
	cursor: string;
};
async function poll(input: Record<string, unknown>, c = ctx()) {
	const result = await WATCH_EVENTS_TOOL.execute(input, c);
	expect(result.isError).toBeFalsy();
	return result.structuredContent as unknown as Polled;
}

describe("watch_events MCP tool", () => {
	it("workspace scope returns events of every doc after the cursor, naming each doc", async () => {
		const first = await poll({ scope: "workspace", path: ws, name: "Claude" });
		expect(first.events).toEqual([]);
		await comment(path.join(ws, "a.md"), "on a");
		await comment(path.join(ws, "b.md"), "$(echo INJECTED)");
		const next = await poll({
			scope: "workspace",
			path: ws,
			since: first.cursor,
		});
		expect(next.events.map((e) => [e.text, e.path])).toEqual([
			["on a", path.join(ws, "a.md")],
			["$(echo INJECTED)", path.join(ws, "b.md")],
		]);
		const again = await poll({
			scope: "workspace",
			path: ws,
			since: next.cursor,
		});
		expect(again.events).toEqual([]);
	});

	it("registers a subscriber (badge) with its scope while polling", async () => {
		await poll({ scope: "file", name: "Claude" }, ctx(path.join(ws, "a.md")));
		const subs = await listLiveSubscribers(appData);
		expect(subs.map((s) => [s.name, s.scope])).toEqual([
			["Claude", { kind: "file", path: path.join(ws, "a.md") }],
		]);
		// Polling again refreshes, never duplicates.
		await poll({ scope: "file", name: "Claude" }, ctx(path.join(ws, "a.md")));
		expect(await listLiveSubscribers(appData)).toHaveLength(1);
	});

	it("open scope follows what is open", async () => {
		await writeOpenDocs(appData, [path.join(ws, "b.md")]);
		const first = await poll({ scope: "open" });
		await comment(path.join(ws, "a.md"), "closed doc");
		await comment(path.join(ws, "b.md"), "open doc");
		const next = await poll({ scope: "open", since: first.cursor });
		expect(next.events.map((e) => e.text)).toEqual(["open doc"]);
	});

	it("rejects an unknown scope", async () => {
		const result = await WATCH_EVENTS_TOOL.execute({ scope: "all" }, ctx());
		expect(result.isError).toBe(true);
	});
});

describe("recordAgentPresence", () => {
	it("a tool call on a note shows the agent there for PRESENCE_MS, not just 35s", async () => {
		const doc = path.join(ws, "a.md");
		const t0 = new Date();
		await recordAgentPresence(PROPOSE_EDIT_TOOL, {}, ctx(doc), t0);
		await recordAgentPresence(PROPOSE_EDIT_TOOL, { path: doc }, ctx(), t0);
		const at = (ms: number) => new Date(t0.getTime() + ms);
		const live = await listLiveSubscribers(
			appData,
			at(STALE_AFTER_MS + 60_000),
		);
		expect(live).toHaveLength(1); // same note: one badge, refreshed
		expect(live[0].scope).toEqual({ kind: "file", path: doc });
		expect(await listLiveSubscribers(appData, at(PRESENCE_MS + 1_000))).toEqual(
			[],
		);
	});

	it("records the calling agent's herdr pane, so Send can type into it", async () => {
		const doc = path.join(ws, "a.md");
		await recordAgentPresence(
			PROPOSE_EDIT_TOOL,
			{ path: doc },
			{
				...ctx(),
				callerPane: async () => "w1:pNB",
			},
		);
		const [live] = await listLiveSubscribers(appData);
		expect(live.meta).toEqual({ herdrPaneId: "w1:pNB" });
	});

	it("watch_events also records the pane unless the agent passed its own meta", async () => {
		const doc = path.join(ws, "a.md");
		await WATCH_EVENTS_TOOL.execute(
			{ scope: "file", path: doc },
			{ ...ctx(), callerPane: async () => "w1:pNB" },
		);
		await WATCH_EVENTS_TOOL.execute(
			{
				scope: "file",
				path: doc,
				name: "Other",
				meta: { herdrPaneId: "w9:p1" },
			},
			{ ...ctx(), callerPane: async () => "w1:pNB" },
		);
		const panes = (await listLiveSubscribers(appData))
			.map((s) => s.meta?.herdrPaneId)
			.sort();
		expect(panes).toEqual(["w1:pNB", "w9:p1"]);
	});

	it("skips watch_events, tools without a path, and calls with no note", async () => {
		await recordAgentPresence(
			WATCH_EVENTS_TOOL,
			{ path: path.join(ws, "a.md") },
			ctx(),
		);
		await recordAgentPresence(
			{ name: "x", inputSchema: { type: "object", properties: {} } },
			{},
			ctx(path.join(ws, "a.md")),
		);
		await recordAgentPresence(PROPOSE_EDIT_TOOL, {}, ctx(null));
		expect(await listLiveSubscribers(appData)).toEqual([]);
	});
});

describe("watch_scope", () => {
	function scopeCtx(pane: string | null) {
		const service = createScopeWatchService({
			appDataDir: appData,
			workspaces: () => [ws],
			deliver: async () => "ok",
			emitDocChanged: async () => {},
			listLive: async () => [],
		});
		return {
			service,
			c: { ...ctx(), scopeWatches: service, callerPane: async () => pane },
		};
	}

	it("records folder and view watches with the caller's pane and actor id", async () => {
		await fs.mkdir(path.join(ws, "notes"));
		await writeViewIndex(appData, ws, [{ id: "v1", name: "Review" }]);
		const { service, c } = scopeCtx("w1:p3");
		const folder = await WATCH_SCOPE_TOOL.execute(
			{ scope: "folder", target: "notes", name: "Claude" },
			c,
		);
		expect(folder.isError).toBeFalsy();
		const view = await WATCH_SCOPE_TOOL.execute(
			{ scope: "view", target: "review" },
			c,
		);
		expect(view.isError).toBeFalsy();
		const all = await service.list();
		expect(all.map((w) => w.target)).toEqual([
			{ kind: "folder", path: path.join(ws, "notes") },
			{ kind: "view", viewId: "v1", viewName: "Review" },
		]);
		expect(all[0].agent).toMatchObject({ herdrPaneId: "w1:p3", actorId: "t" });
		const off = await WATCH_SCOPE_TOOL.execute(
			{ action: "unwatch", id: all[0].id },
			c,
		);
		expect(off.isError).toBeFalsy();
		expect(await service.list()).toHaveLength(1);
	});

	it("refuses without a pane, and an unknown view", async () => {
		const { c } = scopeCtx(null);
		expect(
			(await WATCH_SCOPE_TOOL.execute({ scope: "folder", target: "." }, c))
				.isError,
		).toBe(true);
		const { c: c2 } = scopeCtx("p");
		expect(
			(await WATCH_SCOPE_TOOL.execute({ scope: "view", target: "Nope" }, c2))
				.isError,
		).toBe(true);
	});
});
