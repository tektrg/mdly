import { createHash } from "node:crypto";
import type { AnyCommentEvent, CommentAuthor } from "@mdly/doc-comments";
import { listThreads } from "@mdly/doc-comments";
import { describe, expect, it } from "vitest";
import {
	anchorForUniqueQuote,
	appendEventLines,
	buildCommentEvent,
	createEventIdGenerator,
	threadHeadId,
	withPendingEvents,
} from "../src/commentWrites.js";
import { createMapFileSystem } from "../src/mapFileSystem.js";
import {
	fieldOptions,
	readFieldValue,
	reapplyFieldChange,
	setFrontMatterField,
} from "../src/reviewField.js";
import { sha256Hex } from "../src/sha256.js";

const me: CommentAuthor = { kind: "human", id: "u1", label: "Ann" };

describe("sha256Hex matches node crypto (the Mac's contentHash)", () => {
	for (const text of [
		"",
		"abc",
		"héllo 🌱\n",
		"x".repeat(1000),
		"a".repeat(55),
		"a".repeat(56),
		"a".repeat(64),
	]) {
		it(`len ${text.length}`, () => {
			expect(sha256Hex(text)).toBe(
				createHash("sha256").update(text, "utf8").digest("hex"),
			);
		});
	}
});

describe("comment events", () => {
	const newId = createEventIdGenerator(() => 0.5);
	it("ids are time-sortable and the documented shape", () => {
		const a = newId(1000);
		const b = newId(2000);
		expect(a).toHaveLength(17);
		expect(a < b).toBe(true);
	});

	it("reply/resolve/reopen chain prev onto the current head (pending included)", () => {
		const open = buildCommentEvent(
			{
				kind: "open",
				anchor: { from: 0, to: 1, quote: "a", mode: "quote" },
				text: "hi",
			},
			[],
			me,
			newId,
		);
		const reply = buildCommentEvent(
			{ kind: "reply", threadId: open.id, text: "r" },
			[open],
			me,
			newId,
		);
		expect(reply.prev).toBe(open.id);
		const resolve = buildCommentEvent(
			{ kind: "resolve", threadId: open.id },
			[open, reply],
			me,
			newId,
		);
		expect(resolve.prev).toBe(reply.id);
		expect(threadHeadId([open, reply, resolve], open.id)).toBe(resolve.id);
		const reopen = buildCommentEvent(
			{ kind: "reopen", threadId: open.id },
			[open, reply, resolve],
			me,
			newId,
		);
		expect(reopen.kind).toBe("reopened");
		expect(reopen.prev).toBe(resolve.id);
	});

	it("pending events overlay into threads read the normal way, without duplicates", async () => {
		const open = buildCommentEvent(
			{
				kind: "open",
				anchor: { from: 0, to: 4, quote: "Plan", mode: "quote" },
				text: "first",
			},
			[],
			me,
			newId,
		);
		const path = ".mdly/comments/d1 2.jsonl";
		const sidecars = { [path]: { content: appendEventLines("", [open]) } };
		const reply = buildCommentEvent(
			{ kind: "reply", threadId: open.id, text: "queued" },
			[open],
			me,
			newId,
		);
		const merged = withPendingEvents(sidecars, [
			{ logPath: path, event: open },
			{ logPath: path, event: reply },
		]);
		const threads = await listThreads(
			createMapFileSystem(merged),
			"",
			"d1",
			"",
			{
				readRevisionContent: async () => null,
				flattenDocument: (b: string) => b,
			},
		);
		expect(threads).toHaveLength(1);
		expect(threads[0]?.events.map((e) => e.id)).toEqual([open.id, reply.id]);
	});

	it("appendEventLines repairs a missing trailing newline", () => {
		const e = { id: "x" } as AnyCommentEvent;
		expect(appendEventLines('{"id":"a"}', [e])).toBe(
			'{"id":"a"}\n{"id":"x"}\n',
		);
	});
});

