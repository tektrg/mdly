import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
	eventsPath,
	readHookEvents,
	readOpenDocs,
	readSentCursor,
	registerSubscriber,
	rememberSubscriber,
	type Subscriber,
	unsentComments,
} from "@mdly/agent-hook";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	agentForDoc,
	agentPointer,
	createOpenDocsTracker,
	emitDecision,
	emitHookEvent,
	listPendingProposals,
	listWatchers,
	pendingComments,
	proposeEdit,
	resolveHookTarget,
	sendEditsToAgent,
	specValue,
	webhookConfigPath,
} from "./agentHookWiring";

let root: string;
beforeEach(async () => {
	root = await fs.realpath(
		await fs.mkdtemp(path.join(os.tmpdir(), "hook-wiring-")),
	);
});
afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

describe("agent hook wiring", () => {
	it("send edits: word diff vs last-seen, then nothing on a second send", async () => {
		const target = resolveHookTarget(path.join(root, "n", "a.md"), [root]);
		expect(target.doc).toBe(path.join("n", "a.md"));
		expect(await sendEditsToAgent(target, "the quick fox")).toEqual({
			status: "sent",
			changes: 1,
			comments: 0,
			webhook: { status: "none" },
		});
		expect(await sendEditsToAgent(target, "the slow fox")).toEqual({
			status: "sent",
			changes: 1,
			comments: 0,
			webhook: { status: "none" },
		});
		expect(await sendEditsToAgent(target, "the slow fox")).toEqual({
			status: "unchanged",
		});
		const events = await readHookEvents(root, target.doc);
		expect(events.map((e) => e.diff)).toEqual([
			"{+the quick fox+}",
			"the [-quick-]{+slow+} fox",
		]);
	});

	it("proposals stay pending until accepted/rejected", async () => {
		const target = resolveHookTarget(path.join(root, "a.md"), [root]);
		const p = await proposeEdit(target, {
			find: "a",
			replace: "b",
			author: "AI agent",
		});
		expect(
			(await listPendingProposals(target)).map((x) => x.proposalId),
		).toEqual([p.proposalId]);
		await emitHookEvent(target, "suggestion.accepted", "user", {
			proposalId: p.proposalId,
		});
		expect(await listPendingProposals(target)).toEqual([]);
		await expect(
			proposeEdit(target, { find: "", replace: "x", author: "a" }),
		).rejects.toThrow();
	});

	it("refuses paths outside granted roots", () => {
		expect(() => resolveHookTarget("/elsewhere/a.md", [root])).toThrow(
			/granted/,
		);
	});

	it("rejects a find that matches several places unless an occurrence is given", async () => {
		await fs.writeFile(path.join(root, "d.md"), "the cat\n\nthe cat sat\n");
		const target = resolveHookTarget(path.join(root, "d.md"), [root]);
		await expect(
			proposeEdit(target, { find: "the cat", replace: "a dog", author: "a" }),
		).rejects.toThrow(/2 places.*occurrence/);
		await expect(
			proposeEdit(target, {
				find: "the cat",
				replace: "a dog",
				author: "a",
				occurrence: 3,
			}),
		).rejects.toThrow(/only 2/);
		const ok = await proposeEdit(target, {
			find: "the cat",
			replace: "a dog",
			author: "a",
			occurrence: 2,
		});
		expect(ok.occurrence).toBe(2);
		expect((await listPendingProposals(target))[0].occurrence).toBe(2);
		await expect(
			proposeEdit(target, {
				find: "cat sat",
				replace: "dog sat",
				author: "a",
				occurrence: 0,
			}),
		).rejects.toThrow(/occurrence/);
	});

	it("records all / some / none accepted as distinct outcomes with counts", async () => {
		const target = resolveHookTarget(path.join(root, "o.md"), [root]);
		await emitDecision(target, {
			proposalId: "a",
			source: "agent",
			accepted: 3,
			rejected: 0,
		});
		await emitDecision(target, {
			proposalId: "b",
			source: "agent",
			accepted: 1,
			rejected: 2,
		});
		await emitDecision(target, {
			proposalId: "c",
			source: "agent",
			accepted: 0,
			rejected: 2,
		});
		const events = await readHookEvents(root, target.doc);
		expect(
			events.map((e) => [e.type, e.acceptedChanges, e.rejectedChanges]),
		).toEqual([
			["suggestion.accepted", 3, 0],
			["suggestion.partially_accepted", 1, 2],
			["suggestion.rejected", 0, 2],
		]);
	});

	it("a standalone file (no .mdly above it) streams to app data, not next to the file", async () => {
		const appData = path.join(root, "appdata");
		const loose = path.join(root, "loose", "n.md");
		const target = resolveHookTarget(loose, [path.dirname(loose)], appData);
		expect(target.workspaceRoot.startsWith(appData)).toBe(true);
		expect(target.path).toBe(loose);
		await emitHookEvent(target, "comment.added", "user", { text: "x" });
		await expect(fs.stat(path.join(root, "loose", ".mdly"))).rejects.toThrow();
		// A doc inside a workspace keeps its workspace stream.
		await fs.mkdir(path.join(root, "ws", ".mdly"), { recursive: true });
		const inWs = resolveHookTarget(
			path.join(root, "ws", "a.md"),
			[root],
			appData,
		);
		expect(inWs).toMatchObject({
			workspaceRoot: path.join(root, "ws"),
			doc: "a.md",
		});
	});

	it("badge: watchers whose scope covers the doc (file, workspace, open)", async () => {
		const appData = path.join(root, "appdata");
		await fs.mkdir(path.join(root, "ws", ".mdly"), { recursive: true });
		const a = path.join(root, "ws", "a.md");
		const b = path.join(root, "b.md");
		await registerSubscriber(appData, {
			scope: { kind: "workspace", root: path.join(root, "ws") },
			name: "W",
			machine: "m",
		});
		await registerSubscriber(appData, {
			scope: { kind: "open" },
			name: "O",
			machine: "m",
		});
		const tracker = createOpenDocsTracker(appData);
		await tracker.open(1, b);
		const names = async (doc: string) =>
			(
				await listWatchers(
					resolveHookTarget(doc, [root], appData),
					appData,
					tracker.list(),
				)
			)
				.map((w) => w.name)
				.sort();
		expect(await names(a)).toEqual(["W"]);
		expect(await names(b)).toEqual(["O"]);
		await tracker.closeOwner(1);
		expect(await names(b)).toEqual([]);
	});

	it("open docs: published per window, a doc open twice stays open until both close", async () => {
		const appData = path.join(root, "appdata");
		const tracker = createOpenDocsTracker(appData);
		const a = path.join(root, "a.md");
		await tracker.open(1, a);
		await tracker.open(2, a);
		await tracker.close(1, a);
		expect(await readOpenDocs(appData)).toEqual([a]);
		await tracker.closeOwner(2);
		expect(await readOpenDocs(appData)).toEqual([]);
	});
});

