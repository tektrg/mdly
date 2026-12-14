import { describe, expect, it } from "vitest";
import { buildInboxRows, type CommentInboxDocument } from "../src/inbox.js";
import {
	countUnread,
	initialReadState,
	isUnread,
	markAllRead,
	markRead,
	markUnread,
	pruneReadState,
	sanitizeReadStateMap,
	unreadKeys,
} from "../src/inboxRead.js";

const me = { kind: "human" as const, id: "me" };
const other = { kind: "agent" as const, id: "bot" };
const T0 = Date.UTC(2026, 0, 1);
const id = (ms: number, tag: string) =>
	`${ms.toString(36).padStart(9, "0")}${tag}`;

function doc(
	threads: {
		tid: string;
		opener: [number, typeof me | typeof other];
		replies?: [number, typeof me | typeof other][];
		state?: "open" | "resolved" | "deleted";
	}[],
): CommentInboxDocument {
	return {
		docId: "d",
		path: "/ws/a.md",
		relativePath: "a.md",
		threads: threads.map((t) => {
			const openerId = id(t.opener[0], `o${t.tid}`);
			return {
				id: t.tid,
				state: t.state ?? "open",
				opener: {
					id: openerId,
					by: t.opener[1],
					anchor: { quote: "q" },
					text: "hi",
				},
				events: [
					{
						id: openerId,
						kind: "thread-opened" as const,
						by: t.opener[1],
						text: "hi",
					},
					...(t.replies ?? []).map(([at, by], i) => ({
						id: id(at, `r${t.tid}${i}`),
						kind: "replied" as const,
						by,
						text: "re",
					})),
				],
			};
		}),
	};
}

const rowsOf = (d: CommentInboxDocument) => buildInboxRows([d]);

describe("inbox read state", () => {
	it("first run: existing threads are read, later comments are unread", () => {
		const state = initialReadState(T0 + 100);
		const [old] = rowsOf(doc([{ tid: "a", opener: [T0, other] }]));
		expect(isUnread(old, state, me)).toBe(false);
		const [fresh] = rowsOf(
			doc([{ tid: "a", opener: [T0, other], replies: [[T0 + 200, other]] }]),
		);
		expect(isUnread(fresh, state, me)).toBe(true);
	});

	it("your own comment never makes a thread unread", () => {
		const state = initialReadState(T0);
		const [row] = rowsOf(
			doc([{ tid: "a", opener: [T0 + 10, me], replies: [[T0 + 20, me]] }]),
		);
		expect(isUnread(row, state, me)).toBe(false);
	});

	it("opening marks read; a newer comment from someone else makes it unread again", () => {
		let state = initialReadState(T0);
		const [row] = rowsOf(doc([{ tid: "a", opener: [T0 + 10, other] }]));
		expect(isUnread(row, state, me)).toBe(true);
		state = markRead(state, row, T0 + 50);
		expect(isUnread(row, state, me)).toBe(false);
		const [later] = rowsOf(
			doc([
				{ tid: "a", opener: [T0 + 10, other], replies: [[T0 + 60, other]] },
			]),
		);
		expect(isUnread(later, state, me)).toBe(true);
	});

	it("clock skew: a comment stamped in the future is cleared by marking read", () => {
		let state = initialReadState(T0);
		const future = T0 + 3_600_000;
		const [row] = rowsOf(doc([{ tid: "a", opener: [future, other] }]));
		expect(isUnread(row, state, me)).toBe(true);
		state = markRead(state, row, T0 + 5);
		expect(isUnread(row, state, me)).toBe(false);
	});

	it("mark unread works even on a thread with only your comments", () => {
		const state = markUnread(
			initialReadState(T0 + 100),
			rowsOf(doc([{ tid: "a", opener: [T0, me] }]))[0],
		);
		const [row] = rowsOf(doc([{ tid: "a", opener: [T0, me] }]));
		expect(isUnread(row, state, me)).toBe(true);
		expect(isUnread(row, markRead(state, row, T0 + 200), me)).toBe(false);
	});

	it("mark all read, count and keys", () => {
		const rows = rowsOf(
			doc([
				{ tid: "a", opener: [T0 + 10, other] },
				{ tid: "b", opener: [T0 + 10, other], state: "resolved" },
				{ tid: "c", opener: [T0 + 10, me] },
			]),
		);
		const state = initialReadState(T0);
		expect(countUnread(rows, state, me)).toBe(2);
		expect([...unreadKeys(rows, state, me)].sort()).toEqual(["d/a", "d/b"]);
		expect(countUnread(rows, markAllRead(state, rows, T0 + 20), me)).toBe(0);
	});

	it("deleted threads are pruned and don't count", () => {
		const d = doc([
			{ tid: "a", opener: [T0 + 10, other] },
			{ tid: "gone", opener: [T0 + 10, other], state: "deleted" },
		]);
		const rows = rowsOf(d);
		expect(rows).toHaveLength(1);
		let state = initialReadState(T0);
		state = markRead(state, rows[0], T0 + 20);
		state = { ...state, seen: { ...state.seen, "d/gone": T0 + 20 } };
		expect(Object.keys(pruneReadState(state, rows).seen)).toEqual(["d/a"]);
		expect(countUnread(rows, initialReadState(T0), me)).toBe(1);
	});

	it("comments with no parseable time never mark a thread unread", () => {
		const d = doc([{ tid: "a", opener: [T0, other] }]);
		d.threads[0].opener.id = "nope";
		d.threads[0].events[0].id = "nope";
		expect(isUnread(rowsOf(d)[0], initialReadState(T0 - 1000), me)).toBe(false);
	});

	it("sanitizes persisted state", () => {
		expect(sanitizeReadStateMap(null)).toEqual({});
		expect(
			sanitizeReadStateMap({
				"/ws": { since: T0, seen: { "d/a": T0, bad: "x", neg: -5 } },
				"/bad": { since: "x" },
				__proto__: { since: 1, seen: {} },
			}),
		).toEqual({ "/ws": { since: T0, seen: { "d/a": T0 } } });
	});
});
