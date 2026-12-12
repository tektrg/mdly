import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
	buildInboxRows,
	countOpenThreads,
	DEFAULT_INBOX_PREFS,
	visibleInboxRows,
} from "@mdly/team-view/inbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	commentStoreRootsWithin,
	createAgentThread,
	listAgentThreads,
} from "./agentComments";
import type { AgentToolContext } from "./agentToolContract";
import { inboxDocumentForPath, listInboxDocuments } from "./commentInbox";

// Regression: comments are stored under the LONGEST granted root containing a
// note, and grants persist. A sub-folder once opened on its own (e.g.
// `~/01_Project/AptusFit`) kept every later comment in its own
// `.mdly/comments`, while the Inbox only read the open workspace root's — so
// new comments never appeared in the Inbox.

let base: string;
let workspace: string;
let nested: string;
let outside: string;

beforeEach(async () => {
	base = await fs.mkdtemp(path.join(os.tmpdir(), "comment-inbox-"));
	workspace = path.join(base, "ws");
	nested = path.join(workspace, "Sub Project");
	outside = path.join(base, "elsewhere");
	for (const dir of [workspace, nested, outside]) {
		await fs.mkdir(dir, { recursive: true });
	}
});

afterEach(async () => {
	await fs.rm(base, { recursive: true, force: true });
});

function ctx(roots: string[]): AgentToolContext {
	return {
		grantedRoots: roots,
		actorId: "agent-test",
		openDocumentPath: null,
		notifyCommentsChanged: () => {},
	};
}

async function commentOn(
	absolutePath: string,
	quote: string,
	roots: string[],
): Promise<void> {
	await fs.mkdir(path.dirname(absolutePath), { recursive: true });
	await fs.writeFile(absolutePath, `# Title\n\n${quote} here.\n`, "utf8");
	await createAgentThread(
		{ path: absolutePath, quote, text: `note on ${quote}` },
		ctx(roots),
	);
}

async function dirExists(target: string): Promise<boolean> {
	return fs
		.access(target)
		.then(() => true)
		.catch(() => false);
}

describe("Inbox over nested comment stores", () => {
	it("lists comments kept in a granted sub-folder, with workspace-relative paths", async () => {
		const roots = [workspace, nested, outside];
		await commentOn(path.join(workspace, "top.md"), "top", roots);
		const nestedNote = path.join(nested, "docs", "deep.md");
		await commentOn(nestedNote, "deep", roots);
		await commentOn(path.join(outside, "far.md"), "far", roots);
		// Precondition: the nested note's log really lives in the sub-folder.
		expect(await dirExists(path.join(nested, ".mdly", "comments"))).toBe(true);

		const documents = await listInboxDocuments(workspace, roots);
		const byPath = new Map(documents.map((d) => [d.relativePath, d]));
		expect([...byPath.keys()].sort()).toEqual([
			"Sub Project/docs/deep.md",
			"top.md",
		]);
		// Outside-the-workspace roots stay out of this workspace's Inbox.
		expect(byPath.has("far.md")).toBe(false);
		const deep = byPath.get("Sub Project/docs/deep.md");
		expect(deep?.path).toBe(nestedNote); // open/jump target
		expect(deep?.threads.map((t) => t.opener.anchor.quote)).toEqual(["deep"]);

		// The live per-note refresh agrees with the full listing (same docId +
		// path), so a refresh replaces the row instead of duplicating it.
		const refreshed = await inboxDocumentForPath(nestedNote, roots, workspace);
		expect(refreshed?.docId).toBe(deep?.docId);
		expect(refreshed?.relativePath).toBe("Sub Project/docs/deep.md");

		// Badge and list come from the same rows.
		const rows = buildInboxRows(documents);
		expect(countOpenThreads(rows)).toBe(2);
		expect(
			visibleInboxRows(rows, DEFAULT_INBOX_PREFS, null).filter(
				(row) => row.state === "open",
			),
		).toHaveLength(2);
	});

	it("agent list_threads scope:workspace sees the nested store too", async () => {
		const roots = [workspace, nested];
		await commentOn(path.join(nested, "deep.md"), "deep", roots);
		const result = await listAgentThreads(
			{ scope: "workspace", state: "all", path: path.join(workspace, "x.md") },
			ctx(roots),
		);
		expect(result.documents.map((d) => d.path)).toEqual([
			"Sub Project/deep.md",
		]);
	});

	it("skips a log shadowed by a deeper root (no duplicate rows)", async () => {
		const note = path.join(nested, "shadow.md");
		// Commented while only the workspace was granted → stored at the top.
		await commentOn(note, "old", [workspace]);
		// Later the sub-folder is granted and commented on → its own store.
		await commentOn(note, "new", [workspace, nested]);
		const documents = await listInboxDocuments(workspace, [workspace, nested]);
		expect(documents).toHaveLength(1);
		expect(documents[0].relativePath).toBe("Sub Project/shadow.md");
		expect(documents[0].threads.map((t) => t.opener.anchor.quote)).toEqual([
			"new",
		]);
	});

	it("store roots come from grants only: no directory walk", () => {
		expect(
			commentStoreRootsWithin(workspace, [outside, nested, workspace, base]),
		).toEqual([workspace, nested]);
	});
});
