import { describe, expect, it } from "vitest";
import type { SyncBackend } from "./backend.js";
import {
	readSyncState,
	writeCloudSyncConfig,
	writeSyncState,
} from "./config.js";
import { contentHash, type FileSystem, type LocalFile } from "./fs.js";
import { FULL_LISTING_EVERY_MS } from "./remoteIndex.js";
import { plan, sync } from "./sync.js";
import type { RemoteFile } from "./types.js";

/**
 * Incremental fetch (sync efficiency fix 1): after the first run, sync asks
 * only for rows changed since its cursor, skips listing entirely when the
 * server version has not moved, and falls back to a full listing on every
 * safety-net trigger.
 */

const WS = "ws";

function memoryFs(seed: Record<string, string>): FileSystem & {
	files: Map<string, string>;
} {
	const files = new Map(Object.entries(seed));
	const key = (p: string) =>
		p.startsWith(`${WS}/`) ? p.slice(WS.length + 1) : p;
	return {
		files,
		async readFile(p) {
			const hit = files.get(key(p));
			if (hit === undefined) throw new Error(`ENOENT ${p}`);
			return hit;
		},
		async writeFile(p, content) {
			files.set(key(p), content);
		},
		async deleteFile(p) {
			if (!files.delete(key(p))) throw new Error(`ENOENT ${p}`);
		},
		async readFileOrNull(p) {
			return files.get(key(p)) ?? null;
		},
		async ensureDir() {},
		async listMarkdownFiles() {
			const out: LocalFile[] = [];
			for (const [relativePath, content] of [...files].sort()) {
				if (!relativePath.endsWith(".md")) continue;
				out.push({
					relativePath,
					content,
					hash: await contentHash(content),
					mtime: 1000,
					size: content.length,
				});
			}
			return out;
		},
		async readBinaryFile() {
			return new Uint8Array();
		},
		async writeBinaryFile() {},
		async listAssetFiles() {
			return [];
		},
		async listSidecarFiles() {
			return [];
		},
	};
}

/** A server double that honours `since` (updatedAt > since) and versions. */
function fakeServer(opts: { withVersion?: boolean } = {}) {
	const rows = new Map<string, RemoteFile>();
	let clock = 1_000_000;
	let version = 0;
	const calls: { since?: number }[] = [];
	const bodiesSent: string[] = [];
	const write = async (path: string, content: string, deleted = false) => {
		version++;
		rows.set(path, {
			_id: path,
			path,
			contentHash: await contentHash(content),
			content,
			updatedAt: clock++,
			deviceId: "other",
			deleted,
		});
	};
	const backend: SyncBackend = {
		async getWorkspace() {
			return WS;
		},
		async createWorkspace() {
			return WS;
		},
		async getFiles(_ws, o) {
			calls.push({ since: o?.since });
			const since = o?.since ?? -1;
			const out = [...rows.values()].filter((r) => r.updatedAt > since);
			for (const r of out) bodiesSent.push(r.path);
			return out.map((r) => ({ ...r }));
		},
		async pushFile(args) {
			version++;
			rows.set(args.path, {
				_id: args.path,
				path: args.path,
				contentHash: args.contentHash,
				content: args.content,
				updatedAt: clock++,
				deviceId: args.deviceId,
				deleted: false,
			});
		},
		async softDeleteFile(args) {
			const row = rows.get(args.path);
			if (!row) return;
			version++;
			rows.set(args.path, { ...row, deleted: true, updatedAt: clock++ });
		},
		async getAssets() {
			return [];
		},
		async pushAsset() {},
		async softDeleteAsset() {},
		async generateAssetUploadUrl() {
			return { url: "" };
		},
		async getAssetDownloadUrl() {
			return null;
		},
		...(opts.withVersion === false
			? {}
			: {
					async getVersion() {
						return version;
					},
				}),
	};
	return {
		backend,
		rows,
		calls,
		bodiesSent,
		write,
		setVersion: (v: number) => {
			version = v;
		},
		setClock: (c: number) => {
			clock = c;
		},
	};
}

async function setup(seed: Record<string, string>) {
	const fs = memoryFs(seed);
	await writeCloudSyncConfig(fs, WS, {
		provider: "cloudflare",
		deploymentUrl: "http://127.0.0.1:8787",
		workspaceId: WS,
		deviceId: "me",
		backgroundSync: true,
	});
	await writeSyncState(fs, WS, { lastSyncedAt: 0, files: {} });
	return fs;
}

