/**
 * Comments that arrive by cloud sync (phone, web, teammates): the ONE place
 * they reach the agent hook. Sync reads each pulled comment log's event ids
 * before applying, re-reads after, and `newPulledComments` keeps only
 * genuinely new comments/replies; `deliverPulledComments` then emits the
 * same `comment.added`/`comment.replied` hook events as the desktop handlers
 * (file-level `mdly watch` / `watch_events`) and wakes scope watchers.
 *
 * Resolves, reopens and deletes are not reported (not "something to read").
 */

import type { ActivityKind } from "@mdly/agent-hook";
import type { AnyCommentEvent } from "@mdly/doc-comments";
import { emitHookEvent, type HookTarget } from "./agentHookWiring";
import type { Actor } from "./scopeWatchWiring";

/** Ms timestamp embedded in a doc-history id (`<9 base36 ms><counter><random>`), or null. */
export function idTimeMs(id: string): number | null {
	const ms = Number.parseInt(id.slice(0, 9), 36);
	return Number.isFinite(ms) && /^[0-9a-z]{9}/.test(id) ? ms : null;
}

/**
 * New comments/replies in `after` that were not in the local log (`before`,
 * null = no local log). No flood: an event counts only when it was created
 * after `sinceMs` (when this sync session started) or after the newest event
 * the local copy already had. So a first full sync, a re-sync or a reset
 * (local log gone) reports nothing old, and a re-pull reports nothing.
 */
export function newPulledComments(
	before: ReadonlySet<string> | null,
	after: readonly AnyCommentEvent[],
	sinceMs: number,
): AnyCommentEvent[] {
	const known = before ?? new Set<string>();
	let newestLocal = Number.NEGATIVE_INFINITY;
	for (const id of known) {
		const t = idTimeMs(id);
		if (t !== null && t > newestLocal) newestLocal = t;
	}
	return after.filter((e) => {
		if (e.kind !== "thread-opened" && e.kind !== "replied") return false;
		if (known.has(e.id)) return false;
		const t = idTimeMs(e.id);
		if (t === null) return false;
		return t >= sinceMs || (known.size > 0 && t > newestLocal);
	});
}

export async function deliverPulledComments(
	target: HookTarget,
	comments: readonly AnyCommentEvent[],
	deps: {
		onActivity: (
			absolutePath: string,
			kind: ActivityKind,
			actor: Actor,
		) => Promise<void>;
	},
): Promise<void> {
	for (const c of comments) {
		const isAgent = c.by?.kind === "agent";
		const opened = c.kind === "thread-opened";
		await emitHookEvent(
			target,
			opened ? "comment.added" : "comment.replied",
			isAgent ? "agent" : "user",
			{
				threadId: c.threadId,
				text: "text" in c ? String(c.text) : undefined,
				...(opened && "anchor" in c && typeof c.anchor?.quote === "string"
					? { quote: c.anchor.quote }
					: {}),
				via: "cloud-sync",
				...(c.by?.id ? { person: { id: c.by.id } } : {}),
			},
		).catch((error) => console.error("[agent-hook] pulled comment", error));
		await deps
			.onActivity(target.path, opened ? "comment" : "reply", {
				kind: isAgent ? "agent" : "human",
				id: c.by?.id ?? "",
			})
			.catch(() => undefined);
	}
}