function fakeSub(over: Partial<Subscriber>): Subscriber {
	return {
		id: "x",
		scope: { kind: "open" },
		name: "Claude",
		machine: "oracle",
		host: "elsewhere",
		pid: 1,
		startedAt: "2026-01-01T00:00:00Z",
		heartbeatAt: "2026-01-01T00:00:00Z",
		...over,
	};
}

describe("agent for doc (remembered)", () => {
	it("falls back to the most recent remembered agent covering the doc", async () => {
		const appData = path.join(root, "appdata");
		const doc = path.join(root, "a.md");
		const target = resolveHookTarget(doc, [root]);
		expect((await agentForDoc(target, appData, [])).agent).toBeNull();
		await rememberSubscriber(
			appData,
			fakeSub({ machine: "old", scope: { kind: "file", path: doc } }),
		);
		await rememberSubscriber(
			appData,
			fakeSub({
				machine: "newer",
				heartbeatAt: "2026-02-01T00:00:00Z",
				scope: { kind: "workspace", root },
			}),
		);
		await rememberSubscriber(
			appData,
			fakeSub({
				machine: "newest-but-elsewhere",
				heartbeatAt: "2026-03-01T00:00:00Z",
				scope: { kind: "file", path: path.join(root, "b.md") },
			}),
		);
		// open scope covers only while the doc is open
		await rememberSubscriber(
			appData,
			fakeSub({ machine: "open", heartbeatAt: "2026-04-01T00:00:00Z" }),
		);
		let found = await agentForDoc(target, appData, []);
		expect(found.watchers).toEqual([]);
		expect(found.agent).toMatchObject({
			live: false,
			subscriber: { machine: "newer" },
		});
		found = await agentForDoc(target, appData, [doc]);
		expect(found.agent?.subscriber.machine).toBe("open");
	});

	it("a live watcher wins over remembered ones", async () => {
		const appData = path.join(root, "appdata");
		const doc = path.join(root, "a.md");
		const target = resolveHookTarget(doc, [root]);
		await registerSubscriber(appData, {
			scope: { kind: "file", path: doc },
			name: "Claude",
			machine: "live",
		});
		const found = await agentForDoc(target, appData, []);
		expect(found.agent).toMatchObject({
			live: true,
			subscriber: { machine: "live" },
		});
	});
});

