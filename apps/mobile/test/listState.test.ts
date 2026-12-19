import type { SyncState } from "@mdly/team-view";
import { describe, expect, it } from "vitest";
import { emptyView } from "../src/model/listState";

const text = { loadingText: "Downloading…", emptyText: "No notes yet." };
const waiting: SyncState = {
	status: "waiting",
	lastSyncedAt: null,
	attempt: 1,
	retryAt: 1,
	error: "Server unreachable",
};
const view = (
	sync: SyncState,
	cachedCount: number | null = 0,
	shownCount = 0,
) => emptyView({ cachedCount, shownCount, sync, ...text });

describe("emptyView", () => {
	it("shows nothing when there are rows", () => {
		expect(view(waiting, 3, 3)).toBeNull();
	});
	it("a failed first sync is an error, never 'No notes yet'", () => {
		expect(view(waiting)).toEqual({
			kind: "error",
			message: "Server unreachable",
		});
	});
	it("offline with nothing cached is its own state, not an error", () => {
		expect(view({ status: "offline", lastSyncedAt: null })).toEqual({
			kind: "offline",
		});
	});
	it("syncing or idle with nothing cached is loading", () => {
		expect(view({ status: "idle", lastSyncedAt: null })?.kind).toBe("loading");
		expect(
			view({ status: "syncing", lastSyncedAt: null, attempt: 1, again: false }),
		).toEqual({ kind: "loading", text: "Downloading…" });
	});
	it("only a finished sync may say the list is empty", () => {
		expect(view({ status: "fresh", lastSyncedAt: 5, live: true })).toEqual({
			kind: "empty",
			text: "No notes yet.",
		});
	});
	it("while the cache is being read it is loading with no text", () => {
		expect(view(waiting, null)).toEqual({ kind: "loading", text: "" });
	});
	it("a filter that hides cached rows is 'no match', even when sync failed", () => {
		expect(view(waiting, 5, 0)).toEqual({ kind: "noMatch" });
	});
	it("losing access is its own message", () => {
		expect(view({ status: "removed", lastSyncedAt: null })).toEqual({
			kind: "removed",
		});
	});
});
