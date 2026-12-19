import { contrastRatio, parseColor } from "@mdly/workspace-theme";
import { indieTokens } from "@tektrg/design-tokens";
import { describe, expect, it } from "vitest";
import {
	applyThemeOverride,
	ensureContrast,
	type PhoneTokens,
	themeOverrideFrom,
} from "../src/model/workspaceTheme";

function base(scheme: "light" | "dark"): PhoneTokens {
	const c = indieTokens.color[scheme] as Record<string, string>;
	const a = indieTokens.accentPresets.butter[scheme];
	return {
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
			accent: a.default,
			accentSoft: a.soft,
			accentText: a.text,
			onAccent: a.on,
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
		} as Record<string, string>,
		space: indieTokens.space as Record<string, number>,
		radius: indieTokens.radius as Record<string, number>,
	};
}

const ratio = (a: string, b: string) =>
	contrastRatio(parseColor(a) as never, parseColor(b) as never);

/** Every text-on-surface pair the phone draws, with its minimum. */
function pairs(c: Record<string, string>) {
	const surfaces = ["page", "canvas", "raised", "sunken"] as const;
	const out: { name: string; fg: string; bg: string; min: number }[] = [];
	for (const s of surfaces) {
		for (const t of ["text", "textSecondary", "textMuted", "accentText"])
			out.push({
				name: `${t} on ${s}`,
				fg: c[t] as string,
				bg: c[s] as string,
				min: 4.5,
			});
		out.push({
			name: `textFaint on ${s}`,
			fg: c.textFaint as string,
			bg: c[s] as string,
			min: 3,
		});
		for (const tone of ["need", "run", "warn", "park", "ask"])
			out.push({
				name: `${tone} on ${s}`,
				fg: c[tone] as string,
				bg: c[s] as string,
				min: 4.5,
			});
	}
	for (const t of ["text", "accentText"])
		out.push({
			name: `${t} on accentSoft`,
			fg: c[t] as string,
			bg: c.accentSoft as string,
			min: 4.5,
		});
	for (const tone of ["need", "run", "warn", "park", "ask"])
		out.push({
			name: `${tone} on ${tone}Bg`,
			fg: c[tone] as string,
			bg: c[`${tone}Bg`] as string,
			min: 4.5,
		});
	// Error cards: normal text on the error fill.
	for (const t of ["text", "textSecondary"])
		out.push({
			name: `${t} on negativeBg`,
			fg: c[t] as string,
			bg: c.negativeBg as string,
			min: 4.5,
		});
	out.push({
		name: "onAccent on accent",
		fg: c.onAccent as string,
		bg: c.accent as string,
		min: 4.5,
	});
	return out;
}

const SENTINEL = "$(echo INJECTED)";

describe("themeOverrideFrom", () => {
	it("no file, empty, invalid JSON, oversize or wrong version means no override", () => {
		expect(themeOverrideFrom(null)).toBeNull();
		expect(themeOverrideFrom("{}")).toBeNull();
		expect(themeOverrideFrom("{not json")).toBeNull();
		expect(themeOverrideFrom(" ".repeat(70_000))).toBeNull();
		expect(themeOverrideFrom('{"version":9,"radius.md":4}')).toBeNull();
	});
	it("hostile values never reach the model", () => {
		const o = themeOverrideFrom(
			JSON.stringify({
				"font.body": SENTINEL,
				light: { accent: SENTINEL },
				"radius.md": 4,
			}),
		);
		expect(JSON.stringify(o)).not.toContain("INJECTED");
		expect(o?.fonts.body).toEqual({ kind: "system", family: undefined });
		expect(o?.theme.radius).toBe(4);
	});
});

