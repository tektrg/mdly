import type { AnyCommentEvent } from "@mdly/doc-comments";
import { describe, expect, it } from "vitest";
import {
	EMPTY_OUTBOX,
	MAX_AUTO_ATTEMPTS,
	nextToSend,
	type OutboxEvent,
	type OutboxOp,
	type OutboxState,
	outboxReducer,
	pendingFieldChange,
	planSend,
} from "../src/outbox.js";

const run = (events: OutboxEvent[], from: OutboxState = EMPTY_OUTBOX) =>
	events.reduce(outboxReducer, from);

const comment = (id: string, docId = "d1"): OutboxOp => ({
	id,
	ws: "w",
	kind: "comment",
	docId,
	path: "a.md",
	event: {
		id: `e-${id}`,
		threadId: "t",
		kind: "replied",
		prev: null,
		by: { kind: "human", id: "u" },
		text: id,
	} as AnyCommentEvent,
	createdAt: 0,
});
const field = (
	id: string,
	value: string,
	baseValue: string | null = "needs-review",
): OutboxOp => ({
	id,
	ws: "w",
	kind: "field",
	path: "a.md",
	key: "review",
	baseValue,
	value,
	createdAt: 0,
});

describe("outbox state machine", () => {
	it("sends nothing offline, then in enqueue order, one at a time", () => {
		let s = run([
			{ type: "enqueue", op: comment("1") },
			{ type: "enqueue", op: comment("2") },
		]);
		expect(nextToSend(s, false)).toBeNull();
		expect(nextToSend(s, true)?.id).toBe("1");
		s = run([{ type: "started", id: "1" }], s);
		expect(nextToSend(s, true)).toBeNull(); // single-flight
		s = run([{ type: "sent", id: "1" }], s);
		expect(nextToSend(s, true)?.id).toBe("2");
	});

	it("a failed write holds its lane but not other files", () => {
		const s = run([
			{ type: "enqueue", op: comment("1", "d1") },
			{ type: "enqueue", op: comment("2", "d1") },
			{ type: "enqueue", op: comment("3", "d2") },
			{ type: "started", id: "1" },
			{ type: "failed", id: "1", error: "no access" },
		]);
		expect(s.entries[0]?.status).toEqual({
			state: "failed",
			error: "no access",
		});
		expect(nextToSend(s, true)?.id).toBe("3");
		const retried = run([{ type: "retry", id: "1" }], s);
		expect(nextToSend(retried, true)?.id).toBe("1");
	});

	it("offline/hiccup defers; too many in a row becomes failed", () => {
		let s = run([{ type: "enqueue", op: comment("1") }]);
		for (let i = 0; i < MAX_AUTO_ATTEMPTS - 1; i++) {
			s = run(
				[
					{ type: "started", id: "1" },
					{ type: "deferred", id: "1", error: "offline" },
				],
				s,
			);
			expect(s.entries[0]?.status.state).toBe("queued");
		}
		s = run(
			[
				{ type: "started", id: "1" },
				{ type: "deferred", id: "1", error: "offline" },
			],
			s,
		);
		expect(s.entries[0]?.status.state).toBe("failed");
	});

	it("restore re-queues a write that was in flight when the app died", () => {
		const s = run([
			{ type: "enqueue", op: comment("1") },
			{ type: "started", id: "1" },
		]);
		const restored = run([{ type: "restore", entries: s.entries }]);
		expect(nextToSend(restored, true)?.id).toBe("1");
	});

	it("discard never drops an in-flight write; enqueue is idempotent", () => {
		let s = run([
			{ type: "enqueue", op: comment("1") },
			{ type: "enqueue", op: comment("1") },
		]);
		expect(s.entries).toHaveLength(1);
		s = run(
			[
				{ type: "started", id: "1" },
				{ type: "discard", id: "1" },
			],
			s,
		);
		expect(s.entries).toHaveLength(1);
	});

	it("field conflict → keep mine rebases on their value", () => {
		let s = run([
			{ type: "enqueue", op: field("f", "approved") },
			{ type: "started", id: "f" },
			{ type: "conflict", id: "f", theirValue: "done" },
		]);
		expect(nextToSend(s, true)).toBeNull();
		expect(pendingFieldChange(s, "w", "a.md", "Review")?.status).toEqual({
			state: "conflict",
			theirValue: "done",
		});
		// A later pick queues behind it; the blocker stays the one shown.
		const behind = run(
			[{ type: "enqueue", op: field("g", "done", "needs-review") }],
			s,
		);
		expect(pendingFieldChange(behind, "w", "a.md", "review")?.id).toBe("f");
		expect(nextToSend(behind, true)).toBeNull();
		s = run([{ type: "keepMine", id: "f" }], s);
		const e = s.entries[0];
		expect(e?.kind === "field" && e.baseValue).toBe("done");
		expect(nextToSend(s, true)?.id).toBe("f");
	});
});

describe("planSend", () => {
	it("comment: create-guard on a new log, append otherwise, done if already there", () => {
		const op = comment("1");
		expect(planSend(op, null)).toMatchObject({
			kind: "push",
			expectedContentHash: "",
		});
		const appended = planSend(op, {
			content: '{"id":"x"}\n',
			contentHash: "h1",
		});
		expect(appended).toMatchObject({ kind: "push", expectedContentHash: "h1" });
		if (appended.kind === "push")
			expect(appended.content.split("\n")).toHaveLength(3);
		if (appended.kind === "push")
			expect(
				planSend(op, { content: appended.content, contentHash: "h2" }),
			).toEqual({ kind: "done" });
	});
	it("field: re-applies on the current note, conflict when moved, gone when deleted", () => {
		const op = field("f", "approved");
		expect(
			planSend(op, {
				content: "---\nreview: needs-review\n---\nB",
				contentHash: "h",
			}),
		).toEqual({
			kind: "push",
			content: "---\nreview: approved\n---\nB",
			expectedContentHash: "h",
		});
		expect(
			planSend(op, { content: "---\nreview: done\n---\n", contentHash: "h" }),
		).toEqual({
			kind: "conflict",
			theirValue: "done",
		});
		expect(planSend(op, null)).toEqual({ kind: "gone" });
	});
});

describe("send failures", () => {
	it("network and server hiccups defer, refusals fail", async () => {
		const { sendFailureKind, sendFailureMessage } = await import(
			"../src/outbox.js"
		);
		expect([0, 408, 429, 500, 503].map(sendFailureKind)).toEqual([
			"defer",
			"defer",
			"defer",
			"defer",
			"defer",
		]);
		expect([400, 401, 403, 404, 413].map(sendFailureKind)).toEqual([
			"fail",
			"fail",
			"fail",
			"fail",
			"fail",
		]);
		expect(sendFailureMessage(401, "x")).toContain("Sign in again");
	});
});
