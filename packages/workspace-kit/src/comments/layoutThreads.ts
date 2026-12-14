/** One thread (or the new-comment composer) to place in the margin. */
export type ThreadAnchor = {
	id: string;
	/** Top of the anchor highlight, in the margin column's coordinates; null when it can't be found. */
	anchorTop: number | null;
};

/**
 * Google-Docs-style margin placement: each card's top sits at its anchor's
 * top unless that would overlap a neighbour. The active card is pinned to
 * its anchor; cards above it are pushed up, cards below it pushed down,
 * keeping `gap` between cards. Without an active card the first one is
 * placed at its anchor and the rest flow down. Cards with no anchor stack
 * under the last anchored one, in input order. Pure and O(n log n).
 */
export function layoutThreads(
	anchors: readonly ThreadAnchor[],
	heights: ReadonlyMap<string, number>,
	activeId: string | null,
	gap: number,
): Map<string, number> {
	const out = new Map<string, number>();
	const heightOf = (id: string) => heights.get(id) ?? 0;
	const anchored = anchors
		.map((anchor, index) => ({ ...anchor, index }))
		.filter(
			(a): a is { id: string; anchorTop: number; index: number } =>
				a.anchorTop !== null,
		)
		.sort((a, b) => a.anchorTop - b.anchorTop || a.index - b.index);

	const pivot = anchored.findIndex((a) => a.id === activeId);
	const start = pivot === -1 ? 0 : pivot;
	let bottom = Number.NEGATIVE_INFINITY;
	for (let i = start; i < anchored.length; i++) {
		const { id, anchorTop } = anchored[i];
		const top = Math.max(anchorTop, bottom);
		out.set(id, top);
		bottom = top + heightOf(id) + gap;
	}
	let ceiling =
		pivot === -1
			? Number.POSITIVE_INFINITY
			: (out.get(anchored[pivot].id) ?? 0);
	for (let i = start - 1; i >= 0; i--) {
		const { id, anchorTop } = anchored[i];
		const top = Math.min(anchorTop, ceiling - gap - heightOf(id));
		out.set(id, top);
		ceiling = top;
	}

	if (!Number.isFinite(bottom)) bottom = 0;
	for (const { id, anchorTop } of anchors) {
		if (anchorTop !== null) continue;
		out.set(id, bottom);
		bottom += heightOf(id) + gap;
	}
	return out;
}
