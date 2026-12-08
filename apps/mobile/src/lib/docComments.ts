import {
	type AnyCommentEvent,
	type CommentAuthor,
	type CommentThread,
	createEventIdGenerator,
	createMapFileSystem,
	historyRootFor,
	listThreads,
	type OutboxState,
	type OutboxStatus,
	pendingCommentEvents,
	resolvePathIndex,
	slotCommentLogPath,
	withPendingEvents,
} from "@mdly/team-view";
import { useEffect, useMemo, useState } from "react";
import { sidecars } from "./cache";

export const newEventId = createEventIdGenerator();

/** Pending writes are overlaid on a virtual log; the name only has to be one the readers glob. */
const OVERLAY_SLOT = 999_999;

export type DocComments = {
	/** Null when the note has no comment identity yet (never opened on a Mac). */
	docId: string | null;
	threads: CommentThread[];
	/** Every known event for this doc (sent + pending): the base for prev chains. */
	events: AnyCommentEvent[];
	/** Outbox status per pending event id. */
	pending: Map<string, { status: OutboxStatus; outboxId: string }>;
};

/**
 * Threads for one note from the cached comment logs plus this phone's
 * unsent events (optimistic). Re-reads when the cache or outbox changes.
 */
export function useDocComments(
	ws: string,
	path: string,
	dataVersion: number,
	outboxState: OutboxState,
): DocComments | null {
	const [side, setSide] = useState<Record<string, { content: string }> | null>(
		null,
	);
	const [docId, setDocId] = useState<string | null>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: dataVersion is the "cache changed" signal; re-read on it
	useEffect(() => {
		let live = true;
		void (async () => {
			const s = await sidecars(ws);
			const byPath = await resolvePathIndex(
				createMapFileSystem(s),
				historyRootFor(""),
			);
			if (!live) return;
			setSide(s);
			setDocId(byPath.get(path) ?? null);
		})();
		return () => {
			live = false;
		};
	}, [ws, path, dataVersion]);

	const pendingAll = useMemo(
		() => pendingCommentEvents(outboxState, ws),
		[outboxState, ws],
	);

	const [result, setResult] = useState<DocComments | null>(null);
	useEffect(() => {
		if (side === null) return;
		let live = true;
		void (async () => {
			if (docId === null) {
				if (live)
					setResult({
						docId: null,
						threads: [],
						events: [],
						pending: new Map(),
					});
				return;
			}
			const mine = pendingAll.filter((p) => p.docId === docId);
			const overlayPath = slotCommentLogPath("", docId, OVERLAY_SLOT);
			const merged = withPendingEvents(
				side,
				mine.map((p) => ({ logPath: overlayPath, event: p.event })),
			);
			const fs = createMapFileSystem(merged);
			const threads = await listThreads(fs, "", docId, "", {
				readRevisionContent: async () => null,
				flattenDocument: (body: string) => body,
			});
			const events = threads.flatMap((t) => t.events);
			if (live)
				setResult({
					docId,
					threads,
					events,
					pending: new Map(
						mine.map((p) => [p.event.id, { status: p.status, outboxId: p.id }]),
					),
				});
		})();
		return () => {
			live = false;
		};
	}, [side, docId, pendingAll]);

	return result;
}

export function phoneAuthor(user: {
	id: string;
	displayName: string;
}): CommentAuthor {
	return { kind: "human", id: user.id, label: user.displayName };
}
