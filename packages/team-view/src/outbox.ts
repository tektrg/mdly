/**
 * The phone's write outbox: one pure state machine owns every queued write
 * (comment events, review-field changes). The app persists `entries` in
 * SQLite and only performs what `nextToSend` says; every status change goes
 * through `outboxReducer`.
 *
 * Rules:
 * - Order: writes to the same file go out strictly in enqueue order; a write
 *   that failed or conflicted holds back later writes to that file (never
 *   reordered past it), other files keep flowing.
 * - Single-flight: at most one write is in flight at a time (so also per
 *   thread and per file).
 * - Offline / server hiccup → back to queued (sent again on reconnect);
 *   a refusal → `failed` with the reason, retried only on request; after
 *   MAX_AUTO_ATTEMPTS hiccups in a row → `failed` too.
 * - Nothing is dropped except by `sent` or an explicit `discard`.
 */
import type { AnyCommentEvent } from "@mdly/doc-comments";
import { appendEventLines } from "./commentWrites.js";
import { reapplyFieldChange } from "./reviewField.js";

export const MAX_AUTO_ATTEMPTS = 5;

export type CommentOp = {
	id: string;
	ws: string;
	kind: "comment";
	docId: string;
	/** The note path when queued (for display only; the docId is the identity). */
	path: string;
	event: AnyCommentEvent;
	createdAt: number;
};

export type ReviewOp = {
	id: string;
	ws: string;
	kind: "field";
	path: string;
	key: string;
	/** The field's value the person saw when they changed it. */
	baseValue: string | null;
	value: string;
	createdAt: number;
};

export type OutboxOp = CommentOp | ReviewOp;

export type OutboxStatus =
	| { state: "queued"; lastError?: string }
	| { state: "sending" }
	| { state: "failed"; error: string }
	| { state: "conflict"; theirValue: string | null };

export type OutboxEntry = OutboxOp & { status: OutboxStatus; attempts: number };

export type OutboxState = { entries: OutboxEntry[] };

export const EMPTY_OUTBOX: OutboxState = { entries: [] };

export type OutboxEvent =
	| { type: "enqueue"; op: OutboxOp }
	/** App start: whatever was in flight when the app died is queued again (sends are idempotent-by-id or guarded). */
	| { type: "restore"; entries: OutboxEntry[] }
	| { type: "started"; id: string }
	| { type: "sent"; id: string }
	/** Offline or a server hiccup: try again later. */
	| { type: "deferred"; id: string; error: string }
	/** The server refused it for good (bad request, no access, …). */
	| { type: "failed"; id: string; error: string }
	| { type: "conflict"; id: string; theirValue: string | null }
	| { type: "retry"; id: string }
	/** Conflict resolved as "keep mine": their value becomes the new base. */
	| { type: "keepMine"; id: string }
	| { type: "discard"; id: string };

/** Writes that touch the same server file share a lane. */
export function laneOf(op: OutboxOp): string {
	return op.kind === "comment"
		? `${op.ws}\u0000comments\u0000${op.docId}`
		: `${op.ws}\u0000note\u0000${op.path}`;
}

function update(
	state: OutboxState,
	id: string,
	fn: (e: OutboxEntry) => OutboxEntry | null,
): OutboxState {
	const index = state.entries.findIndex((e) => e.id === id);
	if (index < 0) return state;
	const current = state.entries[index] as OutboxEntry;
	const next = fn(current);
	if (next === current) return state;
	const entries = [...state.entries];
	if (next === null) entries.splice(index, 1);
	else entries[index] = next;
	return { entries };
}

export function outboxReducer(
	state: OutboxState,
	event: OutboxEvent,
): OutboxState {
	switch (event.type) {
		case "enqueue":
			if (state.entries.some((e) => e.id === event.op.id)) return state;
			return {
				entries: [
					...state.entries,
					{ ...event.op, status: { state: "queued" }, attempts: 0 },
				],
			};
		case "restore":
			return {
				entries: event.entries.map((e) =>
					e.status.state === "sending"
						? { ...e, status: { state: "queued" } }
						: e,
				),
			};
		case "started":
			return update(state, event.id, (e) =>
				e.status.state === "queued"
					? { ...e, status: { state: "sending" } }
					: e,
			);
		case "sent":
			return update(state, event.id, (e) =>
				e.status.state === "sending" ? null : e,
			);
		case "deferred":
			return update(state, event.id, (e) => {
				if (e.status.state !== "sending") return e;
				const attempts = e.attempts + 1;
				return attempts >= MAX_AUTO_ATTEMPTS
					? { ...e, attempts, status: { state: "failed", error: event.error } }
					: {
							...e,
							attempts,
							status: { state: "queued", lastError: event.error },
						};
			});
		case "failed":
			return update(state, event.id, (e) =>
				e.status.state === "sending"
					? {
							...e,
							attempts: e.attempts + 1,
							status: { state: "failed", error: event.error },
						}
					: e,
			);
		case "conflict":
			return update(state, event.id, (e) =>
				e.status.state === "sending" && e.kind === "field"
					? {
							...e,
							status: { state: "conflict", theirValue: event.theirValue },
						}
					: e,
			);
		case "retry":
			return update(state, event.id, (e) =>
				e.status.state === "failed"
					? { ...e, attempts: 0, status: { state: "queued" } }
					: e,
			);
		case "keepMine":
			return update(state, event.id, (e) =>
				e.status.state === "conflict" && e.kind === "field"
					? {
							...e,
							baseValue: e.status.theirValue,
							attempts: 0,
							status: { state: "queued" },
						}
					: e,
			);
		case "discard":
			return update(state, event.id, (e) =>
				e.status.state === "sending" ? e : null,
			);
	}
}

