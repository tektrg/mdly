import { listThreads } from "@mdly/doc-comments";
import { historyRootFor, resolvePathIndex } from "@mdly/doc-history";
import type { CommentInboxDocument } from "./inbox.js";
import { type ContentByPath, createMapFileSystem } from "./mapFileSystem.js";

const COMMENTS_DIR = ".mdly/comments/";

/**
 * Every docId that has a comment log in the synced sidecars. Log names are
 * `<docId>.jsonl`, device slots `<docId> (N).jsonl`, numbered forks
 * `<docId> N.jsonl` and conflict copies `<docId>.jsonl.conflict-…` — all
 * reduce to the docId before the first space or dot.
 */
export function commentDocIds(sidecars: ContentByPath): string[] {
	const ids = new Set<string>();
	for (const path of Object.keys(sidecars)) {
		if (!path.startsWith(COMMENTS_DIR)) continue;
		const name = path.slice(COMMENTS_DIR.length);
		if (name.includes("/")) continue;
		const id = /^([^ .]+)/.exec(name)?.[1];
		if (id) ids.add(id);
	}
	return [...ids].sort();
}

/**
 * Builds the Inbox's documents from synced sidecars alone (comment logs +
 * the history path index) — no note bodies needed, so a phone holding only
 * the metadata listing still sees every thread in the workspace.
 *
 * `livePaths` is the set of notes that currently exist: a docId whose
 * indexed path is gone shows as a deleted note (path null). Anchors are not
 * re-resolved here (that needs the note text), so threads carry no
 * `anchorResolution` and none is flagged orphaned.
 */
export async function buildWorkspaceInbox(
	sidecars: ContentByPath,
	livePaths: ReadonlySet<string>,
): Promise<CommentInboxDocument[]> {
	const fs = createMapFileSystem(sidecars);
	const docIdByPath = await resolvePathIndex(fs, historyRootFor(""));
	const pathByDocId = new Map<string, string>();
	for (const [path, docId] of docIdByPath) {
		if (livePaths.has(path)) pathByDocId.set(docId, path);
	}
	const documents: CommentInboxDocument[] = [];
	for (const docId of commentDocIds(sidecars)) {
		const threads = await listThreads(fs, "", docId, "", {
			readRevisionContent: async () => null,
			flattenDocument: (body: string) => body,
		});
		if (threads.length === 0) continue;
		const path = pathByDocId.get(docId) ?? null;
		documents.push({
			docId,
			path,
			relativePath: path,
			threads: threads.map(({ anchorResolution: _skip, ...thread }) => thread),
		});
	}
	return documents;
}

/** The docId for a note path (to open its threads from the document view), or undefined. */
export async function docIdForPath(
	sidecars: ContentByPath,
	path: string,
): Promise<string | undefined> {
	const index = await resolvePathIndex(
		createMapFileSystem(sidecars),
		historyRootFor(""),
	);
	return index.get(path);
}
