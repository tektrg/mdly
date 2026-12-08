/**
 * Pure comment-write logic shared by mdly Mobile (and usable by the web):
 * build events, find a thread's head, anchor a new thread to a unique quote
 * (same rules as the desktop agent's `create_thread`), append to a slot log,
 * and overlay not-yet-sent events so the UI is optimistic.
 */
import type {
	AnyCommentEvent,
	CommentAuthor,
	TextAnchor,
} from "@mdly/doc-comments";

/** Same constant the desktop `create_thread` uses for quote context. */
export const QUOTE_CONTEXT_LENGTH = 40;

/**
 * Id generator matching doc-history's shape (`<9 ts><2 counter><6 random>`,
 * base36, time-sortable) with an injectable random source: React Native
 * has no guaranteed `crypto.getRandomValues`.
 */
export function createEventIdGenerator(
	random: () => number = Math.random,
): (now?: number) => string {
	let counter = 0;
	return (now = Date.now()) => {
		counter = (counter + 1) % 36 ** 2;
		let rand = "";
		for (let i = 0; i < 6; i++) rand += Math.floor(random() * 36).toString(36);
		return `${now.toString(36).padStart(9, "0")}${counter.toString(36).padStart(2, "0")}${rand}`;
	};
}

/**
 * Head-event id of a thread: the event no other event references as
 * `prev`, greatest id wins (mirrors `findHead` in doc-comments'
 * commentStore and the web's `threadHeadId`).
 */
export function threadHeadId(
	events: readonly AnyCommentEvent[],
	threadId: string,
): string | null {
	const own = events.filter((e) => e.threadId === threadId);
	if (own.length === 0) return null;
	const referenced = new Set(own.map((e) => e.prev).filter((p) => p !== null));
	let winner: string | null = null;
	for (const e of own) {
		if (referenced.has(e.id)) continue;
		if (winner === null || e.id > winner) winner = e.id;
	}
	return winner;
}

export type ThreadAction =
	| { kind: "open"; anchor: TextAnchor; text: string }
	| { kind: "reply"; threadId: string; text: string }
	| { kind: "resolve"; threadId: string }
	| { kind: "reopen"; threadId: string };

/** Builds the event for an action against the events known so far (incl. pending ones). */
export function buildCommentEvent(
	action: ThreadAction,
	known: readonly AnyCommentEvent[],
	by: CommentAuthor,
	newId: () => string,
): AnyCommentEvent {
	const id = newId();
	switch (action.kind) {
		case "open":
			return {
				id,
				threadId: id,
				kind: "thread-opened",
				prev: null,
				by,
				anchor: action.anchor,
				text: action.text,
			};
		case "reply":
			return {
				id,
				threadId: action.threadId,
				kind: "replied",
				prev: threadHeadId(known, action.threadId),
				by,
				text: action.text,
			};
		case "resolve":
			return {
				id,
				threadId: action.threadId,
				kind: "resolved",
				prev: threadHeadId(known, action.threadId),
				by,
			};
		case "reopen":
			return {
				id,
				threadId: action.threadId,
				kind: "reopened",
				prev: threadHeadId(known, action.threadId),
				by,
			};
	}
}

function countOccurrences(haystack: string, needle: string): number {
	if (needle.length === 0) return 0;
	let count = 0;
	let index = haystack.indexOf(needle);
	while (index !== -1) {
		count++;
		index = haystack.indexOf(needle, index + needle.length);
	}
	return count;
}

export type QuoteAnchorResult =
	| { ok: true; anchor: TextAnchor }
	| { ok: false; reason: "empty" | "not-found" | "ambiguous"; message: string };

/**
 * Quote-mode anchor for a new thread, same rules as the desktop agent's
 * `create_thread`: the quote must occur exactly once in the note's rendered
 * plain text. Offsets are only a search hint (`resolveAnchor` re-searches
 * the quote on every read); a missing or repeated quote is refused, never
 * guessed.
 */
export function anchorForUniqueQuote(
	plainText: string,
	rawQuote: string,
): QuoteAnchorResult {
	const quote = rawQuote.trim();
	if (quote.length === 0)
		return { ok: false, reason: "empty", message: "Select some text first." };
	const count = countOccurrences(plainText, quote);
	if (count === 0)
		return {
			ok: false,
			reason: "not-found",
			message:
				"That text isn't in the saved note anymore. Refresh and try again.",
		};
	if (count > 1)
		return {
			ok: false,
			reason: "ambiguous",
			message: `That text appears ${count} times in this note. Select a longer passage so the comment lands in one place.`,
		};
	const from = plainText.indexOf(quote);
	const to = from + quote.length;
	return {
		ok: true,
		anchor: {
			from,
			to,
			quote,
			mode: "quote",
			contextBefore: plainText.slice(
				Math.max(0, from - QUOTE_CONTEXT_LENGTH),
				from,
			),
			contextAfter: plainText.slice(to, to + QUOTE_CONTEXT_LENGTH),
		},
	};
}

/** Appends JSONL lines to a log body, repairing a missing trailing newline. */
export function appendEventLines(
	base: string,
	events: readonly AnyCommentEvent[],
): string {
	if (events.length === 0) return base;
	const lines = events.map((e) => `${JSON.stringify(e)}\n`).join("");
	return base.length > 0 && !base.endsWith("\n")
		? `${base}\n${lines}`
		: `${base}${lines}`;
}

/**
 * Sidecars with not-yet-sent events appended to their target logs, so
 * threads read through the normal doc-comments path show them at once.
 * Events already present in the log (sent, echo not yet cleared) are not
 * duplicated.
 */
export function withPendingEvents<T extends { content: string }>(
	sidecars: Readonly<Record<string, T>>,
	pending: readonly { logPath: string; event: AnyCommentEvent }[],
): Record<string, { content: string }> {
	const out: Record<string, { content: string }> = { ...sidecars };
	const byPath = new Map<string, AnyCommentEvent[]>();
	for (const p of pending) {
		const list = byPath.get(p.logPath) ?? [];
		list.push(p.event);
		byPath.set(p.logPath, list);
	}
	for (const [path, events] of byPath) {
		const base = out[path]?.content ?? "";
		const fresh = events.filter((e) => !base.includes(`"id":"${e.id}"`));
		out[path] = { content: appendEventLines(base, fresh) };
	}
	return out;
}
