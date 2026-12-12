/**
 * Main-process side of the Inbox (all comment threads in a workspace). Reads
 * only — every write from the Inbox goes through the same
 * `desktop:comment-reply/resolve/reopen` channels the in-document Comments
 * panel uses, so agent-hook events fire identically.
 *
 * The workspace scan is `agentComments.ts`'s `listWorkspaceCommentDocuments`
 * (one implementation for the agent tools and the Inbox); the per-path read
 * is the incremental refresh the renderer asks for when one note's comments
 * change, so a change never rescans the whole workspace.
 */
import nodePath from "node:path";
import type { CommentThread } from "@mdly/doc-comments";
import {
	listWorkspaceCommentDocuments,
	resolveThreadsForDocument,
} from "./agentComments";
import { resolveCommentDocId } from "./comments";
import {
	resolveHistoryWorkspaceRoot,
	toWorkspaceRelativePath,
} from "./docHistoryWiring";

export interface InboxDocumentPayload {
	docId: string;
	/** Absolute path; null when the note was deleted. */
	path: string | null;
	relativePath: string | null;
	threads: CommentThread[];
}

export async function listInboxDocuments(
	workspaceRoot: string,
	grantedRoots: Iterable<string>,
): Promise<InboxDocumentPayload[]> {
	const documents = await listWorkspaceCommentDocuments(
		workspaceRoot,
		grantedRoots,
		{ includeDeleted: true },
	);
	return documents.map((document) => ({
		docId: document.docId,
		path: document.relativePath
			? nodePath.join(workspaceRoot, ...document.relativePath.split("/"))
			: null,
		relativePath: document.relativePath,
		threads: document.threads,
	}));
}

/**
 * One note's threads, for an incremental Inbox refresh. Null when the path is
 * outside every granted workspace. The docId comes from the note's own
 * comment store (the longest granted root); `relativePath` is relative to the
 * Inbox's workspace when given, so a note in a granted sub-folder shows the
 * same path as in the full listing.
 */
export async function inboxDocumentForPath(
	absolutePath: string,
	grantedRoots: Iterable<string>,
	inboxWorkspaceRoot?: string | null,
): Promise<InboxDocumentPayload | null> {
	const roots = [...grantedRoots];
	const storeRoot = resolveHistoryWorkspaceRoot(absolutePath, roots);
	if (!storeRoot) return null;
	const [docId, threads] = await Promise.all([
		resolveCommentDocId(
			storeRoot,
			toWorkspaceRelativePath(storeRoot, absolutePath),
		),
		resolveThreadsForDocument(absolutePath, roots),
	]);
	const displayRoot =
		inboxWorkspaceRoot && isInsideRoot(inboxWorkspaceRoot, absolutePath)
			? inboxWorkspaceRoot
			: storeRoot;
	return {
		docId,
		path: absolutePath,
		relativePath: toWorkspaceRelativePath(displayRoot, absolutePath),
		threads,
	};
}

function isInsideRoot(root: string, absolutePath: string): boolean {
	const relative = nodePath.relative(root, absolutePath);
	return !relative.startsWith("..") && !nodePath.isAbsolute(relative);
}
