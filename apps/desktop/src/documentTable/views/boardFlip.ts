/**
 * Glide cards to their new place after a move (FLIP: First, Last, Invert,
 * Play). `snapshot` records every card's position just before the move;
 * `play`, run in a layout effect after the next commit, animates each card
 * that moved from its old spot to its new one. Only a pending snapshot
 * animates, so scrolling, filtering or a refresh never makes cards slide.
 */
export const BOARD_FLIP_MS = 200;
const SNAPSHOT_TTL_MS = 1500;
const EASE = "cubic-bezier(0.2, 0, 0, 1)";

type Snapshot = { at: number; rects: Map<string, DOMRect> };

function cards(root: HTMLElement): HTMLElement[] {
	return Array.from(root.querySelectorAll<HTMLElement>("[data-board-card]"));
}

export function snapshotBoardCards(root: HTMLElement | null): Snapshot | null {
	if (!root) return null;
	const rects = new Map<string, DOMRect>();
	for (const card of cards(root)) {
		const path = card.dataset.boardCard;
		if (path) rects.set(path, card.getBoundingClientRect());
	}
	return { at: performance.now(), rects };
}

function reducedMotion(): boolean {
	return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Animate moved cards; returns true when the snapshot was used up. */
export function playBoardFlip(
	root: HTMLElement | null,
	snapshot: Snapshot | null,
): boolean {
	if (!root || !snapshot) return false;
	if (performance.now() - snapshot.at > SNAPSHOT_TTL_MS) return true;
	if (reducedMotion()) return true;
	let moved = false;
	for (const card of cards(root)) {
		const before = snapshot.rects.get(card.dataset.boardCard ?? "");
		if (!before) continue;
		const after = card.getBoundingClientRect();
		const dx = before.left - after.left;
		const dy = before.top - after.top;
		if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
		moved = true;
		card.animate(
			[
				{ transform: `translate(${dx}px, ${dy}px)` },
				{ transform: "translate(0, 0)" },
			],
			{ duration: BOARD_FLIP_MS, easing: EASE },
		);
	}
	// Nothing moved yet (the commit carrying the move hasn't landed): keep it.
	return moved;
}
