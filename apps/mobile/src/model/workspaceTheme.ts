/**
 * The Mac workspace's theme on the phone (pure). Input: the cached
 * `.hubble/theme.json` text. Output: Indie tokens with the theme's colours,
 * radius and spacing laid over them, plus the font plan. The shared model
 * (@mdly/workspace-theme) validates and contrast-fixes the file; this adds
 * what only the phone draws: derived shades (page, secondary text, soft
 * accent) and a contrast check on every surface x text pair it renders.
 */
import {
	contrastRatio,
	emptyTheme,
	fixContrast,
	isNeutralPersonalFonts,
	type NormalizedTheme,
	type Oklch,
	oklchToHex,
	type PersonalFonts,
	parseColor,
	parseThemeText,
	type ThemeColorKey,
} from "@mdly/workspace-theme";
import {
	DEFAULT_FONT_PLAN,
	type FontPlan,
	fontPlanFor,
	personalFontPlan,
} from "./fonts";

export type Scheme = "light" | "dark";

export type PhoneTokens = {
	color: Record<string, string>;
	space: Record<string, number>;
	radius: Record<string, number>;
};

export type PhoneThemeOverride = {
	theme: NormalizedTheme;
	fonts: FontPlan;
};

/** Mac `--radius` default: the phone's `md` radius (8) is the 1.0 point. */
const MAC_DEFAULT_RADIUS = 8;
const MIN_TEXT_CONTRAST = 4.5;
/** Faint text (placeholders, hints) is not essential content: the 3:1 UI minimum. */
const MIN_FAINT_CONTRAST = 3;
/** Aim a hair above the minimum so rounding to 8-bit hex cannot dip below it. */
const MARGIN = 0.05;

/**
 * Cached file text (null = no file) + the person's own font choices → the
 * override, or null when both change nothing. Fonts: personal choice beats
 * the workspace file, which beats the defaults.
 */
export function themeOverrideFrom(
	text: string | null,
	personal: PersonalFonts | null = null,
): PhoneThemeOverride | null {
	const report = parseThemeText(text);
	const neutral = isNeutralPersonalFonts(personal);
	if (report.isEmpty && neutral) return null;
	const theme = report.isEmpty ? emptyTheme() : report.theme;
	return {
		theme,
		fonts: personalFontPlan(fontPlanFor(theme.fonts), personal),
	};
}

const ok = (hex: string): Oklch => {
	const c = parseColor(hex);
	if (!c) throw new Error(`bad token colour ${hex}`);
	return c;
};

const mix = (a: Oklch, b: Oklch, t: number): Oklch => ({
	l: a.l + (b.l - a.l) * t,
	c: a.c + (b.c - a.c) * t,
	h: t < 0.5 ? a.h : b.h,
});

const SURFACES = ["page", "canvas", "raised", "sunken"] as const;
const TONES = ["need", "run", "warn", "park", "ask"] as const;

function worst(fg: string, bgs: string[]): number {
	const f = ok(fg);
	return Math.min(...bgs.map((bg) => contrastRatio(f, ok(bg))));
}

/** Nearest colour to `fg` (by lightness) that reaches `min` on every background; black/white as the last resort. */
export function ensureContrast(fg: string, bgs: string[], min: number): string {
	let current = fg;
	for (let pass = 0; pass < 4; pass++) {
		if (worst(current, bgs) >= min) return current;
		let next = ok(current);
		for (const bg of bgs) {
			const fixed = fixContrast(next, ok(bg), min + MARGIN);
			if (fixed) next = fixed;
		}
		current = oklchToHex(next);
	}
	if (worst(current, bgs) >= min) return current;
	return worst("#000000", bgs) >= worst("#ffffff", bgs) ? "#000000" : "#ffffff";
}

function themedColors(
	base: Record<string, string>,
	scheme: Scheme,
	set: Partial<Record<ThemeColorKey, Oklch>>,
): Record<string, string> {
	if (Object.keys(set).length === 0) return base;
	// Surfaces the theme named can disagree so much that no text colour reads
	// on all of them (a dark sidebar next to a light canvas), and a mid-grey
	// canvas leaves no room for its own lighter/darker neighbours. Then the
	// surfaces follow the canvas (as in the Indie tokens), and as a last
	// resort sit flat on it: black or white always reads on one colour.
	for (const layout of ["named", "derived", "flat"] as const) {
		const colors = build(base, scheme, set, layout);
		if (layout === "flat" || surfacesAreReadable(colors)) return colors;
	}
	return base;
}

function surfacesAreReadable(c: Record<string, string>): boolean {
	const surfaces = SURFACES.map((k) => c[k] as string);
	const withSoft = [
		...surfaces,
		c.accentSoft as string,
		c.negativeBg as string,
	];
	return (
		worst(c.text as string, withSoft) >= MIN_TEXT_CONTRAST &&
		worst(c.accentText as string, withSoft) >= MIN_TEXT_CONTRAST
	);
}