describe("incremental fetch", () => {
	it("first sync lists in full; later syncs ask only since the cursor and pull just the changed body", async () => {
		const server = fakeServer();
		for (let i = 0; i < 20; i++) await server.write(`n${i}.md`, `body ${i}`);
		const fs = await setup({});
		await sync(server.backend, fs, WS);
		expect(fs.files.size).toBeGreaterThanOrEqual(20);
		expect(server.calls[0]?.since).toBeUndefined();

		server.calls.length = 0;
		server.bodiesSent.length = 0;
		await server.write("n3.md", "changed elsewhere");
		const result = await sync(server.backend, fs, WS);
		expect(result.pulled).toEqual(["n3.md"]);
		expect(fs.files.get("n3.md")).toBe("changed elsewhere");
		expect(server.calls.every((c) => c.since !== undefined)).toBe(true);
		// Only the changed row (plus the overlap window) crosses — never all 20.
		expect(server.bodiesSent.length).toBeLessThan(20 * 2);
	});

	it("skips listing entirely when the server version has not moved", async () => {
		const server = fakeServer();
		await server.write("a.md", "a");
		const fs = await setup({});
		await sync(server.backend, fs, WS);
		server.calls.length = 0;
		const result = await sync(server.backend, fs, WS);
		expect(server.calls).toEqual([]);
		expect(result.pulled).toEqual([]);
		expect(result.pushed).toEqual([]);
	});

	it("a local edit pushes without listing unchanged remote bodies", async () => {
		const server = fakeServer();
		for (let i = 0; i < 10; i++) await server.write(`n${i}.md`, `body ${i}`);
		const fs = await setup({});
		await sync(server.backend, fs, WS);
		server.bodiesSent.length = 0;
		fs.files.set("n1.md", "edited here");
		fs.files.set("new.md", "brand new");
		const result = await sync(server.backend, fs, WS);
		expect(result.pushed.sort()).toEqual(["n1.md", "new.md"]);
		// No unchanged note is re-pushed or re-pulled.
		expect(result.pulled).toEqual([]);
		expect(server.bodiesSent.filter((p) => p === "n5.md").length).toBeLessThan(
			2,
		);
	});

	it("a remote delete arrives as a tombstone in the delta", async () => {
		const server = fakeServer();
		await server.write("a.md", "a");
		await server.write("b.md", "b");
		const fs = await setup({});
		await sync(server.backend, fs, WS);
		await server.backend.softDeleteFile({
			workspaceId: WS,
			path: "a.md",
			deviceId: "other",
		});
		const result = await sync(server.backend, fs, WS);
		expect(result.deleted).toEqual(["a.md"]);
		expect(fs.files.has("a.md")).toBe(false);
		expect(fs.files.get("b.md")).toBe("b");
	});

	it("equal timestamps: a row written at the cursor's own ms is still seen", async () => {
		const server = fakeServer();
		await server.write("a.md", "a");
		const fs = await setup({});
		await sync(server.backend, fs, WS);
		const cursor = (await readSyncState(fs, WS)).remoteIndex?.fileCursor ?? 0;
		server.setClock(cursor); // same ms as the last row seen
		await server.write("same-ms.md", "tie");
		const result = await sync(server.backend, fs, WS);
		expect(result.pulled).toEqual(["same-ms.md"]);
	});

	it("server reset (version went backwards) forces a full listing and re-pushes local notes", async () => {
		const server = fakeServer();
		await server.write("a.md", "a");
		await server.write("b.md", "b");
		const fs = await setup({});
		await sync(server.backend, fs, WS);
		server.rows.clear();
		server.setVersion(0);
		server.calls.length = 0;
		const p = await plan(server.backend, fs, WS);
		expect(server.calls[0]?.since).toBeUndefined();
		// The wiped server has no rows: what the device still has is pushed.
		expect(p.toPush.map((o) => o.path).sort()).toEqual(["a.md", "b.md"]);
	});

	it("an unfinished run (or error) makes the next run list in full", async () => {
		const server = fakeServer();
		await server.write("a.md", "a");
		const fs = await setup({});
		await sync(server.backend, fs, WS);
		const state = await readSyncState(fs, WS);
		await writeSyncState(fs, WS, {
			...state,
			remoteIndex: state.remoteIndex && {
				...state.remoteIndex,
				complete: false,
			},
		});
		server.calls.length = 0;
		await plan(server.backend, fs, WS);
		expect(server.calls[0]?.since).toBeUndefined();
	});

	it("the periodic full listing runs once the last one is old", async () => {
		const server = fakeServer();
		await server.write("a.md", "a");
		const fs = await setup({});
		await sync(server.backend, fs, WS);
		const state = await readSyncState(fs, WS);
		await writeSyncState(fs, WS, {
			...state,
			remoteIndex: state.remoteIndex && {
				...state.remoteIndex,
				fullAt: Date.now() - FULL_LISTING_EVERY_MS - 1,
			},
		});
		server.calls.length = 0;
		await plan(server.backend, fs, WS);
		expect(server.calls[0]?.since).toBeUndefined();
	});

	it("an index for another workspace id is ignored (workspace recreated)", async () => {
		const server = fakeServer();
		await server.write("a.md", "a");
		const fs = await setup({});
		await sync(server.backend, fs, WS);
		const state = await readSyncState(fs, WS);
		await writeSyncState(fs, WS, {
			...state,
			remoteIndex: state.remoteIndex && {
				...state.remoteIndex,
				workspaceId: "old-id",
			},
		});
		server.calls.length = 0;
		await plan(server.backend, fs, WS);
		expect(server.calls[0]?.since).toBeUndefined();
	});

	it("a backend without getVersion (old client lib) still syncs by delta", async () => {
		const server = fakeServer({ withVersion: false });
		await server.write("a.md", "a");
		const fs = await setup({});
		await sync(server.backend, fs, WS);
		server.calls.length = 0;
		await server.write("b.md", "b");
		const result = await sync(server.backend, fs, WS);
		expect(result.pulled).toEqual(["b.md"]);
		expect(server.calls.every((c) => c.since !== undefined)).toBe(true);
	});

	it("a malformed stored index never breaks reading state", async () => {
		const fs = await setup({});
		fs.files.set(
			".hubble/state.json",
			JSON.stringify({
				lastSyncedAt: 0,
				files: {},
				remoteIndex: { bogus: "$(echo INJECTED)" },
			}),
		);
		const state = await readSyncState(fs, WS);
		expect(state.remoteIndex).toBeUndefined();
	});
});
