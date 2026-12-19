import type { CachedRow } from "@mdly/team-view";
import { isNotePath } from "@mdly/team-view";
import * as SQLite from "expo-sqlite";
import type { BodyRow } from "../model/cachePolicy";
import { frontMatterProps } from "../model/viewDocs";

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
			-- Unsent writes (comments, review changes), in enqueue order.
			CREATE TABLE IF NOT EXISTS outbox (
				id TEXT PRIMARY KEY, seq INTEGER NOT NULL, entry TEXT NOT NULL
			);
			-- Comment drafts, kept until sent or cleared by the person.
			CREATE TABLE IF NOT EXISTS drafts (
				key TEXT PRIMARY KEY, text TEXT NOT NULL, updatedAt INTEGER NOT NULL
			);
			-- This phone's comment-log slot per workspace (server device slots).
			CREATE TABLE IF NOT EXISTS slots (
				ws TEXT PRIMARY KEY, slot INTEGER NOT NULL
			);
			-- Inbox read state per workspace (team-view InboxReadState as JSON). Personal, never synced.
			CREATE TABLE IF NOT EXISTS inbox_read (
				ws TEXT PRIMARY KEY, state TEXT NOT NULL
			);
		`);
		// Front matter per note (JSON) for saved views; survives body eviction
		// so views work offline. propsHash = the contentHash it was read from.
		const cols = await d.getAllAsync<{ name: string }>(
			"PRAGMA table_info(files)",
		);
		if (!cols.some((c) => c.name === "props"))
			await d.execAsync(
				"ALTER TABLE files ADD COLUMN props TEXT; ALTER TABLE files ADD COLUMN propsHash TEXT;",
			);
		return d;
	})();
	return dbPromise;
}

let syncDb: SQLite.SQLiteDatabase | null = null;

/**
 * The cached `.hubble/theme.json` text, read synchronously so the first
 * frame of a workspace is already themed (the file is a few hundred bytes).
 * Any failure (first launch, no table yet) reads as "no theme".
 */
export function themeTextSync(ws: string): string | null {
	try {
		syncDb ??= SQLite.openDatabaseSync("mdly-cache.db");
		const row = syncDb.getFirstSync<{ content: string | null }>(
			"SELECT content FROM files WHERE ws = ? AND path = ?",
			ws,
			".hubble/theme.json",
		);
		return row?.content ?? null;
	} catch {
		return null;
	}
}

/** The cached display name of a workspace, read synchronously (header title, first frame). */
export function workspaceNameSync(ws: string): string | null {
	try {
		syncDb ??= SQLite.openDatabaseSync("mdly-cache.db");
		return (
			syncDb.getFirstSync<{ name: string }>(
				"SELECT name FROM workspaces WHERE id = ?",
				ws,
			)?.name ?? null
		);
	} catch {
		return null;
	}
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
	await d.runAsync("DELETE FROM inbox_read WHERE ws = ?", ws);
	await d.runAsync("DELETE FROM slots WHERE ws = ?", ws);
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
		"DELETE FROM files; DELETE FROM assets; DELETE FROM workspaces; DELETE FROM outbox; DELETE FROM drafts; DELETE FROM slots; DELETE FROM inbox_read;",
	);
}

// --- Inbox read state ------------------------------------------------------

/** Raw stored JSON (untrusted: the caller sanitizes it); null when never stored. */
export async function loadInboxRead(ws: string): Promise<unknown> {
	const row = await (await db()).getFirstAsync<{ state: string }>(
		"SELECT state FROM inbox_read WHERE ws = ?",
		ws,
	);
	if (!row) return null;
	try {
		return JSON.parse(row.state);
	} catch {
		return null;
	}
}

export async function saveInboxRead(ws: string, state: unknown): Promise<void> {
	await (await db()).runAsync(
		"INSERT INTO inbox_read (ws, state) VALUES (?, ?) ON CONFLICT(ws) DO UPDATE SET state = excluded.state",
		ws,
		JSON.stringify(state),
	);
}

// --- Outbox, drafts, slots ------------------------------------------------

export async function loadOutbox(): Promise<string[]> {
	const rows = await (await db()).getAllAsync<{ entry: string }>(
		"SELECT entry FROM outbox ORDER BY seq",
	);
	return rows.map((r) => r.entry);
}

/** Mirrors the in-memory outbox: upserts present entries (keeping order), deletes the rest. */
export async function saveOutbox(
	entries: { id: string; json: string }[],
): Promise<void> {
	const d = await db();
	await d.withTransactionAsync(async () => {
		const keep = new Set(entries.map((e) => e.id));
		for (const row of await d.getAllAsync<{ id: string }>(
			"SELECT id FROM outbox",
		)) {
			if (!keep.has(row.id))
				await d.runAsync("DELETE FROM outbox WHERE id = ?", row.id);
		}
		let seq = 0;
		for (const e of entries) {
			await d.runAsync(
				"INSERT INTO outbox (id, seq, entry) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, entry = excluded.entry",
				e.id,
				seq++,
				e.json,
			);
		}
	});
}

export async function loadDraft(key: string): Promise<string> {
	const row = await (await db()).getFirstAsync<{ text: string }>(
		"SELECT text FROM drafts WHERE key = ?",
		key,
	);
	return row?.text ?? "";
}

export async function saveDraft(key: string, text: string): Promise<void> {
	const d = await db();
	if (text.length === 0)
		await d.runAsync("DELETE FROM drafts WHERE key = ?", key);
	else
		await d.runAsync(
			"INSERT INTO drafts (key, text, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET text = excluded.text, updatedAt = excluded.updatedAt",
			key,
			text,
			Date.now(),
		);
}

export async function cachedSlot(ws: string): Promise<number | null> {
	const row = await (await db()).getFirstAsync<{ slot: number }>(
		"SELECT slot FROM slots WHERE ws = ?",
		ws,
	);
	return row?.slot ?? null;
}

export async function clearSlot(ws: string): Promise<void> {
	await (await db()).runAsync("DELETE FROM slots WHERE ws = ?", ws);
}

export async function storeSlot(ws: string, slot: number): Promise<void> {
	await (await db()).runAsync(
		"INSERT INTO slots (ws, slot) VALUES (?, ?) ON CONFLICT(ws) DO UPDATE SET slot = excluded.slot",
		ws,
		slot,
	);
}

/**
 * Records a file this phone just wrote (comment log or note) so screens
 * show it before the next catch-up. Bodies of sidecars and notes alike.
 */
export async function storeWritten(
	ws: string,
	path: string,
	content: string,
	contentHash: string,
	updatedByName: string,
): Promise<void> {
	await (await db()).runAsync(
		`INSERT INTO files (ws, path, contentHash, updatedAt, size, updatedByName, content, bodyHash)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(ws, path) DO UPDATE SET contentHash = excluded.contentHash,
			updatedAt = excluded.updatedAt, size = excluded.size,
			updatedByName = excluded.updatedByName, content = excluded.content,
			bodyHash = excluded.bodyHash`,
		ws,
		path,
		contentHash,
		Date.now(),
		content.length,
		updatedByName,
		content,
		contentHash,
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
				`INSERT INTO files (ws, path, contentHash, updatedAt, size, updatedByName, content, bodyHash, props, propsHash)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(ws, path) DO UPDATE SET
					contentHash = excluded.contentHash,
					updatedAt = excluded.updatedAt,
					size = excluded.size,
					updatedByName = excluded.updatedByName,
					-- A body-less delta keeps the old body; bodyHash then lags
					-- contentHash, so the reader shows it as stale and refreshes.
					content = COALESCE(excluded.content, files.content),
					bodyHash = CASE WHEN excluded.content IS NOT NULL THEN excluded.contentHash
						ELSE files.bodyHash END,
					-- Old front matter stays (stale) until a body brings new.
					props = COALESCE(excluded.props, files.props),
					propsHash = COALESCE(excluded.propsHash, files.propsHash)`,
				ws,
				r.path,
				r.contentHash,
				r.updatedAt,
				r.size,
				r.updatedByName,
				r.content,
				r.content !== null ? r.contentHash : null,
				...propsOf(r.path, r.content, r.contentHash),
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
	const [props, propsHash] = propsOf(path, content, contentHash);
	await (await db()).runAsync(
		`UPDATE files SET content = ?, bodyHash = ?, openedAt = ?,
			props = COALESCE(?, props), propsHash = COALESCE(?, propsHash)
		 WHERE ws = ? AND path = ?`,
		content,
		contentHash,
		Date.now(),
		props,
		propsHash,
		ws,
		path,
	);
}

/** [props JSON, hash] for a note body; [null, null] otherwise. */
function propsOf(
	path: string,
	content: string | null,
	contentHash: string,
): [string | null, string | null] {
	if (content === null || !isNotePath(path)) return [null, null];
	return [JSON.stringify(frontMatterProps(content)), contentHash];
}

export type ViewDocRow = {
	path: string;
	updatedAt: number;
	contentHash: string;
	props: string | null;
	propsHash: string | null;
};

/** Every file's path + stored front matter, for saved views (no bodies). */
export async function viewDocRows(ws: string): Promise<ViewDocRow[]> {
	return (await db()).getAllAsync<ViewDocRow>(
		"SELECT path, updatedAt, contentHash, props, propsHash FROM files WHERE ws = ?",
		ws,
	);
}

/**
 * Stores front matter fetched for a view without keeping the body as
 * "opened" (it is evictable at once; props stay).
 */
export async function storeProps(
	ws: string,
	path: string,
	content: string,
	contentHash: string,
): Promise<void> {
	const [props, propsHash] = propsOf(path, content, contentHash);
	if (props === null) return;
	await (await db()).runAsync(
		"UPDATE files SET props = ?, propsHash = ? WHERE ws = ? AND path = ?",
		props,
		propsHash,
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
