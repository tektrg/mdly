import { describe, expect, it } from "vitest";
import {
	backoffMs,
	INITIAL_SYNC,
	nextAction,
	type SyncEvent,
	type SyncState,
	syncBanner,
	syncReducer,
} from "../src/syncMachine.js";

const run = (events: SyncEvent[], from: SyncState = INITIAL_SYNC) =>
	events.reduce(syncReducer, from);

describe("sync state machine", () => {
	it("start → fetch → fresh; socket makes it live", () => {
		const s = run([{ type: "start" }]);
		expect(nextAction(s)).toEqual({ kind: "fetch" });
		const fresh = run(
			[
				{ type: "succeeded", at: 10 },
				{ type: "socket", open: true },
			],
			s,
		);
		expect(fresh).toEqual({ status: "fresh", lastSyncedAt: 10, live: true });
	});

	it("failure waits with growing backoff, then retries", () => {
		const s1 = run([{ type: "start" }, { type: "failed", at: 0, error: "x" }]);
		expect(nextAction(s1)).toEqual({ kind: "wait", untilMs: 1000 });
		const s2 = run(
			[{ type: "retryDue" }, { type: "failed", at: 0, error: "x" }],
			s1,
		);
		expect(nextAction(s2)).toEqual({ kind: "wait", untilMs: 2000 });
		expect(backoffMs(50)).toBe(60_000);
	});

	it("single-flight: a change during a fetch queues exactly one more pass, never a parallel one", () => {
		const s = run([{ type: "start" }]);
		const queued = run([{ type: "changed" }, { type: "changed" }], s);
		expect(queued).toMatchObject({ status: "syncing", again: true });
		expect(run([{ type: "start" }], s)).toBe(s);
		const after = run([{ type: "succeeded", at: 7 }], queued);
		expect(after).toMatchObject({
			status: "syncing",
			again: false,
			lastSyncedAt: 7,
		});
		expect(run([{ type: "succeeded", at: 8 }], after).status).toBe("fresh");
	});

	it("offline holds until online, then syncs; stale results are ignored", () => {
		const off = run([{ type: "start" }, { type: "network", online: false }]);
		expect(off.status).toBe("offline");
		expect(run([{ type: "succeeded", at: 5 }], off)).toBe(off);
		expect(run([{ type: "changed" }], off)).toBe(off);
		expect(run([{ type: "network", online: true }], off).status).toBe(
			"syncing",
		);
	});

	it("401 signs out and 403 marks removed — both terminal", () => {
		const out = run([{ type: "start" }, { type: "unauthorized" }]);
		expect(
			run([{ type: "network", online: true }, { type: "start" }], out),
		).toBe(out);
		expect(run([{ type: "start" }, { type: "forbidden" }]).status).toBe(
			"removed",
		);
	});

	it("banner explains offline / retrying / stale", () => {
		const now = 10 * 60_000;
		expect(
			syncBanner({ status: "offline", lastSyncedAt: now - 120_000 }, now)?.text,
		).toContain("2m ago");
		expect(
			syncBanner({ status: "fresh", lastSyncedAt: now, live: false }, now),
		).toBeNull();
		expect(
			syncBanner({ status: "fresh", lastSyncedAt: 0, live: false }, now)?.tone,
		).toBe("park");
		expect(
			syncBanner({ status: "fresh", lastSyncedAt: 0, live: true }, now),
		).toBeNull();
	});
});
