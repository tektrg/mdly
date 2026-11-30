import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	heartbeatSubscriber,
	listLiveSubscribers,
	listRememberedSubscribers,
	mostRecent,
	registerSubscriber,
	rememberedDir,
	upsertSubscriber,
} from "./subscribers.js";

let appData: string;
beforeEach(async () => {
	appData = await fs.mkdtemp(path.join(os.tmpdir(), "remembered-"));
});
afterEach(async () => {
	await fs.rm(appData, { recursive: true, force: true });
});

const scope = { kind: "file", path: "/w/a.md" } as const;

describe("remembered agents", () => {
	it("survive the subscriber dying and being pruned, meta included", async () => {
		await registerSubscriber(appData, {
			scope,
			name: "Claude",
			machine: "oracle",
			meta: { herdrPaneId: "w2:p1" },
		});
		const later = new Date(Date.now() + 10 * 60_000);
		expect(await listLiveSubscribers(appData, later)).toEqual([]);
		const remembered = await listRememberedSubscribers(appData);
		expect(remembered).toHaveLength(1);
		expect(remembered[0]).toMatchObject({
			name: "Claude",
			machine: "oracle",
			meta: { herdrPaneId: "w2:p1" },
		});
	});

	it("keeps one entry per (name, machine, scope), refreshed by heartbeat/upsert", async () => {
		const a = await registerSubscriber(appData, {
			scope,
			name: "Claude",
			machine: "oracle",
		});
		await registerSubscriber(appData, {
			scope,
			name: "Claude",
			machine: "oracle",
		});
		const beat = new Date(Date.now() + 60_000);
		await heartbeatSubscriber(appData, a, beat);
		await registerSubscriber(appData, {
			scope,
			name: "Claude",
			machine: "air",
		});
		await upsertSubscriber(appData, {
			...a,
			id: "mcp-x",
			scope: { kind: "open" },
		});
		expect(await fs.readdir(rememberedDir(appData))).toHaveLength(3);
		const oracle = (await listRememberedSubscribers(appData)).find(
			(s) => s.machine === "oracle" && s.scope.kind === "file",
		);
		expect(oracle?.heartbeatAt).toBe(beat.toISOString());
		expect(oracle?.id).toBe(a.id);
	});

	it("mostRecent picks the newest heartbeat", () => {
		const subs = [
			{ id: "a", heartbeatAt: "2026-01-01T00:00:00Z" },
			{ id: "b", heartbeatAt: "2026-03-01T00:00:00Z" },
			{ id: "c", heartbeatAt: "2026-02-01T00:00:00Z" },
		];
		expect(mostRecent(subs)?.id).toBe("b");
		expect(mostRecent([])).toBeNull();
	});
});