function build(
	base: Record<string, string>,
	scheme: Scheme,
	set: Partial<Record<ThemeColorKey, Oklch>>,
	layout: "named" | "derived" | "flat",
): Record<string, string> {
	const c = { ...base };
	const dark = scheme === "dark";
	const get = (key: string) => ok(c[key] as string);
	const put = (key: string, color: Oklch) => {
		c[key] = oklchToHex(color);
	};
	const clampL = (color: Oklch, dl: number): Oklch => ({
		...color,
		l: Math.min(1, Math.max(0, color.l + dl)),
	});

	// One canvas the others hang off: the named one, else the nearest named surface.
	const canvas =
		set["surface.canvas"] ??
		set["surface.raised"] ??
		set["surface.sunken"] ??
		set["surface.sidebar"];
	if (canvas) {
		put("canvas", canvas);
		// Surfaces the theme does not name keep the same relation to the canvas as in the Indie tokens.
		const named = (k: ThemeColorKey) =>
			layout === "named" ? set[k] : undefined;
		const shift = (dl: number) => clampL(canvas, layout === "flat" ? 0 : dl);
		put("page", named("surface.sidebar") ?? shift(dark ? -0.04 : -0.03));
		put("raised", named("surface.raised") ?? shift(dark ? 0.03 : 0.015));
		put("sunken", named("surface.sunken") ?? shift(dark ? 0.07 : -0.03));
	}

	if (set["text.primary"]) put("text", set["text.primary"]);
	if (set["text.muted"]) put("textMuted", set["text.muted"]);
	if (set["text.primary"] || set["text.muted"])
		put("textSecondary", mix(get("text"), get("textMuted"), 0.45));
	if (set["text.muted"] || canvas)
		put("textFaint", mix(get("textMuted"), get("canvas"), 0.35));

	if (set["border.default"]) put("border", set["border.default"]);
	if (set["border.default"] || canvas)
		put("borderSubtle", mix(get("border"), get("canvas"), 0.5));

	if (set.accent) {
		put("accent", set.accent);
		put("accentText", set.accent);
	}
	if (set.accent || canvas) {
		// Soft accent is a surface too (highlights): keep it tied to the canvas.
		const a = get("accent");
		put(
			"accentSoft",
			layout === "flat"
				? get("canvas")
				: { ...mix(get("canvas"), a, 0.2), h: a.h },
		);
	}
	if (canvas) {
		// Status tints follow the canvas too (a light tint behind red text on a dark page would clash).
		for (const tone of TONES) {
			const fg = get(tone);
			put(
				`${tone}Bg`,
				layout === "flat"
					? get("canvas")
					: { ...mix(get("canvas"), fg, 0.14), h: fg.h },
			);
		}
	}

	// The error fill follows the canvas like the status tints; error text is
	// the normal text colour on it (feedback.negative itself is a soft tone).
	if (canvas) {
		const neg = get("negative");
		put(
			"negativeBg",
			layout === "flat"
				? get("canvas")
				: { ...mix(get("canvas"), neg, 0.14), h: neg.h },
		);
	}

	// Check every text role against every surface the phone draws it on.
	const surfaces = SURFACES.map((k) => c[k] as string);
	const withSoft = [
		...surfaces,
		c.accentSoft as string,
		c.negativeBg as string,
	];
	for (const key of ["text", "textSecondary", "textMuted"] as const)
		c[key] = ensureContrast(c[key] as string, withSoft, MIN_TEXT_CONTRAST);
	c.textFaint = ensureContrast(
		c.textFaint as string,
		surfaces,
		MIN_FAINT_CONTRAST,
	);
	c.accentText = ensureContrast(
		c.accentText as string,
		withSoft,
		MIN_TEXT_CONTRAST,
	);
	// Status text sits on the surfaces and on its own tint.
	for (const tone of TONES)
		c[tone] = ensureContrast(
			c[tone] as string,
			[...surfaces, c[`${tone}Bg`] as string],
			MIN_TEXT_CONTRAST,
		);
	// Label on the accent button: whichever of near-black / white reads better.
	c.onAccent =
		worst("#0a0a0a", [c.accent as string]) >=
		worst("#ffffff", [c.accent as string])
			? "#0a0a0a"
			: "#ffffff";
	return c;
}

const roundHalf = (n: number) => Math.round(n * 2) / 2;

/** Base tokens + the theme for one scheme. Without an override the base comes back untouched. */
export function applyThemeOverride(
	base: PhoneTokens,
	scheme: Scheme,
	override: PhoneThemeOverride | null,
): PhoneTokens {
	if (!override) return base;
	const { theme } = override;
	const radiusFactor =
		theme.radius === undefined ? 1 : theme.radius / MAC_DEFAULT_RADIUS;
	const spaceFactor = theme.spaceScale ?? 1;
	return {
		color: themedColors(base.color, scheme, theme[scheme]),
		space:
			spaceFactor === 1
				? base.space
				: Object.fromEntries(
						Object.entries(base.space).map(([k, v]) => [
							k,
							roundHalf(v * spaceFactor),
						]),
					),
		radius:
			radiusFactor === 1
				? base.radius
				: Object.fromEntries(
						Object.entries(base.radius).map(([k, v]) => [
							k,
							k === "full" ? v : Math.round(v * radiusFactor * 2) / 2,
						]),
					),
	};
}

export { DEFAULT_FONT_PLAN };
