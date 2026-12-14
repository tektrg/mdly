/**
 * Inbox model: pure functions from raw comment threads to the rows the Inbox
 * shows (build, filter, sort, count). No React, no IPC — shared by the Mac
 * Inbox (apps/desktop/src/inbox) and mdly Mobile; tests drive it headless
 * (apps/desktop/src/inbox/inboxModel.test.ts).
 */
import type { CommentAuthor } from "@mdly/doc-comments";

export type { CommentAuthor };

export type CommentThreadEventKind =
	| "thread-opened"
	| "replied"
	| "resolved"
	| "reopened"
	| "deleted";

/** The store's event shape, as far as the Inbox reads it. */
export type CommentThreadEvent = {
	id: string;
	kind: CommentThreadEventKind;
	by: CommentAuthor;
	text?: string;
};

/**
 * One note's threads in the Inbox. `path` is null when the note was deleted.
 * Threads are the store's raw shape: `events` starts with the opener. Kept
 * structural (only what the Inbox reads) so the Mac's IPC type and the
 * phone's locally built documents both fit.
 */
export type CommentInboxDocument = {
	docId: string;
	path: string | null;
	relativePath: string | null;
	threads: {
		id: string;
		state: "open" | "resolved" | "deleted";
		opener: {
			id: string;
			by: CommentAuthor;
			anchor: { quote: string };
			text: string;
		};
		events: CommentThreadEvent[];
		anchorResolution?: {
			status: "anchored" | "orphaned" | "fallback-anchored";
		};
	}[];
};

export type InboxSort = "recent" | "oldest" | "document";
export type InboxStateFilter = "open" | "resolved" | "all";
export type InboxAuthorFilter = "anyone" | "me" | "agents";
/** "unread" keeps threads with comments you haven't seen (`inboxRead.ts`). */
export type InboxReadFilter = "all" | "unread";

export interface InboxPrefs {
	sort: InboxSort;
	state: InboxStateFilter;
	author: InboxAuthorFilter;
	read: InboxReadFilter;
}

export const DEFAULT_INBOX_PREFS: InboxPrefs = {
	sort: "recent",
	state: "open",
	author: "anyone",
	read: "all",
};

const SORTS: readonly InboxSort[] = ["recent", "oldest", "document"];
const STATES: readonly InboxStateFilter[] = ["open", "resolved", "all"];
const AUTHORS: readonly InboxAuthorFilter[] = ["anyone", "me", "agents"];
const READS: readonly InboxReadFilter[] = ["all", "unread"];

function pick<T extends string>(
	value: unknown,
	allowed: readonly T[],
	fallback: T,
): T {
	return allowed.includes(value as T) ? (value as T) : fallback;
}

/** Persisted prefs are untrusted: unknown values fall back to the defaults field by field. */
export function sanitizeInboxPrefs(value: unknown): InboxPrefs {
	const raw =
		value && typeof value === "object" && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: {};
	return {
		sort: pick(raw.sort, SORTS, DEFAULT_INBOX_PREFS.sort),
		state: pick(raw.state, STATES, DEFAULT_INBOX_PREFS.state),
		author: pick(raw.author, AUTHORS, DEFAULT_INBOX_PREFS.author),
		read: pick(raw.read, READS, DEFAULT_INBOX_PREFS.read),
	};
}

export function sanitizeInboxPrefsMap(
	value: unknown,
): Record<string, InboxPrefs> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const out: Record<string, InboxPrefs> = {};
	for (const [workspacePath, prefs] of Object.entries(
		value as Record<string, unknown>,
	)) {
		if (workspacePath === "__proto__") continue;
		out[workspacePath] = sanitizeInboxPrefs(prefs);
	}
	return out;
}

export interface InboxMessage {
	id: string;
	by: CommentAuthor;
	kind: CommentThreadEvent["kind"];
	text: string;
	at: number | null;
}

export interface InboxRow {
	/** Stable key: docId + thread id (thread ids are only unique per document). */
	key: string;
	docId: string;
	threadId: string;
	/** Absolute path; null when the note was deleted (can't be opened or replied to). */
	path: string | null;
	relativePath: string | null;
	title: string;
	quote: string;
	state: "open" | "resolved";
	orphaned: boolean;
	openedBy: CommentAuthor;
	latest: { by: CommentAuthor; text: string };
	/** Milliseconds since epoch, from the newest event id; null if no id carries a time. */
	lastActivity: number | null;
	replyCount: number;
	messages: InboxMessage[];
}

const ID_TIME_WIDTH = 9;

/**
 * Comment events carry no timestamp field, but their ids do: doc-history's
 * `generateId` starts every id with a 9-char base36 millisecond timestamp.
 * Anything that doesn't parse to a plausible time returns null.
 */
export function eventTime(id: string): number | null {
	if (typeof id !== "string" || id.length < ID_TIME_WIDTH) return null;
	const head = id.slice(0, ID_TIME_WIDTH);
	if (!/^[0-9a-z]+$/.test(head)) return null;
	const ms = Number.parseInt(head, 36);
	// 2000-01-01 .. 2200-01-01: rejects ids from other generators.
	return ms > 946_684_800_000 && ms < 7_258_118_400_000 ? ms : null;
}

