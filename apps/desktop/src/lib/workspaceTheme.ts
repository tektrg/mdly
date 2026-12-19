/**
 * Workspace theme on the desktop: the pure format (parse, validate,
 * contrast-fix) lives in `@mdly/workspace-theme`, shared with mobile and
 * re-exported here; `themeToCss` is the only place that maps tokens onto the
 * app's CSS variables (`packages/ui/src/theme.css`, ADR 0009 contract).
 * The file is untrusted: every value reaching CSS is re-formatted from parsed
 * numbers or picked from a fixed list.
 */
import {
	formatOklch,
	type NormalizedTheme,
	round,
	THEME_COLOR_KEYS,
	THEME_FONT_KEYS,
	THEME_FONTS,
	type ThemeColorKey,
	type ThemeFontKey,
	type ThemeMode,
} from "@mdly/workspace-theme";

export * from "@mdly/workspace-theme";

// --- CSS -------------------------------------------------------------------

/** Indie token → app CSS variables it drives (ADR 0009 names). */
const COLOR_VARS: Record<ThemeColorKey, string[]> = {
	accent: ["--brand", "--ring"],
	"surface.canvas": ["--background", "--card"],
	"surface.sidebar": ["--sidebar"],
	"surface.raised": ["--popover"],
	"surface.sunken": ["--muted", "--secondary"],
	"text.primary": ["--foreground"],
	"text.muted": ["--muted-foreground", "--syntax-muted", "--syntax-comment"],
	"border.default": ["--border", "--input"],
};
const FONT_VARS: Record<ThemeFontKey, string[]> = {
	"font.body": ["--editor-font-family"],
	"font.heading": ["--font-display"],
	"font.code": ["--font-mono"],
};
const SPACE_STEPS: [string, number][] = [
	["0_5", 2],
	["1", 4],
	["1_5", 6],
	["2", 8],
	["2_5", 10],
	["3", 12],
	["4", 16],
	["5", 20],
	["6", 24],
	["8", 32],
];

/**
 * The stylesheet for a normalized theme ("" when empty). Selectors are
 * doubled `:root` so they beat theme.css's `:root[data-contrast]` and
 * `.dark` rules regardless of order.
 */
export function themeToCss(theme: NormalizedTheme): string {
	const shared: string[] = [];
	for (const key of THEME_FONT_KEYS) {
		const name = theme.fonts[key];
		const stack = name ? THEME_FONTS[name] : undefined;
		if (stack) for (const v of FONT_VARS[key]) shared.push(`${v}: ${stack};`);
	}
	if (theme.spaceScale !== undefined) {
		const k = theme.spaceScale;
		shared.push(`--spacing: ${round(0.25 * k, 4)}rem;`);
		for (const [name, px] of SPACE_STEPS)
			shared.push(`--space-${name}: ${round(px * k, 2)}px;`);
	}
	if (theme.radius !== undefined) {
		const r = theme.radius;
		shared.push(
			`--radius: ${r}px;`,
			`--radius-popover: ${round(r * 1.5, 1)}px;`,
			`--radius-row: ${round(r * 0.75, 1)}px;`,
			`--radius-inner: ${round(r * 0.5, 1)}px;`,
		);
	}
	const modeBlock = (mode: ThemeMode) => {
		const lines: string[] = [];
		for (const key of THEME_COLOR_KEYS) {
			const color = theme[mode][key];
			if (color)
				for (const v of COLOR_VARS[key])
					lines.push(`${v}: ${formatOklch(color)};`);
		}
		return lines;
	};
	const blocks: string[] = [];
	if (shared.length) blocks.push(`:root:root {\n\t${shared.join("\n\t")}\n}`);
	const light = modeBlock("light");
	if (light.length)
		blocks.push(`:root:root:not(.dark) {\n\t${light.join("\n\t")}\n}`);
	const dark = modeBlock("dark");
	if (dark.length) blocks.push(`:root:root.dark {\n\t${dark.join("\n\t")}\n}`);
	return blocks.join("\n");
}
