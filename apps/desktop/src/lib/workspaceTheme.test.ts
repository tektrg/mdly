import { describe, expect, it } from "vitest";
import {
	contrastRatio,
	MAX_THEME_FILE_BYTES,
	mergeThemePatch,
	normalizeTheme,
	parseColor,
	parseThemeText,
	themeToCss,
} from "./workspaceTheme";

const SENTINEL = "$(echo INJECTED)";

describe("parseColor", () => {
	it("reads hex, rgb and oklch", () => {
		expect(parseColor("#fff")?.l).toBeCloseTo(1, 2);
		expect(parseColor("#000000")?.l).toBeCloseTo(0, 2);
		expect(parseColor("rgb(255, 0, 0)")?.h).toBeCloseTo(29.2, 0);
		expect(parseColor("rgb(255 255 255)")?.l).toBeCloseTo(1, 2);
		expect(parseColor("oklch(0.5 0.1 120)")).toEqual({
			l: 0.5,
			c: 0.1,
			h: 120,
		});
		expect(parseColor("oklch(50% 0.1 120deg)")?.l).toBe(0.5);
	});
	it("rejects junk", () => {
		for (const bad of [
			"red",
			"#ggg",
			"rgb(300,0,0)",
			"oklch(2 0 0)",
			"#fff; background:url(x)",
			"var(--x)",
			SENTINEL,
			42,
			null,
			"#".repeat(1000),
		]) {
			expect(parseColor(bad)).toBeNull();
		}
	});
});

describe("normalizeTheme", () => {
	it("keeps valid keys, rejects bad values and unknown keys per key", () => {
		const report = normalizeTheme({
			version: 1,
			light: { accent: "#2f6fed", "text.primary": "nope", bogus: "#fff" },
			"font.body": "Inter",
			"font.code": "Comic Sans",
			"space.scale": 1.1,
			"radius.md": 999,
			extra: true,
		});
		expect(report.applied).toEqual([
			"light.accent",
			"font.body",
			"space.scale",
		]);
		expect(report.rejected.map((r) => r.key)).toEqual([
			"light.text.primary",
			"light.bogus",
			"font.code",
			"radius.md",
			"extra",
		]);
		expect(report.theme.fonts["font.body"]).toBe("Inter");
	});

	it("is empty for missing input and partial themes stay partial", () => {
		expect(normalizeTheme(null).isEmpty).toBe(true);
		const partial = normalizeTheme({ dark: { accent: "#88aaff" } });
		expect(Object.keys(partial.theme.light)).toEqual([]);
		expect(Object.keys(partial.theme.dark)).toEqual(["accent"]);
	});

	it("ignores an unknown version entirely", () => {
		const report = normalizeTheme({ version: 2, light: { accent: "#000" } });
		expect(report.isEmpty).toBe(true);
		expect(report.rejected[0]?.key).toBe("version");
	});

	it("adjusts low-contrast text until AA passes and reports it", () => {
		const report = normalizeTheme({
			light: { "surface.canvas": "#ffffff", "text.primary": "#dddddd" },
		});
		const fixed = report.theme.light["text.primary"];
		const bg = report.theme.light["surface.canvas"];
		expect(fixed && bg && contrastRatio(fixed, bg)).toBeGreaterThanOrEqual(4.5);
		expect(report.adjusted.map((a) => a.key)).toContain("light.text.primary");
	});

	it("a dark background alone pulls default text along", () => {
		const report = normalizeTheme({ light: { "surface.canvas": "#111111" } });
		const text = report.theme.light["text.primary"];
		expect(text).toBeDefined();
		expect(
			text && contrastRatio(text, report.theme.light["surface.canvas"]!),
		).toBeGreaterThanOrEqual(4.5);
	});

	it("leaves passing pairs alone", () => {
		const report = normalizeTheme({
			dark: { "surface.canvas": "#101010", "text.primary": "#f0f0f0" },
		});
		expect(report.adjusted).toEqual([]);
	});

	it("survives hostile shapes", () => {
		for (const input of [
			[],
			"string",
			42,
			{ light: "x" },
			{ light: [SENTINEL] },
			{ __proto__: { accent: "#fff" } },
			JSON.parse(
				'{"__proto__": {"polluted": 1}, "light": {"constructor": "#fff"}}',
			),
			{ [SENTINEL]: SENTINEL },
		]) {
			const report = normalizeTheme(input);
			expect(themeToCss(report.theme)).not.toContain("INJECTED");
		}
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});
});

describe("parseThemeText", () => {
	it("handles bad JSON and oversized files", () => {
		expect(parseThemeText("{nope").parseError).toMatch(/JSON/);
		const huge = `{"x":"${"a".repeat(MAX_THEME_FILE_BYTES)}"}`;
		expect(parseThemeText(huge).parseError).toMatch(/larger/);
		expect(parseThemeText(null).isEmpty).toBe(true);
	});
});

describe("mergeThemePatch", () => {
	it("merges, deletes with null, and drops invalid values", () => {
		const merged = mergeThemePatch(
			{ version: 1, light: { accent: "#111111" }, "font.body": "Inter" },
			{
				light: { "text.primary": "#222222", accent: null },
				"font.body": null,
				"font.code": "Lilex",
				junk: 1,
				dark: { accent: SENTINEL },
			},
		);
		expect(merged).toEqual({
			version: 1,
			light: { "text.primary": "#222222" },
			"font.code": "Lilex",
		});
	});
});

describe("themeToCss", () => {
	it("emits only formatted values under mode selectors", () => {
		const css = themeToCss(
			normalizeTheme({
				light: { accent: "#2f6fed" },
				dark: { "surface.canvas": "#000000" },
				"font.code": "Lilex",
				"radius.md": 10,
				"space.scale": 1.25,
			}).theme,
		);
		expect(css).toContain(":root:root:not(.dark)");
		expect(css).toContain("--brand: oklch(");
		expect(css).toContain(":root:root.dark");
		expect(css).toContain("--radius: 10px;");
		expect(css).toContain("--space-4: 20px;");
		expect(css).toContain("--font-mono: Lilex");
		expect(themeToCss(normalizeTheme(null).theme)).toBe("");
	});
});