describe("anchorForUniqueQuote (create_thread rules)", () => {
	const text = "Intro line\nThe plan is good\nAnother plan here";
	it("anchors a unique quote with context", () => {
		const r = anchorForUniqueQuote(text, " The plan is good ");
		expect(r.ok).toBe(true);
		if (r.ok) {
			expect(r.anchor).toMatchObject({
				quote: "The plan is good",
				mode: "quote",
				from: 11,
				to: 27,
			});
			expect(r.anchor.contextBefore).toBe("Intro line\n");
		}
	});
	it("refuses a repeated quote with a clear message", () => {
		const r = anchorForUniqueQuote(text, "plan");
		expect(r).toMatchObject({ ok: false, reason: "ambiguous" });
		if (!r.ok) expect(r.message).toContain("2 times");
	});
	it("refuses missing and empty quotes", () => {
		expect(anchorForUniqueQuote(text, "nope")).toMatchObject({
			ok: false,
			reason: "not-found",
		});
		expect(anchorForUniqueQuote(text, "  ")).toMatchObject({
			ok: false,
			reason: "empty",
		});
	});
	it("a hostile-looking quote is just text", () => {
		const r = anchorForUniqueQuote(
			"say $(echo INJECTED) now",
			"$(echo INJECTED)",
		);
		expect(r.ok).toBe(true);
	});
});

describe("review field rewrite", () => {
	it("changes only the value, every other byte untouched", () => {
		const md =
			"---\ntitle: Plan  # keep\nreview: needs-review\ntags:\n  - a\n---\nBody\n";
		expect(setFrontMatterField(md, "review", "approved")).toBe(
			"---\ntitle: Plan  # keep\nreview: approved\ntags:\n  - a\n---\nBody\n",
		);
	});
	it("matches the key case-insensitively and keeps CRLF", () => {
		const md = "---\r\nReview: done\r\n---\r\nB";
		expect(setFrontMatterField(md, "review", "approved")).toBe(
			"---\r\nReview: approved\r\n---\r\nB",
		);
	});
	it("appends when missing, creates a block when there is none", () => {
		expect(setFrontMatterField("---\ntitle: X\n---\nB", "review", "done")).toBe(
			"---\ntitle: X\nreview: done\n---\nB",
		);
		expect(setFrontMatterField("Body", "review", "done")).toBe(
			"---\nreview: done\n---\nBody",
		);
		expect(setFrontMatterField("---\n---\nB", "review", "done")).toBe(
			"---\nreview: done\n---\nB",
		);
	});
	it("fills an empty value", () => {
		expect(
			setFrontMatterField("---\nreview:\nx: 1\n---\n", "review", "done"),
		).toBe("---\nreview: done\nx: 1\n---\n");
	});
	it("quotes values YAML would misread", () => {
		const out = setFrontMatterField("---\nreview: a\n---\n", "review", "yes");
		expect(out).toBe('---\nreview: "yes"\n---\n');
		expect(readFieldValue(out as string, "review")).toBe("yes");
	});
	it("refuses invalid front matter instead of rewriting it", () => {
		expect(
			setFrontMatterField("---\nreview: [unclosed\n---\nB", "review", "done"),
		).toBeNull();
	});
	it("round-trips through readFieldValue", () => {
		const out = setFrontMatterField(
			"---\nreview: x\n---\n",
			"review",
			"changes-requested",
		);
		expect(readFieldValue(out as string, "REVIEW")).toBe("changes-requested");
	});
});

describe("conflict re-apply", () => {
	const theirs =
		"---\nreview: needs-review\ntitle: Edited on Mac\n---\nNew body\n";
	it("re-applies our change on their version when the field didn't move", () => {
		const r = reapplyFieldChange({
			theirs,
			key: "review",
			baseValue: "needs-review",
			ourValue: "approved",
		});
		expect(r).toEqual({
			kind: "apply",
			text: theirs.replace("needs-review", "approved"),
		});
	});
	it("nothing to do when they already set our value", () => {
		expect(
			reapplyFieldChange({
				theirs,
				key: "review",
				baseValue: "done",
				ourValue: "needs-review",
			}),
		).toEqual({ kind: "already" });
	});
	it("real conflict when they changed the field too", () => {
		expect(
			reapplyFieldChange({
				theirs,
				key: "review",
				baseValue: "approved",
				ourValue: "done",
			}),
		).toEqual({ kind: "conflict", theirValue: "needs-review" });
	});
});

describe("fieldOptions (.hubble/schema.json)", () => {
	it("defaults without a file or with a bad one", () => {
		expect(fieldOptions(null)).toEqual([
			"needs-review",
			"changes-requested",
			"approved",
			"done",
		]);
		expect(fieldOptions("{not json")).toHaveLength(4);
	});
	it("uses the workspace options, sanitised", () => {
		expect(
			fieldOptions(
				JSON.stringify({
					fields: {
						Review: { options: [" draft ", "Draft", "ship", 3, null] },
					},
				}),
			),
		).toEqual(["draft", "ship", "3"]);
	});
});
