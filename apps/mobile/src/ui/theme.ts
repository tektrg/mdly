import { indieTokens } from "@tektrg/design-tokens";
import { useColorScheme } from "react-native";

/**
 * The shared Indie design tokens (IndieLibKit → @tektrg/design-tokens),
 * resolved for the current light/dark scheme. No raw colors in this app:
 * every color below is a semantic token.
 */
type Scheme = "light" | "dark";

/**
 * MDLY's accent: not picked yet in the indie accent registry, so the
 * system default (butter) until the owner chooses.
 */
const ACCENT = "butter" as const;

function build(scheme: Scheme) {
	const c = indieTokens.color[scheme] as Record<string, string>;
	const accent = indieTokens.accentPresets[ACCENT][scheme];
	return {
		scheme,
		color: {
			page: c["surface.page"],
			canvas: c["surface.canvas"],
			raised: c["surface.raised"],
			sunken: c["surface.sunken"],
			text: c["text.primary"],
			textSecondary: c["text.secondary"],
			textMuted: c["text.muted"],
			textFaint: c["text.faint"],
			border: c["border.default"],
			borderSubtle: c["border.subtle"],
			accent: accent.default,
			accentSoft: accent.soft,
			accentText: accent.text,
			onAccent: accent.on,
			need: c["status.need"],
			needBg: c["status.need-bg"],
			run: c["status.run"],
			runBg: c["status.run-bg"],
			warn: c["status.warn"],
			warnBg: c["status.warn-bg"],
			park: c["status.park"],
			parkBg: c["status.park-bg"],
			ask: c["status.ask"],
			askBg: c["status.ask-bg"],
		},
		space: indieTokens.space as Record<string, number>,
		radius: indieTokens.radius as Record<string, number>,
	};
}

const THEMES = { light: build("light"), dark: build("dark") };
export type Theme = (typeof THEMES)["light"];

export function useTheme(): Theme {
	return THEMES[useColorScheme() === "dark" ? "dark" : "light"];
}

export type Tone = "need" | "run" | "warn" | "park" | "ask";

export function toneColors(
	theme: Theme,
	tone: Tone,
): { fg: string; bg: string } {
	const c = theme.color;
	return {
		need: { fg: c.need, bg: c.needBg },
		run: { fg: c.run, bg: c.runBg },
		warn: { fg: c.warn, bg: c.warnBg },
		park: { fg: c.park, bg: c.parkBg },
		ask: { fg: c.ask, bg: c.askBg },
	}[tone];
}
