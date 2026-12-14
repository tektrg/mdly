import { z } from "zod/v4";
import type { SyncBackend } from "./backend.js";
import type { RemoteAsset, RemoteFile } from "./types.js";

/**
 * Incremental fetch (sync efficiency fix 1). Instead of listing the whole
 * workspace with every body on each run, the client keeps a small persisted
 * index of the server's rows (path → hash/updatedAt/deleted, no bodies) and
 * asks only for rows changed since its cursor (`GET /api/files?since=`).
 *
 * Safety nets — a full listing replaces the delta when:
 * - there is no index, or it belongs to another workspace id;
 * - the last run did not finish (`complete: false`, also after an error);
 * - the server version went BACKWARDS (workspace wiped / recreated);
 * - the last full listing is older than `FULL_LISTING_EVERY_MS`;
 * - the plan needs a body the index cannot provide (see `plan()`).
 *
 * Cursor = the highest server `updatedAt` seen in a listing, never the local
 * clock, and every delta re-reads an overlap window before it, so equal
 * timestamps and small server clock steps can never hide a row. Deletes are
 * tombstones (`deleted`) and travel in the delta like any other change.
 */

/** Delta listings re-read this much before the cursor (equal ms, clock steps). */
export const REMOTE_OVERLAP_MS = 2 * 60 * 1000;
/** A full listing runs at least this often, whatever the deltas say. */
export const FULL_LISTING_EVERY_MS = 24 * 60 * 60 * 1000;

const IndexedFileSchema = z.object({
	h: z.string(),
	u: z.number(),
	d: z.literal(1).optional(),
});
const IndexedAssetSchema = z.object({
	s: z.string(),
	h: z.string(),
	u: z.number(),
	d: z.literal(1).optional(),
});

export const RemoteIndexSchema = z.object({
	workspaceId: z.string(),
	/** Server version read BEFORE the listing that built this index. */
	version: z.number().nullable(),
	fileCursor: z.number(),
	assetCursor: z.number(),
	fullAt: z.number(),
	/** False while a run is mid-way: the next run lists in full. */
	complete: z.boolean(),
	files: z.record(z.string(), IndexedFileSchema),
	assets: z.record(z.string(), IndexedAssetSchema),
});
export type RemoteIndex = z.infer<typeof RemoteIndexSchema>;

export type RemoteView = {
	workspaceId: string;
	mode: "full" | "delta" | "unchanged";
	files: Map<string, RemoteFile>;
	/** Paths whose row came from the index only: `content` is NOT the body. */
	bodiless: Set<string>;
	assets: Map<string, RemoteAsset>;
	version: number | null;
	fileCursor: number;
	assetCursor: number;
	fullAt: number;
};

async function readVersion(
	backend: SyncBackend,
	workspaceId: string,
): Promise<number | null> {
	if (!backend.getVersion) return null;
	try {
		return await backend.getVersion(workspaceId);
	} catch {
		// A failed pre-check never blocks a sync: list instead.
		return null;
	}
}

function maxUpdatedAt(rows: { updatedAt: number }[], floor: number): number {
	let max = floor;
	for (const row of rows) if (row.updatedAt > max) max = row.updatedAt;
	return max;
}

function viewFromIndex(index: RemoteIndex): RemoteView {
	const files = new Map<string, RemoteFile>();
	for (const [path, f] of Object.entries(index.files)) {
		files.set(path, {
			_id: path,
			path,
			contentHash: f.h,
			content: "",
			updatedAt: f.u,
			deviceId: "",
			deleted: f.d === 1,
		});
	}
	const assets = new Map<string, RemoteAsset>();
	for (const [path, a] of Object.entries(index.assets)) {
		assets.set(path, {
			_id: path,
			path,
			storageId: a.s,
			contentHash: a.h,
			updatedAt: a.u,
			deviceId: "",
			deleted: a.d === 1,
		});
	}
	return {
		workspaceId: index.workspaceId,
		mode: "unchanged",
		files,
		bodiless: new Set(files.keys()),
		assets,
		version: index.version,
		fileCursor: index.fileCursor,
		assetCursor: index.assetCursor,
		fullAt: index.fullAt,
	};
}

