/**
 * Incremental catch-up against the sync server's listing. A row is the
 * server's file row; `content` is null when the listing left the body out
 * (metadata listing) — the cache then keeps any body it already had only if
 * the content hash didn't move.
 */
export type ServerRow = {
	path: string;
	contentHash: string;
	updatedAt: number;
	deleted: boolean;
	content: string | null;
	size: number | null;
	updatedByName: string | null;
};

export type CachedRow = {
	path: string;
	contentHash: string;
	updatedAt: number;
	content: string | null;
	size: number | null;
	updatedByName: string | null;
};

export type CatchUpPlan = {
	upserts: CachedRow[];
	deletes: string[];
	/** Pass as `since` next time. */
	nextSince: number;
};

/**
 * Overlap so rows written in the same millisecond as the newest one we saw
 * are fetched again next time (the server filters `updatedAt > since`).
 * Re-applying a row is idempotent.
 */
export const SINCE_OVERLAP_MS = 1;

/**
 * Applies a listing delta to the cache. A changed hash drops a stale body
 * (the note is re-fetched on open); an unchanged hash keeps it. Tombstones
 * delete. `since` never moves backwards.
 */
export function planCatchUp(
	cached: ReadonlyMap<string, CachedRow>,
	delta: readonly ServerRow[],
	since: number,
): CatchUpPlan {
	const upserts = new Map<string, CachedRow>();
	const deletes = new Set<string>();
	let newest = since;
	for (const row of delta) {
		newest = Math.max(newest, row.updatedAt - SINCE_OVERLAP_MS);
		if (row.deleted) {
			upserts.delete(row.path);
			if (cached.has(row.path)) deletes.add(row.path);
			continue;
		}
		deletes.delete(row.path);
		const prev = upserts.get(row.path) ?? cached.get(row.path);
		const keepBody =
			row.content === null &&
			prev?.contentHash === row.contentHash &&
			prev.content !== null;
		upserts.set(row.path, {
			path: row.path,
			contentHash: row.contentHash,
			updatedAt: row.updatedAt,
			content: row.content ?? (keepBody ? (prev?.content ?? null) : null),
			size: row.size ?? (row.content !== null ? utf8Length(row.content) : null),
			updatedByName: row.updatedByName,
		});
	}
	return {
		upserts: [...upserts.values()],
		deletes: [...deletes],
		nextSince: Math.max(since, newest),
	};
}

function utf8Length(text: string): number {
	return new TextEncoder().encode(text).length;
}
