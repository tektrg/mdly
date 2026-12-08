import type {
	AuthorizedUrl,
	RemoteAsset,
	RemoteFile,
	SyncBackend,
} from "@hubble.md/sync";
import { authFetchInit, authHeaders, type CloudflareAuth } from "./auth.js";
import { buildUrl, jsonRequestInit, requestJson } from "./httpClient.js";
import {
	CreateWorkspaceResponseSchema,
	DownloadUrlResponseSchema,
	GetAssetsResponseSchema,
	GetFilesResponseSchema,
	MutationOkResponseSchema,
	UploadUrlResponseSchema,
	VersionResponseSchema,
	WorkspaceIdResponseSchema,
} from "./schemas.js";
import type { VersionLedger } from "./versionLedger.js";

export type CreateCloudflareBackendOptions = {
	/** Absolute origin of the deployed (or locally running) Worker, e.g. "https://garden.theindie.app" or "http://127.0.0.1:8787". Never inferred — the caller (apps/www, the CLI) decides this once. */
	baseUrl: string;
	auth: CloudflareAuth;
	/**
	 * Shared self-echo ledger (DO row-read frequency fix, 2b): every
	 * mutation version this backend produces is recorded here, and the
	 * subscriber built with the SAME object suppresses the broadcast echo
	 * of those versions. The caller constructs backend and subscriber
	 * together and passes one ledger to both — never a device id threaded
	 * through the sync engine.
	 */
	versionLedger?: VersionLedger;
};

/**
 * Implements every `SyncBackend` method (R1, R9) as one HTTP call each
 * against the real Worker, with every response validated by zod
 * (`requestJson`) before it's trusted. Matches the Worker's wire format
 * exactly (apps/www/worker/routes/*.ts) — this package is the client that
 * conforms to that already-shipped contract, not the other way around.
 */
