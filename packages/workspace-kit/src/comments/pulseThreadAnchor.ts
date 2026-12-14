/** Two swells of ~350ms: 700ms total. */
const PULSE_MS = 350;

/**
 * Selecting a comment: scroll its highlight into view when it is off screen,
 * then swell its background twice (brand token). With reduced motion the
 * highlight is held at the strong colour once, with no pulsing, and the
 * scroll is instant. Uses Web Animations, so a ProseMirror redraw of the
 * decoration only ends the pulse early, never leaves a stale class behind.
 */
export function revealAndPulseThreadAnchor(
	root: HTMLElement,
	viewport: HTMLElement | null,
	threadId: string,
	reducedMotion: boolean,
): boolean {
	const pieces = [
		...root.querySelectorAll<HTMLElement>(
			`[data-thread-id="${CSS.escape(threadId)}"]`,
		),
	];
	const first = pieces[0];
	if (!first) return false;

	const box = (viewport ?? document.documentElement).getBoundingClientRect();
	const rect = first.getBoundingClientRect();
	if (rect.top < box.top || rect.bottom > box.bottom) {
		first.scrollIntoView({
			block: "center",
			behavior: reducedMotion ? "auto" : "smooth",
		});
	}

	const brand =
		getComputedStyle(first).getPropertyValue("--brand").trim() ||
		"currentColor";
	const strong = `color-mix(in oklab, ${brand} 50%, transparent)`;
	const soft = `color-mix(in oklab, ${brand} 24%, transparent)`;
	for (const piece of pieces) {
		if (typeof piece.animate !== "function") continue;
		piece.animate(
			reducedMotion
				? [{ backgroundColor: strong }, { backgroundColor: strong }]
				: [
						{ backgroundColor: soft },
						{ backgroundColor: strong },
						{ backgroundColor: soft },
					],
			reducedMotion
				? { duration: PULSE_MS * 2, iterations: 1 }
				: { duration: PULSE_MS, iterations: 2, easing: "ease-in-out" },
		);
	}
	return true;
}
