import { describe, expect, it } from "vitest";
import { buildInboxRows, visibleInboxRows } from "../src/inbox.js";
import { buildWorkspaceInbox, commentDocIds } from "../src/workspaceInbox.js";

const human = { kind: "human" as const, id: "u1", label: "Ann" };
// Ids start with a 9-char base36 ms timestamp (doc-history generateId).
const t = (ms: number, s: string) => `${ms.toString(36).padStart(9, "0")}${s}`;
const T0 = Date.UTC(2026, 11, 1);

function log(lines: object[]): { content: string } {
	return { content: `${lines.map((l) => JSON.stringify(l)).join("\n")}\n` };
}

function sidecars() {
	const open1 = t(T0, "a");
	const open2 = t(T0 + 5000, "b");
	return {
		".mdly/history/index.jsonl": log([
			{
				id: "i1",
				event: "assign",
				docId: "doc1",
				path: "notes/plan.md",
				at: 1,
			},
			{ id: "i2", event: "assign", docId: "doc2", path: "old.md", at: 1 },
		]),
		".mdly/comments/doc1.jsonl": log([
			{
				id: open1,
				threadId: open1,
				kind: "thread-opened",
				prev: null,
				by: human,
				anchor: { from: 0, to: 4, quote: "Plan", mode: "quote" },
				text: "Why?",
			},
		]),
		".mdly/comments/doc1 2.jsonl": log([
			{
				id: t(T0 + 9000, "c"),
				threadId: open1,
				kind: "replied",
				prev: open1,
				by: { kind: "human", id: "u2", label: "Bo" },
				text: "Because",
			},
		]),
		".mdly/comments/doc2.jsonl": log([
			{
				id: open2,
				threadId: open2,
				kind: "thread-opened",
				prev: null,
				by: human,
				anchor: { from: 0, to: 1, quote: "x", mode: "quote" },
				text: "old",
			},
			{
				id: t(T0 + 6000, "d"),
				threadId: open2,
				kind: "resolved",
				prev: open2,
				by: human,
			},
		]),
		".mdly/comments/nested/ignored.jsonl": log([]),
	};
}

describe("workspace inbox from synced sidecars", () => {
	it("finds docIds across slots, forks and conflict copies", () => {
		expect(
			commentDocIds({
				".mdly/comments/a.jsonl": { content: "" },
				".mdly/comments/a (3).jsonl": { content: "" },
				".mdly/comments/b 2.jsonl": { content: "" },
				".mdly/comments/c.jsonl.conflict-123": { content: "" },
				"notes/x.md": { content: "" },
			}),
		).toEqual(["a", "b", "c"]);
	});

	it("merges device-slot logs into one thread, maps docs to live paths, deleted notes get null", async () => {
		const docs = await buildWorkspaceInbox(
			sidecars(),
			new Set(["notes/plan.md"]),
		);
		const rows = buildInboxRows(docs);
		const plan = rows.find((r) => r.docId === "doc1");
		expect(plan).toMatchObject({
			path: "notes/plan.md",
			title: "plan",
			quote: "Plan",
			state: "open",
			replyCount: 1,
			orphaned: false,
		});
		expect(plan?.latest.text).toBe("Because");
		const old = rows.find((r) => r.docId === "doc2");
		expect(old).toMatchObject({
			path: null,
			state: "resolved",
			title: "Deleted note",
		});

		const open = visibleInboxRows(
			rows,
			{ sort: "recent", state: "open", author: "anyone" },
			null,
		);
		// "Open" lists open threads first, resolved ones below (faded in the UI).
		expect(open.map((r) => [r.docId, r.state])).toEqual([
			["doc1", "open"],
			["doc2", "resolved"],
		]);
		const all = visibleInboxRows(
			rows,
			{ sort: "recent", state: "all", author: "anyone" },
			null,
		);
		expect(all.map((r) => r.docId)).toEqual(["doc1", "doc2"]);
	});

	it("garbage log lines are skipped, never thrown", async () => {
		const docs = await buildWorkspaceInbox(
			{
				".mdly/comments/z.jsonl": {
					content: 'not json\n{"kind":"$(echo INJECTED)"}\n',
				},
			},
			new Set(),
		);
		expect(buildInboxRows(docs)).toEqual([]);
	});
});
