import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.js";
import { workspaceStorageCapBytes } from "../env.js";
import { utf8ByteLength } from "../http.js";
import { canonicalFilePath } from "../paths.js";
import {
	type AssetCursor,
	type AssetPage,
	clearAssetOrphaned,
	type GcAssetCursor,
	type GcAssetPage,
	listAssetsForGcPage,
	listAssetsPage,
	markAssetDeletedByGc,
	markAssetOrphaned,
	recordAssetUpload,
	referencedHashesInWorkspace,
	softDeleteAsset,
	upsertAsset,
	workspaceHasAssetHash,
} from "./assets.js";
import {
	acceptHibernatingWebSocket,
	broadcastVersion,
	HEARTBEAT_PING,
	HEARTBEAT_PONG,
	SOCKET_USER_HEADER,
	userSocketTag,
} from "./broadcast.js";
import { type DeviceRow, registerDevice } from "./devices.js";
import {
	BatchByteLimitError,
	BatchEmptyError,
	BatchTooLargeError,
	FieldTooLargeError,
	FileTooLargeError,
	StorageCapExceededError,
	toRpcError,
	type WorkerErrorCode,
} from "./errors.js";
import {
	assertCommentLogSlotInvariant,
	type FileCursor,
	type FilePage,
	getFileRow,
	type ListContentMode,
	listFilesPage,
	type RemoteFileLike,
	softDeleteFile,
	upsertFile,
	type WriteAuthor,
} from "./files.js";
import {
	approximateWorkspaceBytes,
	bumpVersion,
	currentVersion,
	ensureSchema,
} from "./schema.js";

export type { RemoteAssetLike } from "./assets.js";
export type { RemoteFileLike } from "./files.js";

export type PushResult =
	| { ok: true; version: number }
	| { ok: false; code: WorkerErrorCode | "UNKNOWN"; message: string }
	/**
	 * Optimistic-concurrency rejection (web write-back): the caller sent
	 * `expectedContentHash` and the stored row moved underneath it. NOT an
	 * error in the R9 sense — the caller's edit is intact on its side; the
	 * current server content rides along so it can preserve both copies.
	 * A separate variant (not folded into the generic `ok:false` one) so the
	 * route can 409 with a body and no caller can mistake it for a failure
	 * that dropped the write.
	 */
	| {
			ok: false;
			code: "WRITE_CONFLICT";
			message: string;
			currentContentHash: string;
			currentContent: string;
	  };

/** Maximum files per `pushFilesBatch` call — see that method's docstring. */
export const MAX_PUSH_BATCH_FILES = 100;

/**
 * Maximum total content bytes per `pushFilesBatch` call — well under the ~32MiB
 * Workers RPC argument limit, so an oversized batch fails as a clean 413 in
 * the route (before the RPC call) instead of a 500 leaking RPC internals.
 */
export const MAX_PUSH_BATCH_BYTES = 8 * 1024 * 1024;

/**
 * Maximum content bytes per single `pushFile` call, measured in exact UTF-8
 * bytes. Probed empirically on real workerd: 2,195,000 bytes stores fine,
 * 2,199,999 throws `SQLITE_TOOBIG` — so the real per-value ceiling sits just
 * under 2.2MB, and 2MiB leaves a safe margin that no production drift can
 * plausibly eat (the check itself is byte-exact, so there is no astral-plane
 * slack to account for). Anything bigger gets a typed 413 naming the file
 * and the limit, instead of escaping as an opaque 500. The Worker route
 * enforces the same cap pre-RPC; this DO-side check is defence in depth.
 */
export const MAX_PUSH_FILE_BYTES = 2 * 1024 * 1024;

/**
 * Maximum UTF-8 bytes for any single scalar RPC field that lands in SQLite
 * (`contentHash`, `deviceId`, `storageId`). Same physical ceiling as file
 * content: past it the value can never be stored, so it is a terminal 413,
 * not a retryable 500. Paths have their own 1024-char cap; content its own
 * 2MiB cap.
 */
