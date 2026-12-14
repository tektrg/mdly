import { describe, expect, it } from "vitest";
import type { CommentAuthor, CommentInboxDocument } from "../desktopApi/types";
import {
	actionBlockedReason,
	applyPendingAction,
	authorLabel,
	badgeLabel,
	buildInboxRows,
	canStartAction,
	countOpenThreads,
	DEFAULT_INBOX_PREFS,
	documentTitle,
	emptyLabel,
	eventTime,
	IDLE_ACTION,
	mergeFullListing,
	PENDING_MESSAGE_ID,
	relativeTime,
	sanitizeInboxPrefs,
	sanitizeInboxPrefsMap,
	stepRow,
	visibleInboxRows,
} from "./inboxModel";

const me: CommentAuthor = { kind: "human", id: "me-1", label: "trung" };
const agent: CommentAuthor = { kind: "agent", id: "a-1", label: "Claude" };
const other: CommentAuthor = { kind: "human", id: "o-1", label: "Ana" };

/** An id in doc-history's shape: 9-char base36 ms timestamp + suffix. */
function idAt(ms: number, suffix = "00abcdef"): string {
	return ms.toString(36).padStart(9, "0") + suffix;
}

const T0 = Date.UTC(2026, 10, 1);

function thread(
	id: string,
	opts: {
		by?: CommentAuthor;
		state?: "open" | "resolved" | "deleted";
		quote?: string;
		openedAt?: number;
		replies?: { at: number; by: CommentAuthor; text: string }[];
		orphaned?: boolean;
	} = {},
): CommentInboxDocument["threads"][number] {
	const openerId = idAt(opts.openedAt ?? T0, `${id}op`);
	const by = opts.by ?? me;
	return {
		id: openerId,
		opener: {
			id: openerId,
			by,
			text: `opened ${id}`,
			anchor: { from: 0, to: 1, quote: opts.quote ?? "quoted", mode: "quote" },
		},
		events: [
			{
				id: openerId,
				kind: "thread-opened",
				by,
				text: `opened ${id}`,
				prev: null,
			},
			...(opts.replies ?? []).map((reply, index) => ({
				id: idAt(reply.at, `${id}r${index}`),
				kind: "replied" as const,
				by: reply.by,
				text: reply.text,
				prev: openerId,
			})),
		],
		state: opts.state ?? "open",
		anchorResolution: { status: opts.orphaned ? "orphaned" : "anchored" },
	};
}

function doc(
	docId: string,
	relativePath: string | null,
	threads: CommentInboxDocument["threads"],
): CommentInboxDocument {
	return {
		docId,
		path: relativePath ? `/ws/${relativePath}` : null,
		relativePath,
		threads,
	};
}

describe("eventTime", () => {
	it("decodes the id's base36 ms prefix", () => {
		expect(eventTime(idAt(T0))).toBe(T0);
	});
	it("returns null for ids that are not time-prefixed", () => {
		expect(eventTime("short")).toBeNull();
		expect(eventTime("ZZZZ-not-an-id")).toBeNull();
		expect(eventTime("000000000abc")).toBeNull();
	});
});

describe("buildInboxRows", () => {
	it("builds one row per thread with latest message, reply count and activity", () => {
		const rows = buildInboxRows([
			doc("d1", "notes/Plan.md", [
				thread("a", {
					by: me,
					replies: [
						{ at: T0 + 1000, by: agent, text: "done" },
						{ at: T0 + 2000, by: other, text: "thanks" },
					],
				}),
			]),
		]);
		expect(rows).toHaveLength(1);
		const row = rows[0];
		expect(row.title).toBe("Plan");
		expect(row.replyCount).toBe(2);
		expect(row.latest).toEqual({ by: other, text: "thanks" });
		expect(row.lastActivity).toBe(T0 + 2000);
		// opener is not counted twice
		expect(row.messages).toHaveLength(3);
	});

	it("skips deleted and malformed threads without throwing", () => {
		const broken = { id: "x", state: "open" } as never;
		const noAuthor = {
			...thread("b"),
			opener: { ...thread("b").opener, by: null },
		} as never;
		const rows = buildInboxRows([
			doc("d1", "a.md", [thread("a", { state: "deleted" }), broken, noAuthor]),
			null as never,
		]);
		expect(rows).toEqual([]);
	});

	it("marks orphaned threads, but not for a deleted note", () => {
		const rows = buildInboxRows([
			doc("d1", "a.md", [thread("a", { orphaned: true })]),
			doc("d2", null, [thread("b", { orphaned: true })]),
		]);
		expect(rows.map((r) => r.orphaned)).toEqual([true, false]);
		expect(rows[1].title).toBe("Deleted note");
		expect(rows[1].path).toBeNull();
	});
});

