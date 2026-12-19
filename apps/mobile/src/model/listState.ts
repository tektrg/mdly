import type { SyncState } from "@mdly/team-view";

/**
 * What an EMPTY list says, from what is cached and how sync is doing. A
 * failed first sync is an error (with Retry), never "No notes yet"; being
 * offline is its own calm state; only a completed sync may say "empty".
 */
export type EmptyView =
	| { kind: "loading"; text: string }
	| { kind: "empty"; text: string }
	| { kind: "noMatch" }
	| { kind: "error"; message: string }
	| { kind: "offline" }
	| { kind: "removed" };

export function emptyView(input: {
	/** Items in the cache before any filter; null while the cache is read. */
	cachedCount: number | null;
	/** Items left after search/filter. */
	shownCount: number;
	sync: SyncState;
	loadingText: string;
	emptyText: string;
}): EmptyView | null {
	const { cachedCount, shownCount, sync } = input;
	if (shownCount > 0) return null;
	if (cachedCount === null) return { kind: "loading", text: "" };
	// Something is cached: the filter hid it all, or the sync story is just a banner.
	if (cachedCount > 0) return { kind: "noMatch" };
	switch (sync.status) {
		case "waiting":
			return { kind: "error", message: sync.error };
		case "offline":
			return { kind: "offline" };
		case "removed":
			return { kind: "removed" };
		case "signedOut":
			return { kind: "empty", text: input.emptyText };
		case "idle":
		case "syncing":
			return { kind: "loading", text: input.loadingText };
		case "fresh":
			return { kind: "empty", text: input.emptyText };
	}
}