export const MAX_FIELD_BYTES = 2 * 1024 * 1024;

/**
 * One Durable Object instance per workspace (`WORKSPACE_DO.idFromName(name)`),
 * SQLite storage. All ten `SyncBackend` methods that are workspace-scoped
 * live here as RPC methods (Workers RPC — callable directly on the stub, no
 * hand-rolled fetch/Request marshalling for the common case); the WebSocket
 * upgrade is the one path that must go through `fetch()` since only fetch
 * can return a 101 Switching Protocols response.
 */
export class WorkspaceDurableObject extends DurableObject<Env> {
	private readonly sql: SqlStorage;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.sql = ctx.storage.sql;
		ensureSchema(this.sql);
		// Heartbeat without waking the DO (sync efficiency fix 2): the
		// runtime answers the client's "ping" with "pong" on its own, so an
		// idle socket costs no DO request and no wake-up. Versions are sent
		// only on change (`broadcastVersion` after each mutation).
		ctx.setWebSocketAutoResponse(
			new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG),
		);
	}

	/** Latest heartbeat the runtime auto-answered on any socket (ms), or null. */
	lastAutoResponseAt(): number | null {
		let latest: number | null = null;
		for (const socket of this.ctx.getWebSockets()) {
			const at = this.ctx.getWebSocketAutoResponseTimestamp(socket);
			if (at && (latest === null || at.getTime() > latest))
				latest = at.getTime();
		}
		return latest;
	}

	// --- WebSocket upgrade (hibernating) ---

	async fetch(request: Request): Promise<Response> {
		const upgrade = request.headers.get("Upgrade");
		if (upgrade?.toLowerCase() !== "websocket") {
			return new Response("Expected WebSocket upgrade", { status: 426 });
		}
		const pair = new WebSocketPair();
		// Set by the Worker router from the authenticated principal (any
		// client-sent copy is stripped there), never trusted from a client.
		const userId = request.headers.get(SOCKET_USER_HEADER);
		return acceptHibernatingWebSocket(
			this.ctx,
			pair,
			userId ? [userSocketTag(userId)] : [],
		);
	}

	/** Closes every live-update socket a (just removed) user holds on this workspace. */
	closeSocketsForUser(userId: string): number {
		const sockets = this.ctx.getWebSockets(userSocketTag(userId));
		for (const socket of sockets) {
			try {
				socket.close(4003, "access revoked");
			} catch {
				// already closed
			}
		}
		return sockets.length;
	}

	async webSocketMessage(
		ws: WebSocket,
		_message: string | ArrayBuffer,
	): Promise<void> {
		// "ping" never reaches here (auto-response above). Any other message
		// — e.g. "version" — is an explicit resync nudge: echo the current
		// version without waiting for the next mutation.
		try {
			ws.send(JSON.stringify({ type: "version", version: this.getVersion() }));
		} catch {
			// socket already gone
		}
	}

	async webSocketClose(
		ws: WebSocket,
		code: number,
		reason: string,
		_wasClean: boolean,
	): Promise<void> {
		try {
			ws.close(code, reason);
		} catch {
			// already closed
		}
	}

	async webSocketError(_ws: WebSocket, _error: unknown): Promise<void> {
		// The hibernation runtime removes errored sockets from
		// getWebSockets() on its own; nothing additional to clean up.
	}

	// --- Meta ---

	getVersion(): number {
		return currentVersion(this.sql);
	}

	// --- Files (SyncBackend) ---

	listFiles(opts?: {
		since?: number;
		includeDeleted?: boolean;
		cursor?: FileCursor | null;
		maxBytes?: number;
		content?: ListContentMode;
	}): FilePage {
		return listFilesPage(this.sql, opts);
	}

	/** One live file with its body (fetch-on-open for metadata listings). */
	getFile(path: string): RemoteFileLike | null {
		return getFileRow(this.sql, canonicalFilePath(path));
	}

	pushFile(args: {
		path: string;
		contentHash: string;
		content: string;
		deviceId: string;
		expectedContentHash?: string;
		author?: WriteAuthor;
	}): PushResult {
		try {
			const path = canonicalFilePath(args.path);
			assertCommentLogSlotInvariant(this.sql, path, args.deviceId);
			// Delta, not raw length: re-saving an unchanged file costs ~zero,
			// so a workspace near its cap can still save what it already has.
			// Quota is checked before the physical per-file ceiling so a push
			// that exceeds both reports the quota it was measured against.
			this.assertWithinStorageCap(
				args.content.length - this.liveBytesForPath(path),
			);
			const contentBytes =
				typeof args.content === "string" ? utf8ByteLength(args.content) : 0;
			if (contentBytes > MAX_PUSH_FILE_BYTES) {
				throw new FileTooLargeError(contentBytes, MAX_PUSH_FILE_BYTES, path);
			}
			this.assertFieldSize("contentHash", args.contentHash);
			this.assertFieldSize("deviceId", args.deviceId);
			// Optimistic-concurrency guard (web write-back): compare BEFORE
			// any write, synchronously in the same try (no awaits between
			// this read and `upsertFile` below, so the check-and-set is
			// atomic within this DO instance — same R8 guarantee as the
			// upsert itself). Absent guard = legacy last-writer-wins.
			// A missing/tombstoned row counts as moved (null never equals a
			// well-formed expected hash) — creating over a deletion still
			// goes through the conflict path so both sides survive. Empty
			// string means "must not exist" (create-guard for brand-new
			// logs — a SHA-256 hex hash is never empty, so this is a safe
			// sentinel).
			if (args.expectedContentHash !== undefined) {
				const current = this.sql
					.exec<{ contentHash: string; content: string; deleted: number }>(
						`SELECT contentHash, content, deleted FROM files WHERE path = ?`,
						path,
					)
					.toArray()[0];
				const liveHash =
					current && current.deleted === 0 ? current.contentHash : null;
				const guardedMiss =
					args.expectedContentHash === ""
						? liveHash !== null
						: liveHash !== args.expectedContentHash;
				if (guardedMiss) {
					return {
						ok: false,
						code: "WRITE_CONFLICT",
						message: `Write conflict on "${path}": file changed since this edit began.`,
						currentContentHash: liveHash ?? "",
						currentContent:
							current && current.deleted === 0 ? current.content : "",
					};
				}
			}
			// Inside the try: a SQLite throw (too big, storage full) becomes
			// a typed result through `toRpcError` — never an opaque 500 with
			// an unhandled rejection.
			upsertFile(this.sql, { ...args, path });
			const version = bumpVersion(this.sql);
			broadcastVersion(this.ctx, version);
			return { ok: true, version };
		} catch (error) {
			return toRpcError(error);
		}
	}

	deleteFile(args: {
		path: string;
		deviceId: string;
		author?: WriteAuthor;
	}): PushResult {
		try {
			const raw = args.path;
			const path = canonicalFilePath(raw);
			assertCommentLogSlotInvariant(this.sql, path, args.deviceId);
			this.assertFieldSize("deviceId", args.deviceId);
			// Legacy rows stored pre-normalisation live under the raw
			// spelling: prefer a live exact match on the raw path as sent,
			// else the canonical row. Live-only, so a soft-deleted canonical
			// row can't shadow a live legacy one — and with both live, the
			// exact match wins instead of stranding the legacy row.
			const storedPath =
				raw !== path && this.liveFileRowExists(raw) ? raw : path;
			softDeleteFile(this.sql, {
				path: storedPath,
				deviceId: args.deviceId,
				author: args.author,
			});
		} catch (error) {
			return toRpcError(error);
		}
		const version = bumpVersion(this.sql);
		broadcastVersion(this.ctx, version);
		return { ok: true, version };
	}

	/** True when a LIVE file row exists under exactly this path. */
	private liveFileRowExists(path: string): boolean {
		return (
			this.sql
				.exec<{ one: number }>(
					`SELECT 1 AS one FROM files WHERE path = ? AND deleted = 0`,
					path,
				)
				.toArray().length > 0
		);
	}

	/** True when a LIVE asset row exists under exactly this path. */
	private liveAssetRowExists(path: string): boolean {
		return (
			this.sql
				.exec<{ one: number }>(
					`SELECT 1 AS one FROM assets WHERE path = ? AND deleted = 0`,
					path,
				)
				.toArray().length > 0
		);
	}

	/**
	 * Guards one scalar field against the SQLite per-value ceiling. Non-string
	 * input passes through (route shape validation owns types; the write then
	 * coerces or throws exactly as before this check existed).
	 */
	private assertFieldSize(field: string, value: unknown): void {
		const bytes = typeof value === "string" ? utf8ByteLength(value) : 0;
		if (bytes > MAX_FIELD_BYTES) {
			throw new FieldTooLargeError(field, bytes, MAX_FIELD_BYTES);
		}
	}

	/**
	 * Pushes many files in one call with a single cap check and a single
	 * version bump/broadcast (BUG-LW1 Task 2) — the server half of fixing the
	 * client's one-HTTP-request-per-file first sync. The existing single-file
	 * `pushFile` is unchanged; the client-side switch to batching is a
	 * separate change.
	 *
	 * Limits (documented contract):
	 * - At most MAX_PUSH_BATCH_FILES files per call; more is rejected with
	 *   BATCH_TOO_LARGE (400) before anything is written — a single DO call
	 *   must stay well under CPU/time limits, so batches stay small and the
	 *   client splits large syncs into sequential batches.
	 * - At most MAX_PUSH_BATCH_BYTES total content bytes per call; more is
	 *   rejected with BATCH_BYTE_LIMIT (413) — well under the ~32MiB RPC
	 *   argument ceiling. The Worker route enforces both limits before the
	 *   RPC call; these DO-side checks are defence in depth.
	 * - One cap check for the whole batch, computed as the net delta (sum of
	 *   `new length − old live length`, like `upsertFile` does) — pure
	 *   overwrites cost ~zero, so a bulk re-sync of unchanged files is never
	 *   spuriously 413'd. New lengths are JS `.length` (a conservative
	 *   over-estimate vs SQLite `LENGTH()` for non-BMP text: may reject
	 *   slightly early near the cap, never late).
	 *
	 * Invariants preserved per file: every path is canonicalised first (so
	 * `./` and whitespace variants hit the same slot check as the plain
	 * path, and `../` escapes are rejected with INVALID_PATH), then
	 * `assertCommentLogSlotInvariant` still runs for every file — a violation
	 * rejects the whole batch with nothing written.
	 *
	 * Atomic: the write loop + `bumpVersion` run inside
	 * `transactionSync`, so a mid-loop throw (e.g. storage full) rolls the
	 * whole batch back — including the byte-counter adjustments, which are
	 * ordinary row writes in the same transaction. The broadcast fires only
	 * after the transaction commits, so clients never miss committed files
	 * behind an unchanged version.
	 */
	pushFilesBatch(args: {
		files: {
			path: string;
			contentHash: string;
			content: string;
			deviceId: string;
		}[];
		author?: WriteAuthor;
	}): PushResult {
		let canonical: {
			path: string;
			contentHash: string;
			content: string;
			deviceId: string;
			author?: WriteAuthor;
		}[];
		try {
			if (args.files.length > MAX_PUSH_BATCH_FILES) {
				throw new BatchTooLargeError(args.files.length, MAX_PUSH_BATCH_FILES);
			}
			if (args.files.length === 0) {
				throw new BatchEmptyError();
			}
			// Author comes from the RPC's own argument (the server-stamped
			// principal), never from a per-file field a client could set.
			canonical = args.files.map((file) => ({
				path: canonicalFilePath(file.path),
				contentHash: file.contentHash,
				content: file.content,
				deviceId: file.deviceId,
				author: args.author,
			}));
			const batchBytes = canonical.reduce(
				(sum, file) => sum + file.content.length,
				0,
			);
			if (batchBytes > MAX_PUSH_BATCH_BYTES) {
				throw new BatchByteLimitError(batchBytes, MAX_PUSH_BATCH_BYTES);
			}
			for (const file of canonical) {
				assertCommentLogSlotInvariant(this.sql, file.path, file.deviceId);
			}
			// Quota before the physical per-file ceiling (same order as
			// single pushes): a batch exceeding both reports the quota.
			this.assertWithinStorageCap(this.incomingBatchDeltaBytes(canonical));
			for (const file of canonical) {
				// Same per-file ceiling as single pushes: one oversized entry
				// must 413 the batch up front, not SQLITE_TOOBIG mid-loop.
				// Non-strings pass through here (the write then throws and
				// the transaction rolls back — covered by the rollback test).
				const contentBytes =
					typeof file.content === "string" ? utf8ByteLength(file.content) : 0;
				if (contentBytes > MAX_PUSH_FILE_BYTES) {
					throw new FileTooLargeError(
						contentBytes,
						MAX_PUSH_FILE_BYTES,
						file.path,
					);
				}
				this.assertFieldSize("contentHash", file.contentHash);
				this.assertFieldSize("deviceId", file.deviceId);
			}
		} catch (error) {
			return toRpcError(error);
		}

		try {
			const version = this.ctx.storage.transactionSync(() => {
				for (const file of canonical) {
					upsertFile(this.sql, file);
				}
				return bumpVersion(this.sql);
			});
			broadcastVersion(this.ctx, version);
			return { ok: true, version };
		} catch (error) {
			return toRpcError(error);
		}
	}

	/**
	 * Live bytes currently stored under a canonical path: SQLite `LENGTH()`
	 * of the content when the row exists and is not deleted, else zero.
	 * Matches the byte counter's semantics exactly. One PK read — O(1).
	 */
	private liveBytesForPath(path: string): number {
		const old = this.sql
			.exec<{ len: number; deleted: number }>(
				`SELECT LENGTH(content) AS len, deleted FROM files WHERE path = ?`,
				path,
			)
			.toArray()[0];
		return old && old.deleted === 0 ? old.len : 0;
	}

	/**
	 * Net bytes a batch would add: sum of `new length − old live length` per
	 * file (deleted/missing old rows contribute zero). One PK read per file —
	 * O(files), never a scan. Old lengths use SQLite `LENGTH()` semantics to
	 * match the byte counter exactly.
	 */
	private incomingBatchDeltaBytes(
		files: { path: string; content: string }[],
	): number {
		let delta = 0;
		for (const file of files) {
			const newLen = typeof file.content === "string" ? file.content.length : 0;
			delta += newLen - this.liveBytesForPath(file.path);
		}
		return delta;
	}

	// --- Assets (SyncBackend) ---

	listAssets(opts?: {
		since?: number;
		cursor?: AssetCursor | null;
		maxBytes?: number;
	}): AssetPage {
		return listAssetsPage(this.sql, opts);
	}

	/**
	 * Records an asset row for `hash`. The caller (the Worker's asset-upload
	 * route) must have already confirmed the R2 object exists — see
	 * worker/routes/assets.ts — which is what makes R6's "never a dangling
	 * reference" guarantee hold without this DO needing an R2 binding of its
	 * own.
	 */
	pushAsset(args: {
		path: string;
		hash: string;
		deviceId: string;
	}): PushResult {
		try {
			const path = canonicalFilePath(args.path);
			// Same namespace guard as file pushes: the invariant protects
			// the `.mdly/comments/` PATH namespace, not a table. A browser
			// must not be able to claim a canonical-log path through the
			// asset table that it is refused through the file table —
			// otherwise push and delete disagree about who owns the name.
			// Desktop/CLI never register a slot, so the legitimate
			// comment-log owners are unaffected on every path.
			assertCommentLogSlotInvariant(this.sql, path, args.deviceId);
			this.assertFieldSize("storageId", args.hash);
			this.assertFieldSize("deviceId", args.deviceId);
			upsertAsset(this.sql, { ...args, path });
		} catch (error) {
			return toRpcError(error);
		}
		const version = bumpVersion(this.sql);
		broadcastVersion(this.ctx, version);
		return { ok: true, version };
	}

	/** Upload grant: a member of this workspace uploaded these bytes. */
	recordAssetUpload(hash: string): void {
		recordAssetUpload(this.sql, hash);
	}

	/** May this workspace serve or claim `hash`? (asset authorization) */
	hasAssetHash(hash: string): boolean {
		return workspaceHasAssetHash(this.sql, hash);
	}

	deleteAsset(args: { path: string; deviceId: string }): PushResult {
		try {
			const raw = args.path;
			const path = canonicalFilePath(raw);
			assertCommentLogSlotInvariant(this.sql, path, args.deviceId);
			this.assertFieldSize("deviceId", args.deviceId);
			// Asset rows were never normalised before this deploy, so
			// non-canonical rows are the expected production state — same
			// raw-preferring, live-only fallback as `deleteFile`.
			const storedPath =
				raw !== path && this.liveAssetRowExists(raw) ? raw : path;
			softDeleteAsset(this.sql, { path: storedPath, deviceId: args.deviceId });
		} catch (error) {
			return toRpcError(error);
		}
		const version = bumpVersion(this.sql);
		broadcastVersion(this.ctx, version);
		return { ok: true, version };
	}

	// --- Devices (R3) ---

	/**
	 * Registers a browser device slot. Wrapped so a SQLite throw (e.g. an
	 * over-limit deviceId hitting the per-value ceiling) becomes a typed
	 * result instead of an uncaught rejection — same shape as the upsert
	 * fix. The length cap makes that throw unreachable for oversized input.
	 */
	registerDeviceSlot(
		deviceId: string,
		label?: string,
	):
		| { ok: true; device: DeviceRow }
		| { ok: false; code: WorkerErrorCode | "UNKNOWN"; message: string } {
		try {
			this.assertFieldSize("deviceId", deviceId);
			this.assertFieldSize("label", label ?? "");
			return { ok: true, device: registerDevice(this.sql, deviceId, label) };
		} catch (error) {
			return toRpcError(error);
		}
	}

	// --- Orphan asset GC (R5), invoked by the Worker's cron handler ---

	listAssetsForGc(opts?: {
		cursor?: GcAssetCursor | null;
		maxBytes?: number;
	}): GcAssetPage {
		return listAssetsForGcPage(this.sql, opts);
	}

	referencedHashes(): string[] {
		return [...referencedHashesInWorkspace(this.sql)];
	}

	markOrphaned(path: string, orphanedAt: number): void {
		markAssetOrphaned(this.sql, path, orphanedAt);
	}

	clearOrphaned(path: string): void {
		clearAssetOrphaned(this.sql, path);
	}

	markDeletedByGc(path: string, deviceId: string): void {
		markAssetDeletedByGc(this.sql, path, deviceId);
	}

	// --- Workspace deletion (R36's charter gap) ---

	/**
	 * Wipes every row this workspace owns -- files, assets, versions,
	 * devices, meta -- and any other Durable Object storage. `deleteAll()`
	 * drops the underlying SQLite tables entirely (not just their rows), so
	 * schema is immediately recreated to leave this DO instance in exactly
	 * the state a brand-new one would be in: empty, but queryable. Called
	 * from deleteWorkspace.ts AFTER that caller has already read
	 * `referencedHashes()` for the cross-workspace R2 refcount check --
	 * order matters, this method destroys the very data that check reads.
	 * Idempotent: wiping an already-empty DO is a no-op.
	 */
	async deleteAllData(): Promise<void> {
		await this.ctx.storage.deleteAll();
		ensureSchema(this.sql);
	}

	// --- Storage cap (R7) ---

	private assertWithinStorageCap(incomingBytes: number): void {
		const cap = workspaceStorageCapBytes(this.env);
		const current = approximateWorkspaceBytes(this.sql);
		if (current + incomingBytes > cap) {
			throw new StorageCapExceededError(current + incomingBytes, cap);
		}
	}
}
