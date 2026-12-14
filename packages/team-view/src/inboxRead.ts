/**
 * Inbox read state: which comment threads you have seen. Personal, so it is
 * kept locally per workspace (never in the sync server or the shared comment
 * files). Pure: no React, no storage — tests in test/inboxRead.test.ts.
 *
 * `seen` maps an Inbox row key (docId/threadId) to the time you last saw that
 * thread. A thread is unread when someone else commented after that time.
 * `since` is when read tracking started for the workspace: a thread you never
 * opened counts as seen at `since`, so the first run isn't a flood.
 */

import type { CommentAuthor } from "@mdly/doc-comments";
import { type InboxRow, isMe } from "./inbox.js";

export interface InboxReadState {
	since: number;
	seen: Record<string, number>;
}

/** `seen` value meaning "marked unread by hand": unread whatever the comments say. */
const MARKED_UNREAD = 0;

export function initialReadState(now: number): InboxReadState {
	return { since: now, seen: {} };
}

/** Newest comment (opener or reply) by someone other than `me`; null if none carries a time. */
function newestFromOthers(
	row: InboxRow,
	me: CommentAuthor | null,
): number | null {
	let newest: number | null = null;
	for (const message of row.messages) {
		if (message.kind !== "thread-opened" && message.kind !== "replied")
			continue;
		if (message.at === null || isMe(message.by, me)) continue;
		if (newest === null || message.at > newest) newest = message.at;
	}
	return newest;
}

function newestAny(row: InboxRow): number {
	let newest = 0;
	for (const message of row.messages) {
		if (message.at !== null && message.at > newest) newest = message.at;
	}
	return newest;
}

export function isUnread(
	row: InboxRow,
	state: InboxReadState,
	me: CommentAuthor | null,
): boolean {
	const seenAt = state.seen[row.key] ?? state.since;
	if (seenAt === MARKED_UNREAD) return true;
	const newest = newestFromOthers(row, me);
	return newest !== null && newest > seenAt;
}

/**
 * Seen now — or at the thread's newest comment if that is later (a comment
 * stamped by a machine whose clock runs ahead), so marking read always clears it.
 */
export function markRead(
	state: InboxReadState,
	row: InboxRow,
	now: number,
): InboxReadState {
	const at = Math.max(now, newestAny(row), 1);
	if (state.seen[row.key] === at) return state;
	return { ...state, seen: { ...state.seen, [row.key]: at } };
}

export function markUnread(
	state: InboxReadState,
	row: InboxRow,
): InboxReadState {
	return { ...state, seen: { ...state.seen, [row.key]: MARKED_UNREAD } };
}

export function markAllRead(
	state: InboxReadState,
	rows: readonly InboxRow[],
	now: number,
): InboxReadState {
	return rows.reduce((next, row) => markRead(next, row, now), state);
}

/** Drops entries for threads that no longer exist (deleted), so the map doesn't grow forever. */
export function pruneReadState(
	state: InboxReadState,
	rows: readonly InboxRow[],
): InboxReadState {
	const live = new Set(rows.map((row) => row.key));
	const seen: Record<string, number> = {};
	let dropped = false;
	for (const [key, at] of Object.entries(state.seen)) {
		if (live.has(key)) seen[key] = at;
		else dropped = true;
	}
	return dropped ? { ...state, seen } : state;
}

export function unreadKeys(
	rows: readonly InboxRow[],
	state: InboxReadState,
	me: CommentAuthor | null,
): Set<string> {
	const keys = new Set<string>();
	for (const row of rows) if (isUnread(row, state, me)) keys.add(row.key);
	return keys;
}

export function countUnread(
	rows: readonly InboxRow[],
	state: InboxReadState,
	me: CommentAuthor | null,
): number {
	return unreadKeys(rows, state, me).size;
}

const validTime = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Persisted state is untrusted: bad workspaces and bad entries are dropped. */
export function sanitizeReadStateMap(
	value: unknown,
): Record<string, InboxReadState> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const out: Record<string, InboxReadState> = {};
	for (const [workspacePath, raw] of Object.entries(
		value as Record<string, unknown>,
	)) {
		if (workspacePath === "__proto__") continue;
		if (!raw || typeof raw !== "object") continue;
		const { since, seen } = raw as { since?: unknown; seen?: unknown };
		if (!validTime(since)) continue;
		const clean: Record<string, number> = {};
		if (seen && typeof seen === "object" && !Array.isArray(seen)) {
			for (const [key, at] of Object.entries(seen as Record<string, unknown>)) {
				if (key !== "__proto__" && validTime(at)) clean[key] = at;
			}
		}
		out[workspacePath] = { since, seen: clean };
	}
	return out;
}