describe("filter + sort", () => {
	const rows = buildInboxRows([
		doc("d1", "b.md", [
			thread("mine", { by: me, openedAt: T0 }),
			thread("agent", { by: agent, openedAt: T0 + 5000, state: "resolved" }),
		]),
		doc("d2", "a.md", [thread("other", { by: other, openedAt: T0 + 3000 })]),
		doc("d3", null, [thread("gone", { by: me, openedAt: T0 + 9000 })]),
	]);
	const keys = (list: { threadId: string }[]) =>
		list.map((r) => r.threadId.slice(9, -2));

	it("defaults to open threads newest first, then resolved ones below", () => {
		expect(keys(visibleInboxRows(rows, DEFAULT_INBOX_PREFS, me))).toEqual([
			"gone",
			"other",
			"mine",
			"agent",
		]);
	});
	it("resolved / all", () => {
		expect(
			keys(
				visibleInboxRows(
					rows,
					{ ...DEFAULT_INBOX_PREFS, state: "resolved" },
					me,
				),
			),
		).toEqual(["agent"]);
		expect(
			visibleInboxRows(rows, { ...DEFAULT_INBOX_PREFS, state: "all" }, me),
		).toHaveLength(4);
	});
	it("author me / agents", () => {
		const all = { ...DEFAULT_INBOX_PREFS, state: "all" as const };
		expect(keys(visibleInboxRows(rows, { ...all, author: "me" }, me))).toEqual([
			"gone",
			"mine",
		]);
		expect(
			keys(visibleInboxRows(rows, { ...all, author: "agents" }, me)),
		).toEqual(["agent"]);
		// no identity yet: "me" matches nothing rather than everything
		expect(visibleInboxRows(rows, { ...all, author: "me" }, null)).toEqual([]);
		const unreadOnly = { ...all, read: "unread" as const };
		expect(visibleInboxRows(rows, unreadOnly, me)).toEqual([]);
		expect(
			keys(visibleInboxRows(rows, unreadOnly, me, new Set([rows[0].key]))),
		).toEqual(keys([rows[0]]));
	});
	it("oldest and by document (deleted notes last)", () => {
		const all = { ...DEFAULT_INBOX_PREFS, state: "all" as const };
		expect(
			keys(visibleInboxRows(rows, { ...all, sort: "oldest" }, me)),
		).toEqual(["mine", "other", "agent", "gone"]);
		expect(
			keys(visibleInboxRows(rows, { ...all, sort: "document" }, me)),
		).toEqual(["other", "agent", "mine", "gone"]);
	});
	it("counts open threads", () => {
		expect(countOpenThreads(rows)).toBe(3);
	});
});

describe("labels", () => {
	it("author label", () => {
		expect(authorLabel(me, me)).toBe("You");
		expect(authorLabel({ kind: "agent", id: "x" }, me)).toBe("AI agent");
		expect(authorLabel(agent, me)).toBe("Claude");
		expect(authorLabel(other, me)).toBe("Ana");
		expect(authorLabel({ kind: "human", id: "z" }, me)).toBe("Someone");
	});
	it("badge hides at zero and caps at 99+", () => {
		expect(badgeLabel(0)).toBeNull();
		expect(badgeLabel(7)).toBe("7");
		expect(badgeLabel(100)).toBe("99+");
	});
	it("relative time", () => {
		expect(relativeTime(null, T0)).toBe("");
		expect(relativeTime(T0, T0 + 10_000)).toBe("just now");
		expect(relativeTime(T0, T0 + 5 * 60_000)).toBe("5m ago");
		expect(relativeTime(T0, T0 + 3 * 3_600_000)).toBe("3h ago");
		expect(relativeTime(T0, T0 + 2 * 86_400_000)).toBe("2d ago");
	});
	it("titles and empty states", () => {
		expect(documentTitle("x/y/Note.md")).toBe("Note");
		expect(documentTitle(null)).toBe("Deleted note");
		expect(emptyLabel(DEFAULT_INBOX_PREFS)).toBe("No open comments");
	});
});

