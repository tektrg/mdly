/**
 * The top edge fade, as pure data (the shared Indie rule: the fade IS the bar).
 * One gradient from the screen edge: the page colour at the token's alphas
 * (1 → .85 → 0), over the safe area + native header + a short tail. Colours
 * derive from the canvas hex, never a literal, so a themed canvas and dark mode
 * just work. Tested headless; `ui/EdgeFade.tsx` only paints the result.
 */
export type FadeSpec = {
	alpha: readonly number[];
	locations: readonly number[];
	tail: number;
};

/** `#rgb`, `#rrggbb` or `#rrggbbaa` to channels (alpha ignored), or null. */
export function parseHex(hex: string): [number, number, number] | null {
	const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(hex.trim());
	if (!m?.[1]) return null;
	let h = m[1];
	if (h.length === 3) {
		h = [...h].map((c) => c + c).join("");
	}
	const n = Number.parseInt(h.slice(0, 6), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The token colour at `alpha` (0..1). A colour that is not hex is returned as it is (solid, safe). */
export function withAlpha(hex: string, alpha: number): string {
	const rgb = parseHex(hex);
	if (!rgb) return hex;
	const a = Math.min(1, Math.max(0, alpha));
	// indie-design: allow (derived from the token hex, not a literal colour)
	return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`;
}

export type FadePlan = {
	colors: string[];
	locations: number[];
	/** Gradient height from the screen top, in points. */
	height: number;
	/** Padding a scroller needs at rest so its first row clears the fade. */
	contentInset: number;
};

/**
 * `headerHeight` is the native header's full height from the screen top (the
 * safe area is inside it). Normal: the token ramp over header + tail. Reduced
 * transparency / more contrast (`solid`): the page colour fully opaque to the
 * bar height, no tail.
 */
export function fadePlan(input: {
	canvas: string;
	headerHeight: number;
	spec: FadeSpec;
	solid: boolean;
}): FadePlan {
	const { canvas, headerHeight, spec, solid } = input;
	if (solid) {
		return {
			colors: [withAlpha(canvas, 1), withAlpha(canvas, 1)],
			locations: [0, 1],
			height: headerHeight,
			contentInset: headerHeight,
		};
	}
	return {
		colors: spec.alpha.map((a) => withAlpha(canvas, a)),
		locations: [...spec.locations],
		height: headerHeight + spec.tail,
		contentInset: headerHeight + spec.tail,
	};
}

/** The header height when the navigator gave none: safe-area top + the 44pt iOS bar. */
export function fallbackHeaderHeight(safeTop: number): number {
	return safeTop + 44;
}