export function createCloudflareBackend(
	options: CreateCloudflareBackendOptions,
): SyncBackend {
	const { baseUrl, auth, versionLedger } = options;
	const headers = () => authHeaders(auth);
	const init = () => authFetchInit(auth);
	/** Records a mutation's new version for self-echo suppression (2b). */
	const recordVersion = (version: number) => versionLedger?.record(version);

	return {
		async getWorkspace(name) {
			const data = await requestJson(
				buildUrl(baseUrl, "/api/workspace", { name }),
				{ headers: headers(), ...init() },
				WorkspaceIdResponseSchema,
				"getWorkspace",
			);
			return data.workspaceId;
		},

		async createWorkspace(name) {
			const data = await requestJson(
				buildUrl(baseUrl, "/api/workspace"),
				{ ...jsonRequestInit({ name }, headers()), ...init() },
				CreateWorkspaceResponseSchema,
				"createWorkspace",
			);
			return data.workspaceId;
		},

		async getFiles(workspaceId, opts) {
			// Page through the byte-bounded listing: a large workspace must
			// never be fetched as one RPC-busting response. Old servers (and
			// test mocks) omit nextCursor — missing means done after one page.
			const all: RemoteFile[] = [];
			let cursor: { updatedAt: number; path: string } | undefined;
			let previous: string | undefined;
			do {
				const data = await requestJson(
					buildUrl(baseUrl, "/api/files", {
						workspaceId,
						since: opts?.since?.toString(),
						includeDeleted: opts?.includeDeleted ? "true" : undefined,
						cursorUpdatedAt: cursor?.updatedAt.toString(),
						cursorPath: cursor?.path,
					}),
					{ headers: headers(), ...init() },
					GetFilesResponseSchema,
					"getFiles",
				);
				all.push(...data.files);
				previous = cursor ? `${cursor.updatedAt}/${cursor.path}` : undefined;
				const next = data.nextCursor ?? undefined;
				// A server that repeats a cursor is stuck — stop rather than
				// loop forever on its bug.
				cursor =
					next && `${next.updatedAt}/${next.path}` !== previous
						? next
						: undefined;
			} while (cursor);
			return all;
		},

		async pushFile(args) {
			const data = await requestJson(
				buildUrl(baseUrl, "/api/files"),
				{ ...jsonRequestInit(args, headers()), ...init() },
				MutationOkResponseSchema,
				"pushFile",
			);
			recordVersion(data.version);
		},

		/**
		 * Batched push (DO row-read frequency fix, 2a): one version bump +
		 * one broadcast per batch. Request/response shapes mirror the
		 * already-deployed `POST /api/files/batch`
		 * (`apps/www/worker/routes/files.ts:handlePushFilesBatch`) — this
		 * client conforms to that shipped contract. Records the batch
		 * version in the shared ledger like every other mutation.
		 */
		async pushFilesBatch(args) {
			const data = await requestJson(
				buildUrl(baseUrl, "/api/files/batch"),
				{ ...jsonRequestInit(args, headers()), ...init() },
				MutationOkResponseSchema,
				"pushFilesBatch",
			);
			recordVersion(data.version);
			return data.version;
		},

		/** Cheap 1-row "did anything change?" check (2d): `GET /api/version`. */
		async getVersion(workspaceId) {
			const data = await requestJson(
				buildUrl(baseUrl, "/api/version", { workspaceId }),
				{ headers: headers(), ...init() },
				VersionResponseSchema,
				"getVersion",
			);
			return data.version;
		},

		async softDeleteFile(args) {
			const data = await requestJson(
				buildUrl(baseUrl, "/api/files/delete"),
				{ ...jsonRequestInit(args, headers()), ...init() },
				MutationOkResponseSchema,
				"softDeleteFile",
			);
			recordVersion(data.version);
		},

		async getAssets(workspaceId, since) {
			const all: RemoteAsset[] = [];
			let cursor: { updatedAt: number; path: string } | undefined;
			let previous: string | undefined;
			do {
				const data = await requestJson(
					buildUrl(baseUrl, "/api/assets", {
						workspaceId,
						since: since?.toString(),
						cursorUpdatedAt: cursor?.updatedAt.toString(),
						cursorPath: cursor?.path,
					}),
					{ headers: headers(), ...init() },
					GetAssetsResponseSchema,
					"getAssets",
				);
				all.push(...data.assets);
				previous = cursor ? `${cursor.updatedAt}/${cursor.path}` : undefined;
				const next = data.nextCursor ?? undefined;
				cursor =
					next && `${next.updatedAt}/${next.path}` !== previous
						? next
						: undefined;
			} while (cursor);
			return all;
		},

		async pushAsset(args) {
			const data = await requestJson(
				buildUrl(baseUrl, "/api/assets"),
				{ ...jsonRequestInit(args, headers()), ...init() },
				MutationOkResponseSchema,
				"pushAsset",
			);
			recordVersion(data.version);
		},

		async softDeleteAsset(args) {
			const data = await requestJson(
				buildUrl(baseUrl, "/api/assets/delete"),
				{ ...jsonRequestInit(args, headers()), ...init() },
				MutationOkResponseSchema,
				"softDeleteAsset",
			);
			recordVersion(data.version);
		},

		// --- Asset upload/download URLs (the fix for the unauthenticated-fetch
		// defect, see packages/sync/src/sync.ts): every URL is returned
		// alongside the headers the caller must attach to actually reach it.
		// Bearer callers (CLI/desktop) get the Authorization header back so
		// their bare `fetch(url, {headers})` is authenticated. Cookie callers
		// (the browser) get no extra headers — a same-origin `fetch`/`<img>`
		// already carries the session cookie automatically, and a browser
		// can't attach a custom header to an `<img src>` request anyway.
		async generateAssetUploadUrl(workspaceId): Promise<AuthorizedUrl> {
			const data = await requestJson(
				buildUrl(baseUrl, "/api/asset/upload-url", { workspaceId }),
				{ headers: headers(), ...init() },
				UploadUrlResponseSchema,
				"generateAssetUploadUrl",
			);
			return { url: data.uploadUrl, headers: headers() };
		},

		async getAssetDownloadUrl(
			storageId,
			workspaceId,
		): Promise<AuthorizedUrl | null> {
			const data = await requestJson(
				buildUrl(baseUrl, "/api/asset/download-url", {
					storageId,
					workspaceId,
				}),
				{ headers: headers(), ...init() },
				DownloadUrlResponseSchema,
				"getAssetDownloadUrl",
			);
			if (!data.url) return null;
			return { url: data.url, headers: headers() };
		},
	};
}
