import { z } from "zod/v4";
import { authFetchInit, authHeaders, type CloudflareAuth } from "./auth.js";
import { CloudflareResponseError } from "./errors.js";
import { buildUrl, requestJson } from "./httpClient.js";
import { GetFilesResponseSchema, RemoteFileSchema } from "./schemas.js";

/**
 * Read-only client for fetch-on-open readers (mdly Mobile): a metadata
 * listing (note bodies left out, `.mdly/` sidecars kept) and one-file
 * fetches. Works against older servers too — they ignore `content=` and
 * send every body, which the caller simply keeps.
 */
export type ReaderOptions = { baseUrl: string; auth: CloudflareAuth };

export type ListedFile = z.infer<typeof RemoteFileSchema>;

/** Every row changed after `since` (tombstones included), paged to the end. */
export async function listFileMetadata(
	options: ReaderOptions,
	workspaceId: string,
	since?: number,
): Promise<ListedFile[]> {
	const all: ListedFile[] = [];
	let cursor: { updatedAt: number; path: string } | undefined;
	let previous: string | undefined;
	do {
		const data = await requestJson(
			buildUrl(options.baseUrl, "/api/files", {
				workspaceId,
				content: "sidecars",
				includeDeleted: "true",
				since: since?.toString(),
				cursorUpdatedAt: cursor?.updatedAt.toString(),
				cursorPath: cursor?.path,
			}),
			{ headers: authHeaders(options.auth), ...authFetchInit(options.auth) },
			GetFilesResponseSchema,
			"listFileMetadata",
		);
		all.push(...data.files);
		previous = cursor ? `${cursor.updatedAt}/${cursor.path}` : undefined;
		const next = data.nextCursor ?? undefined;
		cursor =
			next && `${next.updatedAt}/${next.path}` !== previous ? next : undefined;
	} while (cursor);
	return all;
}

/** One live note with its body; null when it no longer exists (404). */
export async function getFileContent(
	options: ReaderOptions,
	workspaceId: string,
	path: string,
): Promise<ListedFile | null> {
	try {
		const data = await requestJson(
			buildUrl(options.baseUrl, "/api/file", { workspaceId, path }),
			{ headers: authHeaders(options.auth), ...authFetchInit(options.auth) },
			z.object({ file: RemoteFileSchema }),
			"getFileContent",
		);
		return data.file;
	} catch (error) {
		if (error instanceof CloudflareResponseError && error.status === 404)
			return null;
		throw error;
	}
}

/** Authorized URL for an asset's bytes, scoped to the workspace that references it. */
export function assetDownloadRequest(
	options: ReaderOptions,
	workspaceId: string,
	storageId: string,
): { url: string; headers: Record<string, string> } {
	return {
		url: buildUrl(
			options.baseUrl,
			`/api/asset/${encodeURIComponent(storageId)}`,
			{
				workspaceId,
			},
		),
		headers: authHeaders(options.auth),
	};
}
