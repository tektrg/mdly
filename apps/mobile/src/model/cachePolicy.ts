/**
 * Offline cache rules (pure). Metadata for every note is always cached;
 * bodies only for notes the user opened or pinned ("keep offline").
 */
export type BodyRow = {
	path: string;
	contentHash: string;
	/** Hash of the body we hold, or null when no body is cached. */
	bodyHash: string | null;
	pinned: boolean;
	openedAt: number | null;
};

/** Unpinned bodies kept for recently opened notes. */
export const OPENED_BODY_CAP = 200;

export type OpenPlan =
	| { kind: "show"; stale: false }
	/** Body is older than the listing says: show it, refresh in background. */
	| { kind: "show"; stale: true; refresh: true }
	| { kind: "fetch" }
	| { kind: "unavailable" };

/** What the document screen does on open — it never waits on the network when it has a body. */
export function openPlan(row: BodyRow | null, online: boolean): OpenPlan {
	if (!row) return online ? { kind: "fetch" } : { kind: "unavailable" };
	if (row.bodyHash === null)
		return online ? { kind: "fetch" } : { kind: "unavailable" };
	if (row.bodyHash === row.contentHash) return { kind: "show", stale: false };
	return { kind: "show", stale: true, refresh: true };
}

/** Pinned notes whose body is missing or outdated — fetched after each catch-up. */
export function pinnedToRefresh(rows: readonly BodyRow[]): string[] {
	return rows
		.filter((r) => r.pinned && r.bodyHash !== r.contentHash)
		.map((r) => r.path);
}

/** Oldest-opened unpinned bodies beyond the cap: dropped to bound storage. */
export function bodiesToEvict(
	rows: readonly BodyRow[],
	cap = OPENED_BODY_CAP,
): string[] {
	const held = rows
		.filter((r) => !r.pinned && r.bodyHash !== null)
		.sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0));
	return held.slice(cap).map((r) => r.path);
}