export function documentTitle(relativePath: string | null): string {
	if (!relativePath) return "Deleted note";
	const base = relativePath.split("/").pop() ?? relativePath;
	return base.replace(/\.(md|markdown|mdx)$/i, "") || base;
}

function isAuthor(value: unknown): value is CommentAuthor {
	return (
		!!value &&
		typeof value === "object" &&
		typeof (value as CommentAuthor).id === "string" &&
		typeof (value as CommentAuthor).kind === "string"
	);
}

/** One row per non-deleted thread. Malformed threads (no opener, no author) are skipped, never thrown on. */
export function buildInboxRows(
	documents: readonly CommentInboxDocument[],
): InboxRow[] {
	const rows: InboxRow[] = [];
	for (const document of documents) {
		if (!document || !Array.isArray(document.threads)) continue;
		for (const thread of document.threads) {
			const row = buildRow(document, thread);
			if (row) rows.push(row);
		}
	}
	return rows;
}

function buildRow(
	document: CommentInboxDocument,
	thread: CommentInboxDocument["threads"][number],
): InboxRow | null {
	if (!thread || typeof thread.id !== "string") return null;
	if (thread.state !== "open" && thread.state !== "resolved") return null;
	const opener = thread.opener;
	if (!opener || !isAuthor(opener.by) || typeof opener.id !== "string") {
		return null;
	}
	const messages: InboxMessage[] = [
		{
			id: opener.id,
			by: opener.by,
			kind: "thread-opened",
			text: typeof opener.text === "string" ? opener.text : "",
			at: eventTime(opener.id),
		},
	];
	// The store's `events` starts with the opener; drop it by id, not index.
	for (const event of Array.isArray(thread.events) ? thread.events : []) {
		if (!event || event.id === opener.id || !isAuthor(event.by)) continue;
		messages.push({
			id: event.id,
			by: event.by,
			kind: event.kind,
			text: typeof event.text === "string" ? event.text : "",
			at: eventTime(event.id),
		});
	}
	const withText = messages.filter(
		(message) => message.kind === "thread-opened" || message.kind === "replied",
	);
	const latestMessage = withText[withText.length - 1] ?? messages[0];
	let lastActivity: number | null = null;
	for (const message of messages) {
		if (
			message.at !== null &&
			(lastActivity === null || message.at > lastActivity)
		) {
			lastActivity = message.at;
		}
	}
	return {
		key: `${document.docId}/${thread.id}`,
		docId: document.docId,
		threadId: thread.id,
		path: document.path,
		relativePath: document.relativePath,
		title: documentTitle(document.relativePath),
		quote: typeof opener.anchor?.quote === "string" ? opener.anchor.quote : "",
		state: thread.state,
		orphaned:
			document.path !== null && thread.anchorResolution?.status === "orphaned",
		openedBy: opener.by,
		latest: { by: latestMessage.by, text: latestMessage.text },
		lastActivity,
		replyCount: messages.filter((message) => message.kind === "replied").length,
		messages,
	};
}

export function isMe(author: CommentAuthor, me: CommentAuthor | null): boolean {
	return me !== null && author.kind === me.kind && author.id === me.id;
}

/**
 * "Author" filters by who started the thread. "Unread" keeps the keys in
 * `unread` (from `unreadKeys`, inboxRead.ts); no set means nothing is unread.
 */
export function filterInboxRows(
	rows: readonly InboxRow[],
	prefs: Pick<InboxPrefs, "state" | "author"> & { read?: InboxReadFilter },
	me: CommentAuthor | null,
	unread: ReadonlySet<string> = new Set(),
): InboxRow[] {
	return rows.filter((row) => {
		if (prefs.read === "unread" && !unread.has(row.key)) return false;
		// "Open" keeps resolved threads too: they sink below, faded, instead of vanishing.
		if (prefs.state === "resolved" && row.state !== "resolved") return false;
		if (prefs.author === "me") return isMe(row.openedBy, me);
		if (prefs.author === "agents") return row.openedBy.kind === "agent";
		return true;
	});
}

function byTimeDesc(a: InboxRow, b: InboxRow): number {
	return (
		(b.lastActivity ?? 0) - (a.lastActivity ?? 0) || a.key.localeCompare(b.key)
	);
}

export function sortInboxRows(
	rows: readonly InboxRow[],
	sort: InboxSort,
): InboxRow[] {
	const sorted = [...rows];
	if (sort === "recent") sorted.sort(byTimeDesc);
	else if (sort === "oldest") sorted.sort((a, b) => -byTimeDesc(a, b));
	else {
		// Deleted notes (no path) sink to the end; inside a note, newest first.
		sorted.sort((a, b) => {
			if (a.relativePath === null && b.relativePath !== null) return 1;
			if (b.relativePath === null && a.relativePath !== null) return -1;
			return (
				(a.relativePath ?? a.docId).localeCompare(b.relativePath ?? b.docId) ||
				byTimeDesc(a, b)
			);
		});
	}
	return sorted;
}

