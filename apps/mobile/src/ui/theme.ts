import { indieTokens } from "@tektrg/design-tokens";
import { createContext, useContext, useMemo } from "react";
import { useColorScheme } from "react-native";
import { DEFAULT_FONT_PLAN, type FontPlan } from "../model/fonts";
import {
	applyThemeOverride,
	type PhoneThemeOverride,
} from "../model/workspaceTheme";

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

function build(scheme: Scheme, override: PhoneThemeOverride | null = null) {
	const c = indieTokens.color[scheme] as Record<string, string>;
	const accent = indieTokens.accentPresets[ACCENT][scheme];
	const base = {
		color: <Record<ColorName, string>>{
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
			negative: c["feedback.negative"],
			negativeBg: c["feedback.negative-soft"],
		},
		space: indieTokens.space as Record<string, number>,
		radius: indieTokens.radius as Record<string, number>,
	};
	const themed = applyThemeOverride(base, scheme, override);
	return {
		scheme,
		color: themed.color as Record<ColorName, string>,
		space: themed.space,
		radius: themed.radius,
		fonts: override?.fonts ?? DEFAULT_FONT_PLAN,
	};
}

type Tint = "need" | "run" | "warn" | "park" | "ask";
type ColorName =
	| "page"
	| "canvas"
	| "raised"
	| "sunken"
	| "text"
	| "textSecondary"
	| "textMuted"
	| "textFaint"
	| "border"
	| "borderSubtle"
	| "accent"
	| "accentSoft"
	| "accentText"
	| "onAccent"
	| "negative"
	| "negativeBg"
	| Tint
	| `${Tint}Bg`;

const THEMES = { light: build("light"), dark: build("dark") };
export type Theme = {
	scheme: Scheme;
	color: Record<ColorName, string>;
	space: Record<string, number>;
	radius: Record<string, number>;
	fonts: FontPlan;
};

/** The open workspace's theme (from the Mac's `.hubble/theme.json`), or null for the Indie defaults. */
export const ThemeOverrideContext = createContext<PhoneThemeOverride | null>(
	null,
);

export function useTheme(): Theme {
	const scheme: Scheme = useColorScheme() === "dark" ? "dark" : "light";
	const override = useContext(ThemeOverrideContext);
	return useMemo(
		() => (override ? build(scheme, override) : THEMES[scheme]),
		[scheme, override],
	);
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
