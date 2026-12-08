import type { CachedRow } from "@mdly/team-view";
import * as SQLite from "expo-sqlite";
import type { BodyRow } from "../model/cachePolicy";

/**
 * Local offline cache (SQLite). Per workspace: the file listing (metadata
 * for every note; bodies for sidecars, opened and pinned notes), the asset
 * map (path → content hash, for images) and the catch-up cursor. Every read
 * is async (native thread), so screens paint from here without blocking.
 */
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

function db(): Promise<SQLite.SQLiteDatabase> {
	dbPromise ??= (async () => {
		const d = await SQLite.openDatabaseAsync("mdly-cache.db");
		await d.execAsync(`
			PRAGMA journal_mode = WAL;
			CREATE TABLE IF NOT EXISTS workspaces (
				id TEXT PRIMARY KEY, name TEXT NOT NULL,
				since INTEGER NOT NULL DEFAULT 0, lastSyncedAt INTEGER
			);
			CREATE TABLE IF NOT EXISTS files (
				ws TEXT NOT NULL, path TEXT NOT NULL,
				contentHash TEXT NOT NULL, updatedAt INTEGER NOT NULL,
				size INTEGER, updatedByName TEXT,
				content TEXT, bodyHash TEXT,
				pinned INTEGER NOT NULL DEFAULT 0, openedAt INTEGER,
				PRIMARY KEY (ws, path)
			);
			CREATE INDEX IF NOT EXISTS files_recent ON files (ws, updatedAt DESC);
			CREATE TABLE IF NOT EXISTS assets (
				ws TEXT NOT NULL, path TEXT NOT NULL, storageId TEXT NOT NULL,
				PRIMARY KEY (ws, path)
			);
		`);
		return d;
	})();
	return dbPromise;
}

export type WorkspaceRow = {
	id: string;
	name: string;
	since: number;
	lastSyncedAt: number | null;
};

export async function listCachedWorkspaces(): Promise<WorkspaceRow[]> {
	return (await db()).getAllAsync<WorkspaceRow>(
		"SELECT * FROM workspaces ORDER BY name",
	);
}

/** Mirrors the server's workspace list; forgets local copies of workspaces no longer listed. */
export async function replaceWorkspaces(
	list: { workspaceId: string; name: string }[],
): Promise<void> {
	const d = await db();
	await d.withTransactionAsync(async () => {
		for (const w of list) {
			await d.runAsync(
				"INSERT INTO workspaces (id, name) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name",
				w.workspaceId,
				w.name,
			);
		}
		const keep = new Set(list.map((w) => w.workspaceId));
		for (const row of await d.getAllAsync<{ id: string }>(
			"SELECT id FROM workspaces",
		)) {
			if (!keep.has(row.id)) await forgetWorkspaceIn(d, row.id);
		}
	});
}

async function forgetWorkspaceIn(d: SQLite.SQLiteDatabase, ws: string) {
	await d.runAsync("DELETE FROM files WHERE ws = ?", ws);
	await d.runAsync("DELETE FROM assets WHERE ws = ?", ws);
	await d.runAsync("DELETE FROM workspaces WHERE id = ?", ws);
}

/** Removes every local trace of a workspace (removed member, sign-out). */
export async function forgetWorkspace(ws: string): Promise<void> {
	const d = await db();
	await d.withTransactionAsync(() => forgetWorkspaceIn(d, ws));
}

export async function forgetEverything(): Promise<void> {
	const d = await db();
	await d.execAsync(
		"DELETE FROM files; DELETE FROM assets; DELETE FROM workspaces;",
	);
}

export async function workspaceCursor(
	ws: string,
): Promise<WorkspaceRow | null> {
	return (await db()).getFirstAsync<WorkspaceRow>(
		"SELECT * FROM workspaces WHERE id = ?",
		ws,
	);
}

export type FileMetaRow = {
	path: string;
	contentHash: string;
	updatedAt: number;
	size: number | null;
	updatedByName: string | null;
	cached: number;
	pinned: number;
};

/** Metadata only (no bodies) — the document list reads this. */
export async function listFileMeta(ws: string): Promise<FileMetaRow[]> {
	return (await db()).getAllAsync<FileMetaRow>(
		`SELECT path, contentHash, updatedAt, size, updatedByName,
			(bodyHash IS NOT NULL) AS cached, pinned
		 FROM files WHERE ws = ? ORDER BY updatedAt DESC`,
		ws,
	);
}

/** Cached rows keyed by path, for catch-up planning (bodies included only for sidecars). */
export async function cachedRows(ws: string): Promise<Map<string, CachedRow>> {
	const rows = await (await db()).getAllAsync<
		CachedRow & { bodyHash: string | null }
	>(
		`SELECT path, contentHash, updatedAt, size, updatedByName,
			CASE WHEN bodyHash = contentHash THEN content ELSE NULL END AS content,
			bodyHash
		 FROM files WHERE ws = ?`,
		ws,
	);
	return new Map(rows.map((r) => [r.path, r]));
}

/** `.mdly/` sidecar bodies (comment logs, history index) for the Inbox. */
export async function sidecars(
	ws: string,
): Promise<Record<string, { content: string }>> {
	const rows = await (await db()).getAllAsync<{
		path: string;
		content: string;
	}>(
		"SELECT path, content FROM files WHERE ws = ? AND path LIKE '.mdly/%' AND content IS NOT NULL",
		ws,
	);
	return Object.fromEntries(rows.map((r) => [r.path, { content: r.content }]));
}

