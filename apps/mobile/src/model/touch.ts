/** Apple HIG: every tappable thing is at least 44 x 44 pt. */
export const MIN_TARGET = 44;

export type Slop = { top: number; bottom: number; left: number; right: number };

/**
 * The `hitSlop` that lifts a visual of `width` x `height` to a 44pt target
 * without making it look bigger. Already-large sides get none.
 */
export function hitSlopFor(width: number, height: number): Slop {
	const x = Math.max(0, Math.ceil((MIN_TARGET - width) / 2));
	const y = Math.max(0, Math.ceil((MIN_TARGET - height) / 2));
	return { top: y, bottom: y, left: x, right: x };
}

/** Does a visual of this size plus its slop reach 44pt on both sides? */
export function reaches44(width: number, height: number): boolean {
	const s = hitSlopFor(width, height);
	return (
		width + s.left + s.right >= MIN_TARGET &&
		height + s.top + s.bottom >= MIN_TARGET
	);
}