async function fullView(
	backend: SyncBackend,
	workspaceId: string,
	now: number,
): Promise<RemoteView> {
	const version = await readVersion(backend, workspaceId);
	const files = await backend.getFiles(workspaceId, { includeDeleted: true });
	const assets = await backend.getAssets(workspaceId);
	return {
		workspaceId,
		mode: "full",
		files: new Map(files.map((f) => [f.path, f])),
		bodiless: new Set(),
		assets: new Map(assets.map((a) => [a.path, a])),
		version,
		fileCursor: maxUpdatedAt(files, 0),
		assetCursor: maxUpdatedAt(assets, 0),
		fullAt: now,
	};
}

/**
 * Applies the rows changed since the view's cursors. With `version` already
 * read (before listing), an equal version means nothing changed server-side,
 * so no listing runs at all.
 */
async function deltaOnto(
	backend: SyncBackend,
	base: RemoteView,
	version: number | null,
): Promise<RemoteView> {
	if (version !== null && base.version !== null && version === base.version) {
		return { ...base, mode: base.mode === "full" ? "full" : "unchanged" };
	}
	const files = await backend.getFiles(base.workspaceId, {
		includeDeleted: true,
		since: base.fileCursor - REMOTE_OVERLAP_MS,
	});
	const assets = await backend.getAssets(
		base.workspaceId,
		base.assetCursor - REMOTE_OVERLAP_MS,
	);
	const nextFiles = new Map(base.files);
	const bodiless = new Set(base.bodiless);
	for (const f of files) {
		nextFiles.set(f.path, f);
		bodiless.delete(f.path);
	}
	const nextAssets = new Map(base.assets);
	for (const a of assets) nextAssets.set(a.path, a);
	return {
		...base,
		mode: "delta",
		files: nextFiles,
		bodiless,
		assets: nextAssets,
		version,
		fileCursor: maxUpdatedAt(files, base.fileCursor),
		assetCursor: maxUpdatedAt(assets, base.assetCursor),
	};
}

/** Why a stored index cannot seed a delta (null = it can). */
export function fullListingReason(
	index: RemoteIndex | undefined,
	workspaceId: string,
	now: number,
): string | null {
	if (!index) return "no index";
	if (index.workspaceId !== workspaceId) return "other workspace";
	if (!index.complete) return "previous run incomplete";
	if (now - index.fullAt >= FULL_LISTING_EVERY_MS) return "periodic full";
	if (index.fullAt > now + FULL_LISTING_EVERY_MS) return "clock jump";
	return null;
}

/** The server's rows as of now, as cheaply as the stored index allows. */
export async function loadRemoteView(
	backend: SyncBackend,
	workspaceId: string,
	index: RemoteIndex | undefined,
	opts: { now: number; forceFull?: boolean },
): Promise<RemoteView> {
	if (opts.forceFull || fullListingReason(index, workspaceId, opts.now)) {
		return fullView(backend, workspaceId, opts.now);
	}
	const base = viewFromIndex(index as RemoteIndex);
	const version = await readVersion(backend, workspaceId);
	// Version went backwards: the workspace was wiped or recreated, so rows
	// the index remembers may be gone without tombstones. List everything.
	if (version !== null && base.version !== null && version < base.version) {
		return fullView(backend, workspaceId, opts.now);
	}
	return deltaOnto(backend, base, version);
}

/** Re-reads only what changed since `view` was built (execute's fresh check). */
export async function refreshRemoteView(
	backend: SyncBackend,
	view: RemoteView,
	opts: { now: number },
): Promise<RemoteView> {
	const version = await readVersion(backend, view.workspaceId);
	if (version !== null && view.version !== null && version < view.version) {
		return fullView(backend, view.workspaceId, opts.now);
	}
	return deltaOnto(backend, view, version);
}

/** The body-free index persisted in sync state. */
export function toRemoteIndex(
	view: RemoteView,
	complete: boolean,
): RemoteIndex {
	const files: RemoteIndex["files"] = {};
	for (const [path, f] of view.files) {
		files[path] = {
			h: f.contentHash,
			u: f.updatedAt,
			...(f.deleted ? { d: 1 as const } : {}),
		};
	}
	const assets: RemoteIndex["assets"] = {};
	for (const [path, a] of view.assets) {
		assets[path] = {
			s: a.storageId,
			h: a.contentHash,
			u: a.updatedAt,
			...(a.deleted ? { d: 1 as const } : {}),
		};
	}
	return {
		workspaceId: view.workspaceId,
		version: view.version,
		fileCursor: view.fileCursor,
		assetCursor: view.assetCursor,
		fullAt: view.fullAt,
		complete,
		files,
		assets,
	};
}