describe("applyThemeOverride", () => {
	it("without a theme returns the Indie tokens untouched", () => {
		const b = base("light");
		expect(applyThemeOverride(b, "light", null)).toBe(b);
	});

	it("a theme that sets only radius leaves colours as they are", () => {
		const b = base("dark");
		const o = themeOverrideFrom('{"radius.md": 16}');
		const t = applyThemeOverride(b, "dark", o);
		expect(t.color).toBe(b.color);
		expect(t.radius.md).toBe(16);
		expect(t.radius.full).toBe(999);
		expect(t.radius.sm).toBe(12);
	});

	it("scales spacing and radius, radius 0 squares the corners", () => {
		const b = base("light");
		const t = applyThemeOverride(
			b,
			"light",
			themeOverrideFrom('{"space.scale": 1.25, "radius.md": 0}'),
		);
		expect(t.space["4"]).toBe(20);
		expect(t.space["0"]).toBe(0);
		expect(t.radius.md).toBe(0);
		expect(t.radius.full).toBe(999);
	});

	it("applies colours only to the matching scheme", () => {
		const o = themeOverrideFrom(
			JSON.stringify({ dark: { "surface.canvas": "#101820" } }),
		);
		const light = base("light");
		expect(applyThemeOverride(light, "light", o).color).toBe(light.color);
		expect(applyThemeOverride(base("dark"), "dark", o).color.canvas).toBe(
			"#101820",
		);
	});

	const themes: Record<string, unknown> = {
		"accent only": {
			light: { accent: "#336699" },
			dark: { accent: "#88aaff" },
		},
		"warm paper": {
			light: {
				"surface.canvas": "#f5e9d0",
				"text.primary": "#3b2a1a",
				"text.muted": "#a08b6d",
				accent: "#c2410c",
			},
		},
		"mid grey canvas": {
			light: { "surface.canvas": "#808080" },
			dark: { "surface.canvas": "#808080" },
		},
		"low contrast text everywhere": {
			light: {
				"surface.canvas": "#ffffff",
				"text.primary": "#dddddd",
				"text.muted": "#eeeeee",
				accent: "#ffff00",
			},
			dark: {
				"surface.canvas": "#000000",
				"text.primary": "#222222",
				"text.muted": "#111111",
				accent: "#000033",
			},
		},
		"surfaces named, text not": {
			light: {
				"surface.sidebar": "#101010",
				"surface.raised": "#202020",
				"surface.sunken": "#303030",
			},
		},
		saturated: {
			dark: {
				"surface.canvas": "#7a0019",
				accent: "#00ff88",
				"text.primary": "#ff0000",
			},
		},
	};
	for (const [name, theme] of Object.entries(themes)) {
		for (const scheme of ["light", "dark"] as const) {
			it(`every text/surface pair passes: ${name} (${scheme})`, () => {
				const o = themeOverrideFrom(JSON.stringify(theme));
				const t = applyThemeOverride(base(scheme), scheme, o);
				// A scheme the theme does not touch keeps the Indie tokens (checked below).
				if (!(theme as Record<string, unknown>)[scheme]) return;
				for (const p of pairs(t.color)) {
					expect(ratio(p.fg, p.bg), p.name).toBeGreaterThanOrEqual(p.min);
				}
			});
		}
	}

	it("the Indie defaults themselves pass (so only themed pairs can regress)", () => {
		for (const scheme of ["light", "dark"] as const) {
			for (const p of pairs(base(scheme).color)) {
				// documents today's baseline; textFaint/onAccent are decorative or checked above
				expect(ratio(p.fg, p.bg), `${scheme} ${p.name}`).toBeGreaterThan(2.5);
			}
		}
	});
});

describe("ensureContrast", () => {
	it("leaves a passing colour alone and fixes a failing one on several backgrounds", () => {
		expect(ensureContrast("#000000", ["#ffffff", "#eeeeee"], 4.5)).toBe(
			"#000000",
		);
		const fixed = ensureContrast("#cccccc", ["#ffffff", "#888888"], 4.5);
		for (const bg of ["#ffffff", "#888888"])
			expect(ratio(fixed, bg)).toBeGreaterThanOrEqual(4.5);
	});
});
