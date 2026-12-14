import {
	type InboxReadState,
	type InboxRow,
	initialReadState,
	markRead,
	sanitizeReadStateMap,
} from "@mdly/team-view";

/**
 * Phone glue around team-view's inboxRead.ts (the rules live there; this
 * only adapts storage and keys). Pure: tests in test/inboxRead.test.ts.
 */

/** Stored JSON → read state; nothing (or garbage) stored = first run, everything so far counts as read. */
export function restoreReadState(raw: unknown, now: number): InboxReadState {
	return sanitizeReadStateMap({ ws: raw }).ws ?? initialReadState(now);
}

/** The Inbox row key for a thread (same as team-view's buildInboxRows). */
export function threadKey(docId: string, threadId: string): string {
	return `${docId}/${threadId}`;
}

/**
 * Mark a thread read by key (the note screen has no Inbox row). Uses the
 * row when the Inbox already built it, so a clock-ahead comment still clears.
 */
export function markKeyRead(
	state: InboxReadState,
	key: string,
	rows: readonly InboxRow[],
	now: number,
): InboxReadState {
	const row =
		rows.find((r) => r.key === key) ??
		({ key, messages: [] } as unknown as InboxRow);
	return markRead(state, row, now);
}