describe("spec event helpers", () => {
	it("specValue keeps id-charset values, nulls free text", () => {
		expect(specValue("changes-requested")).toBe("changes-requested");
		expect(specValue("two words")).toBeNull();
		expect(specValue("$(echo INJECTED)")).toBeNull();
		expect(specValue(null)).toBeNull();
	});

	it("agentPointer: herdr pane (+ ssh host) from meta, hostile values dropped", () => {
		const sub = (meta?: Record<string, string>) => fakeSub({ meta });
		expect(agentPointer(sub({ herdrPaneId: "w2:p1" }))).toEqual({
			herdrPane: "w2:p1",
		});
		expect(
			agentPointer(sub({ herdrPaneId: "w2:p1", sshHost: "oracle" })),
		).toEqual({
			herdrPane: "w2:p1",
			host: "oracle",
		});
		expect(
			agentPointer(sub({ herdrPaneId: "w2:p1", sshHost: "-oProxyCommand=x" })),
		).toEqual({
			herdrPane: "w2:p1",
		});
		expect(agentPointer(sub({ herdrPaneId: "a b" }))).toBeUndefined();
		expect(agentPointer(sub())).toBeUndefined();
		expect(agentPointer(null)).toBeUndefined();
	});
});

describe("send edits webhook", () => {
	async function setup(config?: object) {
		const appData = path.join(root, "appdata");
		const doc = path.join(root, "a.md");
		await fs.mkdir(path.dirname(webhookConfigPath(appData)), {
			recursive: true,
		});
		if (config)
			await fs.writeFile(webhookConfigPath(appData), JSON.stringify(config));
		return { appData, doc, target: resolveHookTarget(doc, [root]) };
	}

	it("posts a spec doc.sent event with the bearer token (real http server)", async () => {
		const received: { auth?: string; body: string }[] = [];
		const server = http.createServer((req, res) => {
			let body = "";
			req.on("data", (c) => {
				body += c;
			});
			req.on("end", () => {
				received.push({ auth: req.headers.authorization, body });
				res.writeHead(204).end();
			});
		});
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
		const port = (server.address() as { port: number }).port;
		try {
			const { appData, doc, target } = await setup({
				url: `http://127.0.0.1:${port}/hook`,
				token: "s3cret",
			});
			await rememberSubscriber(
				appData,
				fakeSub({
					scope: { kind: "file", path: doc },
					meta: { herdrPaneId: "w2:p1", sshHost: "oracle" },
				}),
			);
			const result = await sendEditsToAgent(target, "hello world", {
				appDataDir: appData,
			});
			expect(result).toEqual({
				status: "sent",
				changes: 1,
				comments: 0,
				webhook: { status: "delivered", httpStatus: 204 },
				listener: "pane",
			});
			expect(received).toHaveLength(1);
			expect(received[0].auth).toBe("Bearer s3cret");
			const payload = JSON.parse(received[0].body);
			const [event] = await readHookEvents(root, target.doc);
			const eventsFile = eventsPath(root, target.doc);
			expect(payload).toEqual({
				event: "doc.sent",
				v: 1,
				app: "mdly",
				eventId: event.id,
				occurredAt: event.at,
				item: { id: path.basename(eventsFile, ".events.jsonl"), tags: [] },
				sent: { changes: 1, comments: 0, eventIds: [event.id] },
				paths: { document: doc, events: eventsFile },
				agent: { herdrPane: "w2:p1", host: "oracle" },
			});
			expect(payload.item.id).toMatch(/^[A-Za-z0-9._/:-]{1,128}$/);
			expect(payload.diff).toBeUndefined();
			// unchanged: no event, no post
			await sendEditsToAgent(target, "hello world", { appDataDir: appData });
			expect(received).toHaveLength(1);
		} finally {
			await new Promise((r) => server.close(r));
		}
	});

	it("webhook accepted but no agent pane and nobody watching: reports no listener (the silent 'sent' bug)", async () => {
		const { appData, doc, target } = await setup({ url: "http://sink/hook" });
		// An MCP agent that looked once (no herdr pane): agent-relay has no one to type into.
		await rememberSubscriber(
			appData,
			fakeSub({ scope: { kind: "file", path: doc }, meta: {} }),
		);
		const result = await sendEditsToAgent(target, "hello world", {
			appDataDir: appData,
			fetchImpl: (async () =>
				new Response(null, { status: 200 })) as typeof fetch,
		});
		expect(result).toMatchObject({
			status: "sent",
			webhook: { status: "delivered" },
			listener: "none",
		});
	});

	it("remembered pane that is gone: no pointer sent, reports no listener", async () => {
		const { appData, doc, target } = await setup({ url: "http://sink/hook" });
		await rememberSubscriber(
			appData,
			fakeSub({
				scope: { kind: "file", path: doc },
				meta: { herdrPaneId: "w1:pGONE" },
			}),
		);
		let body = "";
		const result = await sendEditsToAgent(target, "hello world", {
			appDataDir: appData,
			paneExists: async (pane) => pane !== "w1:pGONE",
			fetchImpl: (async (_u: string, init: RequestInit) => {
				body = String(init.body);
				return new Response(null, { status: 200 });
			}) as typeof fetch,
		});
		expect(JSON.parse(body).agent).toBeUndefined();
		expect(result).toMatchObject({ listener: "none" });
	});

	it("no webhook.json: no post, status none", async () => {
		const { appData, target } = await setup();
		let calls = 0;
		const result = await sendEditsToAgent(target, "x", {
			appDataDir: appData,
			fetchImpl: (async () => {
				calls++;
				return new Response(null);
			}) as unknown as typeof fetch,
		});
		expect(result).toMatchObject({
			status: "sent",
			webhook: { status: "none" },
		});
		expect(calls).toBe(0);
	});

	it("failure or timeout never throws and the event is still recorded", async () => {
		const { appData, target } = await setup({ url: "http://127.0.0.1:1/x" });
		const hang = ((_url: string, init: RequestInit) =>
			new Promise((_resolve, reject) => {
				init.signal?.addEventListener("abort", () =>
					reject(new Error("timed out")),
				);
			})) as unknown as typeof fetch;
		const result = await sendEditsToAgent(target, "a b", {
			appDataDir: appData,
			fetchImpl: hang,
			timeoutMs: 50,
		});
		expect(result).toMatchObject({
			status: "sent",
			webhook: { status: "failed" },
		});
		const failing = (async () =>
			new Response("no", { status: 500 })) as unknown as typeof fetch;
		expect(
			await sendEditsToAgent(target, "a b c", {
				appDataDir: appData,
				fetchImpl: failing,
			}),
		).toMatchObject({ webhook: { status: "failed", error: "HTTP 500" } });
		expect(await readHookEvents(root, target.doc)).toHaveLength(2);
	});
});