/**
 * Applies one catch-up in a single transaction. A row whose hash moved
 * loses its body only when the delta has none (it is re-fetched on open);
 * pin/opened flags survive.
 */
export async function applyCatchUp(
	ws: string,
	upserts: CachedRow[],
	deletes: string[],
	nextSince: number,
	syncedAt: number,
): Promise<void> {
	const d = await db();
	await d.withTransactionAsync(async () => {
		for (const r of upserts) {
			await d.runAsync(
				`INSERT INTO files (ws, path, contentHash, updatedAt, size, updatedByName, content, bodyHash)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(ws, path) DO UPDATE SET
					contentHash = excluded.contentHash,
					updatedAt = excluded.updatedAt,
					size = excluded.size,
					updatedByName = excluded.updatedByName,
					-- A body-less delta keeps the old body; bodyHash then lags
					-- contentHash, so the reader shows it as stale and refreshes.
					content = COALESCE(excluded.content, files.content),
					bodyHash = CASE WHEN excluded.content IS NOT NULL THEN excluded.contentHash
						ELSE files.bodyHash END`,
				ws,
				r.path,
				r.contentHash,
				r.updatedAt,
				r.size,
				r.updatedByName,
				r.content,
				r.content !== null ? r.contentHash : null,
			);
		}
		for (const path of deletes) {
			await d.runAsync("DELETE FROM files WHERE ws = ? AND path = ?", ws, path);
		}
		await d.runAsync(
			"UPDATE workspaces SET since = ?, lastSyncedAt = ? WHERE id = ?",
			nextSince,
			syncedAt,
			ws,
		);
	});
}

export async function replaceAssets(
	ws: string,
	assets: { path: string; storageId: string; deleted: boolean }[],
): Promise<void> {
	const d = await db();
	await d.withTransactionAsync(async () => {
		for (const a of assets) {
			if (a.deleted)
				await d.runAsync(
					"DELETE FROM assets WHERE ws = ? AND path = ?",
					ws,
					a.path,
				);
			else
				await d.runAsync(
					"INSERT INTO assets (ws, path, storageId) VALUES (?, ?, ?) ON CONFLICT(ws, path) DO UPDATE SET storageId = excluded.storageId",
					ws,
					a.path,
					a.storageId,
				);
		}
	});
}

export async function assetStorageId(
	ws: string,
	path: string,
): Promise<string | null> {
	const row = await (await db()).getFirstAsync<{ storageId: string }>(
		"SELECT storageId FROM assets WHERE ws = ? AND path = ?",
		ws,
		path,
	);
	return row?.storageId ?? null;
}

export type DocBody = BodyRow & {
	content: string | null;
	updatedByName: string | null;
	updatedAt: number;
};

export async function docBody(
	ws: string,
	path: string,
): Promise<DocBody | null> {
	const row = await (await db()).getFirstAsync<{
		path: string;
		contentHash: string;
		bodyHash: string | null;
		pinned: number;
		openedAt: number | null;
		content: string | null;
		updatedByName: string | null;
		updatedAt: number;
	}>(
		"SELECT path, contentHash, bodyHash, pinned, openedAt, content, updatedByName, updatedAt FROM files WHERE ws = ? AND path = ?",
		ws,
		path,
	);
	return row ? { ...row, pinned: row.pinned === 1 } : null;
}

export async function storeBody(
	ws: string,
	path: string,
	content: string,
	contentHash: string,
): Promise<void> {
	await (await db()).runAsync(
		"UPDATE files SET content = ?, bodyHash = ?, openedAt = ? WHERE ws = ? AND path = ?",
		content,
		contentHash,
		Date.now(),
		ws,
		path,
	);
}

export async function markOpened(ws: string, path: string): Promise<void> {
	await (await db()).runAsync(
		"UPDATE files SET openedAt = ? WHERE ws = ? AND path = ?",
		Date.now(),
		ws,
		path,
	);
}

export async function setPinned(
	ws: string,
	path: string,
	pinned: boolean,
): Promise<void> {
	await (await db()).runAsync(
		"UPDATE files SET pinned = ? WHERE ws = ? AND path = ?",
		pinned ? 1 : 0,
		ws,
		path,
	);
}

export async function bodyRows(ws: string): Promise<BodyRow[]> {
	const rows = await (await db()).getAllAsync<{
		path: string;
		contentHash: string;
		bodyHash: string | null;
		pinned: number;
		openedAt: number | null;
	}>(
		"SELECT path, contentHash, bodyHash, pinned, openedAt FROM files WHERE ws = ? AND path NOT LIKE '.mdly/%'",
		ws,
	);
	return rows.map((r) => ({ ...r, pinned: r.pinned === 1 }));
}

export async function dropBodies(ws: string, paths: string[]): Promise<void> {
	const d = await db();
	await d.withTransactionAsync(async () => {
		for (const p of paths)
			await d.runAsync(
				"UPDATE files SET content = NULL, bodyHash = NULL WHERE ws = ? AND path = ?",
				ws,
				p,
			);
	});
}