export function visibleInboxRows(
	rows: readonly InboxRow[],
	prefs: InboxPrefs,
	me: CommentAuthor | null,
	unread?: ReadonlySet<string>,
): InboxRow[] {
	const sorted = sortInboxRows(
		filterInboxRows(rows, prefs, me, unread),
		prefs.sort,
	);
	if (prefs.state !== "open") return sorted;
	return [
		...sorted.filter((row) => row.state === "open"),
		...sorted.filter((row) => row.state !== "open"),
	];
}

export function countOpenThreads(rows: readonly InboxRow[]): number {
	return rows.reduce((count, row) => count + (row.state === "open" ? 1 : 0), 0);
}

/** Badge text: hidden at 0, capped at 99+. */
export function badgeLabel(count: number): string | null {
	if (count <= 0) return null;
	return count > 99 ? "99+" : String(count);
}

export function authorLabel(
	author: CommentAuthor,
	me: CommentAuthor | null,
): string {
	if (isMe(author, me)) return "You";
	if (author.kind === "agent") return author.label?.trim() || "AI agent";
	return author.label?.trim() || "Someone";
}

export function relativeTime(at: number | null, now: number): string {
	if (at === null) return "";
	const seconds = Math.max(0, Math.round((now - at) / 1000));
	if (seconds < 60) return "just now";
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.round(hours / 24);
	if (days < 30) return `${days}d ago`;
	const months = Math.round(days / 30);
	if (months < 12) return `${months}mo ago`;
	return `${Math.round(months / 12)}y ago`;
}

/** Empty-state text for the current filter. */
export function emptyLabel(prefs: InboxPrefs): string {
	if (prefs.read === "unread") return "You're all caught up";
	if (prefs.state === "open") return "No open comments";
	if (prefs.state === "resolved") return "No resolved comments";
	return "No comments yet";
}

/** Keyboard step between rows, clamped (no wrap). */
export function stepRow(
	rows: readonly InboxRow[],
	currentKey: string | null,
	delta: 1 | -1,
): string | null {
	if (rows.length === 0) return null;
	const index = rows.findIndex((row) => row.key === currentKey);
	if (index === -1) return rows[delta === 1 ? 0 : rows.length - 1].key;
	const next = Math.min(rows.length - 1, Math.max(0, index + delta));
	return rows[next].key;
}

/**
 * Merges a fresh full listing with documents refreshed one-by-one while it
 * ran: a document refreshed after the listing started (`seq > startedSeq`)
 * is newer than what the listing read, so it wins.
 */
export function mergeFullListing<D extends CommentInboxDocument>(
	listing: readonly D[],
	current: Readonly<Record<string, { seq: number; document: D }>>,
	startedSeq: number,
): Record<string, { seq: number; document: D }> {
	const next: Record<string, { seq: number; document: D }> = {};
	for (const document of listing) {
		next[document.docId] = { seq: startedSeq, document };
	}
	for (const [docId, entry] of Object.entries(current)) {
		if (entry.seq > startedSeq) next[docId] = entry;
	}
	return next;
}

// --- inline actions (reply / resolve / reopen) -------------------------------

export type InboxActionOp =
	| { kind: "reply"; text: string }
	| { kind: "resolve" }
	| { kind: "reopen" };

/**
 * One status owner per thread for the Inbox's inline actions. Failure is a
 * state (shown with Retry), never a toast that vanishes with the user's text:
 * the reply draft lives separately and is only cleared on success.
 */
export type InboxActionState =
	| { status: "idle" }
	| { status: "pending"; op: InboxActionOp }
	| { status: "failed"; op: InboxActionOp; message: string };

export const IDLE_ACTION: InboxActionState = { status: "idle" };

/** Single-flight: a thread with an action in flight accepts no other. */
export function canStartAction(state: InboxActionState | undefined): boolean {
	return state?.status !== "pending";
}

/** Why an action can't run on this row, or null when it can. */
export function actionBlockedReason(
	row: InboxRow,
	op: InboxActionOp,
): string | null {
	if (row.path === null)
		return "This note was deleted, so its thread is read-only.";
	if (op.kind === "reply" && op.text.trim().length === 0)
		return "Write a reply first.";
	if (op.kind === "resolve" && row.state === "resolved")
		return "Already resolved.";
	if (op.kind === "reopen" && row.state === "open") return "Already open.";
	return null;
}

export const PENDING_MESSAGE_ID = "pending";

/** The row as it will look once a pending action lands (optimistic view). */
export function applyPendingAction(
	row: InboxRow,
	action: InboxActionState | undefined,
	me: CommentAuthor | null,
): InboxRow {
	if (!action || action.status !== "pending") return row;
	const { op } = action;
	if (op.kind === "resolve") return { ...row, state: "resolved" };
	if (op.kind === "reopen") return { ...row, state: "open" };
	const by: CommentAuthor = me ?? { kind: "human", id: "", label: "You" };
	return {
		...row,
		latest: { by, text: op.text },
		replyCount: row.replyCount + 1,
		messages: [
			...row.messages,
			{ id: PENDING_MESSAGE_ID, by, kind: "replied", text: op.text, at: null },
		],
	};
}
