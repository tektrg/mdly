import type { HistoryRevision } from "../desktopApi/types";

export const EXTERNAL_CHANGE_RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Returns the most recent `external-write` revision within the last 24 hours,
 * assuming `revisions` is ordered oldest-first as returned by `getRevisionHistory`.
 */
export function findRecentExternalRevision(
	revisions: readonly HistoryRevision[],
	now = Date.now(),
): HistoryRevision | null {
	for (let i = revisions.length - 1; i >= 0; i -= 1) {
		const revision = revisions[i];
		if (
			revision.cause === "external-write" &&
			now - revision.at <= EXTERNAL_CHANGE_RECENT_WINDOW_MS
		) {
			return revision;
		}
	}
	return null;
}
