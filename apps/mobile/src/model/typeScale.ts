/**
 * The phone's type scale: one table of roles → size, line height, weight and
 * the Dynamic Type cap (`maxFontSizeMultiplier`). Pure, so it is tested
 * headless. Sizes come from the shared Indie `font.size` ladder where it has
 * the step (caption 12 = sm, meta 13 = md, label 15 = lg, h3 20 = xl,
 * h1 28 = 2xl); body 16 and title 17 are the iOS body/headline sizes, which the
 * shared ladder lacks (to add to the shared tokens, not invented per app).
 *
 * Caps: reading text (note body, quotes, lists, code, headings' ladder) scales
 * fully or to a generous cap; layout-critical text (table cells, badges, chips,
 * buttons) is capped so fixed-shape boxes still hold at the largest sizes.
 */
export type TypeRole =
	| "largeTitle"
	| "h1"
	| "h2"
	| "h3"
	| "h4"
	| "h5"
	| "h6"
	| "body"
	| "code"
	| "input"
	| "title"
	| "label"
	| "button"
	| "meta"
	| "caption"
	| "cell"
	| "cellHead"
	| "badge";

export type TypeSpec = {
	fontSize: number;
	lineHeight: number;
	fontWeight?: "400" | "500" | "600" | "700";
	/** Undefined = scales fully with Dynamic Type. */
	maxFontSizeMultiplier?: number;
};

export const TYPE_SCALE: Record<TypeRole, TypeSpec> = {
	// The screen's large title (first row of the list, scrolls away). iOS large
	// title size; capped lower than the headings so a long name still fits.
	largeTitle: {
		fontSize: 34,
		lineHeight: 41,
		fontWeight: "700",
		maxFontSizeMultiplier: 1.4,
	},
	h1: {
		fontSize: 28,
		lineHeight: 36,
		fontWeight: "700",
		maxFontSizeMultiplier: 1.6,
	},
	h2: {
		fontSize: 23,
		lineHeight: 30,
		fontWeight: "700",
		maxFontSizeMultiplier: 1.6,
	},
	h3: {
		fontSize: 20,
		lineHeight: 26,
		fontWeight: "700",
		maxFontSizeMultiplier: 1.6,
	},
	h4: {
		fontSize: 18,
		lineHeight: 24,
		fontWeight: "700",
		maxFontSizeMultiplier: 1.6,
	},
	h5: {
		fontSize: 17,
		lineHeight: 23,
		fontWeight: "700",
		maxFontSizeMultiplier: 1.6,
	},
	h6: {
		fontSize: 16,
		lineHeight: 22,
		fontWeight: "700",
		maxFontSizeMultiplier: 1.6,
	},
	body: { fontSize: 16, lineHeight: 24 },
	code: { fontSize: 13, lineHeight: 20 },
	input: { fontSize: 16, lineHeight: 22, maxFontSizeMultiplier: 1.6 },
	title: {
		fontSize: 17,
		lineHeight: 22,
		fontWeight: "600",
		maxFontSizeMultiplier: 1.6,
	},
	label: { fontSize: 15, lineHeight: 20, maxFontSizeMultiplier: 1.6 },
	button: {
		fontSize: 16,
		lineHeight: 22,
		fontWeight: "600",
		maxFontSizeMultiplier: 1.5,
	},
	meta: { fontSize: 13, lineHeight: 18, maxFontSizeMultiplier: 1.6 },
	caption: {
		fontSize: 12,
		lineHeight: 16,
		fontWeight: "600",
		maxFontSizeMultiplier: 1.4,
	},
	cell: { fontSize: 14, lineHeight: 20, maxFontSizeMultiplier: 1.3 },
	cellHead: {
		fontSize: 13,
		lineHeight: 18,
		fontWeight: "600",
		maxFontSizeMultiplier: 1.3,
	},
	badge: {
		fontSize: 11,
		lineHeight: 14,
		fontWeight: "700",
		maxFontSizeMultiplier: 1.3,
	},
};

const HEADINGS: TypeRole[] = ["h1", "h2", "h3", "h4", "h5", "h6"];

/** The role of a Markdown heading level (1..6; anything else is h6). */
export function headingRole(level: number): TypeRole {
	return HEADINGS[Math.min(Math.max(level, 1), 6) - 1] ?? "h6";
}

/** The multiplier the OS applies for `fontScale`, after the role's cap. */
export function effectiveScale(role: TypeRole, fontScale: number): number {
	const cap = TYPE_SCALE[role].maxFontSizeMultiplier;
	return cap === undefined ? fontScale : Math.min(fontScale, cap);
}

/** A box width that grows with the text it holds, by the same capped scale. */
export function scaledWidth(
	base: number,
	role: TypeRole,
	fontScale: number,
): number {
	return Math.round(base * Math.max(1, effectiveScale(role, fontScale)));
}