describe("prefs", () => {
	it("sanitizes field by field", () => {
		expect(sanitizeInboxPrefs({ sort: "oldest", state: "bogus" })).toEqual({
			sort: "oldest",
			state: "open",
			author: "anyone",
			read: "all",
		});
		expect(sanitizeInboxPrefs({ read: "unread" }).read).toBe("unread");
		expect(sanitizeInboxPrefs(null)).toEqual(DEFAULT_INBOX_PREFS);
		expect(sanitizeInboxPrefsMap([1])).toEqual({});
		expect(Object.keys(sanitizeInboxPrefsMap({ "/ws": {} }))).toEqual(["/ws"]);
	});
});

describe("stepRow", () => {
	const rows = buildInboxRows([doc("d", "a.md", [thread("a"), thread("b")])]);
	it("moves and clamps", () => {
		expect(stepRow([], null, 1)).toBeNull();
		expect(stepRow(rows, null, 1)).toBe(rows[0].key);
		expect(stepRow(rows, rows[0].key, 1)).toBe(rows[1].key);
		expect(stepRow(rows, rows[1].key, 1)).toBe(rows[1].key);
		expect(stepRow(rows, rows[0].key, -1)).toBe(rows[0].key);
	});
});

describe("mergeFullListing", () => {
	it("keeps per-document refreshes newer than the listing", () => {
		const stale = doc("d1", "a.md", []);
		const fresh = doc("d1", "a.md", [thread("new")]);
		const merged = mergeFullListing(
			[stale, doc("d2", "b.md", [])],
			{
				d1: { seq: 5, document: fresh },
				d3: { seq: 1, document: doc("d3", "c.md", []) },
			},
			3,
		);
		expect(merged.d1.document).toBe(fresh);
		expect(merged.d2.seq).toBe(3);
		// d3 was refreshed before the listing began and the listing no longer has it
		expect(merged.d3).toBeUndefined();
	});
});

describe("inline actions", () => {
	const [row] = buildInboxRows([doc("d", "a.md", [thread("a")])]);
	const [deleted] = buildInboxRows([doc("x", null, [thread("b")])]);

	it("blocks what can't run, with a reason", () => {
		expect(actionBlockedReason(row, { kind: "reply", text: "  " })).toBe(
			"Write a reply first.",
		);
		expect(actionBlockedReason(row, { kind: "reopen" })).toBe("Already open.");
		expect(actionBlockedReason(row, { kind: "resolve" })).toBeNull();
		expect(actionBlockedReason(deleted, { kind: "resolve" })).toContain(
			"deleted",
		);
	});

	it("is single-flight", () => {
		expect(canStartAction(undefined)).toBe(true);
		expect(canStartAction(IDLE_ACTION)).toBe(true);
		expect(canStartAction({ status: "pending", op: { kind: "resolve" } })).toBe(
			false,
		);
		expect(
			canStartAction({
				status: "failed",
				op: { kind: "resolve" },
				message: "x",
			}),
		).toBe(true);
	});

	it("shows pending actions optimistically, and nothing for failed ones", () => {
		const replied = applyPendingAction(
			row,
			{ status: "pending", op: { kind: "reply", text: "on it" } },
			me,
		);
		expect(replied.replyCount).toBe(row.replyCount + 1);
		expect(replied.latest).toEqual({ by: me, text: "on it" });
		expect(replied.messages[replied.messages.length - 1]?.id).toBe(
			PENDING_MESSAGE_ID,
		);
		expect(
			applyPendingAction(
				row,
				{ status: "pending", op: { kind: "resolve" } },
				me,
			).state,
		).toBe("resolved");
		expect(
			applyPendingAction(
				row,
				{ status: "failed", op: { kind: "resolve" }, message: "x" },
				me,
			),
		).toBe(row);
	});
});