describe("send to agent: comments", () => {
	async function comment(
		target: ReturnType<typeof resolveHookTarget>,
		text: string,
	) {
		return emitHookEvent(target, "comment.added", "user", { text });
	}

	it("comments only: no doc.edited, counts comments, then unchanged", async () => {
		const target = resolveHookTarget(path.join(root, "a.md"), [root]);
		await sendEditsToAgent(target, "base");
		const c1 = await comment(target, "one");
		await emitHookEvent(target, "comment.replied", "agent", { text: "bot" });
		const c2 = await emitHookEvent(target, "comment.replied", "user", {
			text: "two",
		});
		expect(await pendingComments(target)).toHaveLength(2);
		expect(await sendEditsToAgent(target, "base")).toEqual({
			status: "sent",
			changes: 0,
			comments: 2,
			webhook: { status: "none" },
		});
		const events = await readHookEvents(root, target.doc);
		expect(events.filter((e) => e.type === "doc.edited")).toHaveLength(1);
		expect(await readSentCursor(root, target.doc)).toEqual({
			eventId: c2.id,
			at: c2.at,
		});
		expect(c1.id).not.toBe(c2.id);
		expect(await sendEditsToAgent(target, "base")).toEqual({
			status: "unchanged",
		});
		expect(await pendingComments(target)).toEqual([]);
	});

	it("edits + comments in one send, doc.sent lists both ids", async () => {
		const appData = path.join(root, "appdata");
		await fs.mkdir(path.dirname(webhookConfigPath(appData)), {
			recursive: true,
		});
		await fs.writeFile(
			webhookConfigPath(appData),
			JSON.stringify({ url: "http://hook" }),
		);
		const bodies: Record<string, unknown>[] = [];
		const fetchImpl = (async (_u: string, init: RequestInit) => {
			bodies.push(JSON.parse(String(init.body)));
			return new Response(null, { status: 200 });
		}) as unknown as typeof fetch;
		const target = resolveHookTarget(path.join(root, "a.md"), [root]);
		const c = await comment(target, "fix this");
		const result = await sendEditsToAgent(target, "new text here", {
			appDataDir: appData,
			fetchImpl,
		});
		expect(result).toMatchObject({ status: "sent", changes: 1, comments: 1 });
		const edited = (await readHookEvents(root, target.doc)).find(
			(e) => e.type === "doc.edited",
		);
		expect(bodies[0]).toMatchObject({
			event: "doc.sent",
			app: "mdly",
			eventId: c.id,
			sent: { changes: 1, comments: 1, eventIds: [edited?.id, c.id] },
		});
		expect(bodies[0]).not.toHaveProperty("agent");
		expect(JSON.stringify(bodies[0])).not.toContain("fix this");
		// cursor advanced past both: nothing new, no second post
		expect(
			await sendEditsToAgent(target, "new text here", {
				appDataDir: appData,
				fetchImpl,
			}),
		).toEqual({ status: "unchanged" });
		expect(bodies).toHaveLength(1);
	});

	it("nothing new at all: unchanged", async () => {
		const target = resolveHookTarget(path.join(root, "a.md"), [root]);
		expect(await sendEditsToAgent(target, "")).toEqual({ status: "unchanged" });
	});

	it("cursor rotated out of the file: falls back to its time", () => {
		const ev = (id: string, at: string) =>
			({
				v: 1,
				id,
				type: "comment.added",
				at,
				doc: "a.md",
				origin: "user",
			}) as const;
		const events = [
			ev("a", "2026-01-01T00:00:01Z"),
			ev("b", "2026-01-01T00:00:03Z"),
		];
		expect(
			unsentComments(events, {
				eventId: "gone",
				at: "2026-01-01T00:00:02Z",
			}).map((e) => e.id),
		).toEqual(["b"]);
		expect(unsentComments(events, null, "2026-01-01T00:00:02Z")).toHaveLength(
			1,
		);
		expect(unsentComments(events, null)).toHaveLength(2);
	});
});