/**
 * The one write to send now, or null. Null while anything is in flight
 * (single-flight) or offline. Otherwise the earliest queued write that is
 * first in its lane; a lane whose head failed/conflicted stays held.
 */
export function nextToSend(
	state: OutboxState,
	online: boolean,
): OutboxEntry | null {
	if (!online) return null;
	if (state.entries.some((e) => e.status.state === "sending")) return null;
	const seen = new Set<string>();
	for (const entry of state.entries) {
		const lane = laneOf(entry);
		if (seen.has(lane)) continue;
		seen.add(lane);
		if (entry.status.state === "queued") return entry;
	}
	return null;
}

/** Comment events not yet confirmed by the server, for the optimistic overlay. */
export function pendingCommentEvents(
	state: OutboxState,
	ws: string,
): {
	docId: string;
	event: AnyCommentEvent;
	status: OutboxStatus;
	id: string;
}[] {
	return state.entries
		.filter(
			(e): e is CommentOp & OutboxEntry => e.ws === ws && e.kind === "comment",
		)
		.map((e) => ({
			docId: e.docId,
			event: e.event,
			status: e.status,
			id: e.id,
		}));
}

/**
 * The field change the UI should show for a note: a failed/conflicted one
 * first (it holds back everything after it, so the person must see it),
 * otherwise the newest unsent one; null when nothing is pending.
 */
export function pendingFieldChange(
	state: OutboxState,
	ws: string,
	path: string,
	key: string,
): (ReviewOp & OutboxEntry) | null {
	let newest: (ReviewOp & OutboxEntry) | null = null;
	for (const e of state.entries) {
		if (
			e.kind !== "field" ||
			e.ws !== ws ||
			e.path !== path ||
			e.key.toLowerCase() !== key.toLowerCase()
		)
			continue;
		if (e.status.state === "failed" || e.status.state === "conflict") return e;
		newest = e;
	}
	return newest;
}

/** The server's current copy of a file: null = it doesn't exist yet. */
export type ServerCopy = { content: string; contentHash: string } | null;

export type SendPlan =
	| { kind: "push"; content: string; expectedContentHash: string }
	| { kind: "done" }
	| { kind: "conflict"; theirValue: string | null }
	| { kind: "gone" };

/**
 * What to push for one write, given the server's current copy. Comment:
 * append the event to the slot log unless it is already there (a resend
 * after a lost response), guarded on the copy's hash ("" = create).
 * Field: re-apply the single-field change on the current note (see
 * `reapplyFieldChange`); a deleted note is `gone`.
 */
export function planSend(op: OutboxOp, current: ServerCopy): SendPlan {
	if (op.kind === "comment") {
		const base = current?.content ?? "";
		if (base.includes(`"id":"${op.event.id}"`)) return { kind: "done" };
		return {
			kind: "push",
			content: appendEventLines(base, [op.event]),
			expectedContentHash: current?.contentHash ?? "",
		};
	}
	if (current === null) return { kind: "gone" };
	const result = reapplyFieldChange({
		theirs: current.content,
		key: op.key,
		baseValue: op.baseValue,
		ourValue: op.value,
	});
	if (result.kind === "already") return { kind: "done" };
	if (result.kind === "conflict")
		return { kind: "conflict", theirValue: result.theirValue };
	return {
		kind: "push",
		content: result.text,
		expectedContentHash: current.contentHash,
	};
}

/**
 * How a failed send is handled, from the HTTP status (0 = no response):
 * no network or a server hiccup (5xx, 408, 429) → `defer` and send again
 * later; anything else the server refused → `fail` (shown, retry on request).
 * A 409 write conflict is handled by re-planning before it ever gets here.
 */
export function sendFailureKind(status: number): "defer" | "fail" {
	if (status === 0 || status === 408 || status === 429 || status >= 500)
		return "defer";
	return "fail";
}

/** Plain-language reason shown on a failed write. */
export function sendFailureMessage(
	status: number,
	serverMessage: string,
): string {
	if (status === 401)
		return "Your sign-in expired. Sign in again to send this.";
	if (status === 403) return "You no longer have access to this workspace.";
	if (status === 413) return "This is too large to save.";
	if (status === 0) return "Can't reach the server.";
	return serverMessage || `The server refused this (HTTP ${status}).`;
}
