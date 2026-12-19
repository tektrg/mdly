import { describe, expect, it, vi } from "vitest";
import type { SyncBackend } from "./backend.js";
import { contentHash, type FileSystem, type LocalFile } from "./fs.js";
import {
	isPushableSidecarPath,
	isSidecarPath,
	isSyncedSidecarPath,
	SYNCED_HUBBLE_FILES,
	THEME_FILE_PATH,
} from "./sidecarScope.js";
import { executeSidecars, planSidecars } from "./sync.js";
import type { RemoteFile, SyncResult } from "./types.js";

const THEME = ".hubble/theme.json";
const text = '{"version":1,"light":{"accent":"#336699"}}';

async function local(content: string): Promise<LocalFile> {
	return {
		relativePath: THEME,
		content,
		hash: await contentHash(content),
	};
}
const fsWith = (files: LocalFile[]) =>
	({
		async listSidecarFiles() {
			return files;
		},
	}) as unknown as FileSystem;
async function remote(content: string, deleted = false): Promise<RemoteFile> {
	return {
		_id: "r",
		path: THEME,
		contentHash: await contentHash(content),
		content,
		updatedAt: 1,
		deviceId: "d",
		deleted,
	};
}

describe(".hubble/theme.json sync scope", () => {
	it("is an exact-path synced, pushable sidecar", () => {
		expect(THEME_FILE_PATH).toBe(THEME);
		expect(SYNCED_HUBBLE_FILES).toContain(THEME);
		expect(isSyncedSidecarPath(THEME)).toBe(true);
		expect(isSidecarPath(THEME)).toBe(true);
		expect(isPushableSidecarPath(THEME)).toBe(true);
		expect(isSyncedSidecarPath(".hubble/theme.json.bak")).toBe(false);
		expect(isSyncedSidecarPath("sub/.hubble/theme.json")).toBe(false);
		expect(isSyncedSidecarPath(".hubble/theme.json.corrupt-1")).toBe(false);
	});
});

describe("planSidecars: theme.json", () => {
	it("pushes a new local theme", async () => {
		const ops = await planSidecars(fsWith([await local(text)]), "/ws", [], {});
		expect(ops.toPush.map((o) => o.path)).toEqual([THEME]);
	});

	it("a fresh Mac (no baseline) pulls the server's theme", async () => {
		const ops = await planSidecars(fsWith([]), "/ws", [await remote(text)], {});
		expect(ops.toPull.map((o) => o.path)).toEqual([THEME]);
		expect(ops.toDelete ?? []).toEqual([]);
	});

	it("the Mac's copy wins when both sides changed", async () => {
		const mine = '{"version":1,"light":{"accent":"#aa0000"}}';
		const ops = await planSidecars(
			fsWith([await local(mine)]),
			"/ws",
			[await remote(text)],
			{ [THEME]: { hash: "older", lastSyncedAt: 0 } },
		);
		expect(ops.merged).toHaveLength(1);
		expect(ops.merged[0]?.content).toBe(mine);
	});

	it("deleted on the Mac after a sync: plans a remote delete, not a re-pull", async () => {
		const row = await remote(text);
		const ops = await planSidecars(fsWith([]), "/ws", [row], {
			[THEME]: { hash: row.contentHash, lastSyncedAt: 0 },
		});
		expect(ops.toDelete).toEqual([THEME]);
		expect(ops.toPull).toEqual([]);
	});

	it("missing locally but the server changed since: pulls (never deletes unseen content)", async () => {
		const row = await remote(text);
		const ops = await planSidecars(fsWith([]), "/ws", [row], {
			[THEME]: { hash: "something-else", lastSyncedAt: 0 },
		});
		expect(ops.toDelete ?? []).toEqual([]);
		expect(ops.toPull).toHaveLength(1);
	});

	it("recreated after a delete (tombstone, no baseline) pushes again", async () => {
		const ops = await planSidecars(
			fsWith([await local(text)]),
			"/ws",
			[await remote("", true)],
			{},
		);
		expect(ops.toPush.map((o) => o.path)).toEqual([THEME]);
	});

	it("tombstone + local copy still in the baseline: left alone (no resurrect ping-pong)", async () => {
		const l = await local(text);
		const ops = await planSidecars(
			fsWith([l]),
			"/ws",
			[await remote("", true)],
			{ [THEME]: { hash: l.hash, lastSyncedAt: 0 } },
		);
		expect(ops.toPush).toEqual([]);
	});

	it("other sidecars keep never-delete: a missing views.json is re-pulled", async () => {
		const row = { ...(await remote("{}")), path: ".hubble/views.json" };
		const ops = await planSidecars(fsWith([]), "/ws", [row], {
			".hubble/views.json": { hash: row.contentHash, lastSyncedAt: 0 },
		});
		expect(ops.toDelete ?? []).toEqual([]);
		expect(ops.toPull).toHaveLength(1);
	});
});

describe("executeSidecars: theme delete", () => {
	const run = async (softDelete: () => Promise<void>) => {
		const backend = {
			softDeleteFile: vi.fn(softDelete),
		} as unknown as SyncBackend;
		const nextSidecars = { [THEME]: { hash: "h", lastSyncedAt: 0 } };
		const result = {
			failedFiles: [],
			sidecarsPushed: 0,
		} as unknown as SyncResult;
		await executeSidecars(
			{ toPush: [], toPull: [], merged: [], toDelete: [THEME] },
			{
				backend,
				fs: {} as FileSystem,
				workspacePath: "/ws",
				workspaceId: "w",
				deviceId: "d",
				now: 1,
				remoteByPath: new Map(),
				nextSidecars,
				result,
				tick: () => {},
			},
		);
		return { backend, nextSidecars, result };
	};

	it("soft-deletes remotely and drops the baseline", async () => {
		const { backend, nextSidecars } = await run(async () => {});
		expect(backend.softDeleteFile).toHaveBeenCalledWith({
			workspaceId: "w",
			path: THEME,
			deviceId: "d",
		});
		expect(nextSidecars[THEME]).toBeUndefined();
	});

	it("a failed delete is reported and retried next run (baseline kept)", async () => {
		const { nextSidecars, result } = await run(async () => {
			throw new Error("boom");
		});
		expect(nextSidecars[THEME]).toBeDefined();
		expect(result.failedFiles).toHaveLength(1);
	});
});
