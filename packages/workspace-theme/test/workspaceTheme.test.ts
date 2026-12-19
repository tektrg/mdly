import { describe, expect, it } from "vitest";
import {
	contrastRatio,
	MAX_THEME_FILE_BYTES,
	normalizeTheme,
	oklchToHex,
	parseColor,
	parseThemeText,
	THEME_DEFAULTS,
	THEME_FONTS,
} from "../src/index";

describe("oklchToHex", () => {
	it("maps the anchors", () => {
		expect(oklchToHex({ l: 1, c: 0, h: 0 })).toBe("#ffffff");
		expect(oklchToHex({ l: 0, c: 0, h: 0 })).toBe("#000000");
	});
	it("round-trips hex through oklch within one step", () => {
		for (const hex of ["#336699", "#aa0000", "#f5f0e6", "#101820", "#ff8800"]) {
			const back = oklchToHex(parseColor(hex) as never);
			for (const i of [1, 3, 5]) {
				const a = Number.parseInt(hex.slice(i, i + 2), 16);
				const b = Number.parseInt(back.slice(i, i + 2), 16);
				expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
			}
		}
	});
	it("clamps out-of-gamut colours to a valid hex", () => {
		expect(oklchToHex({ l: 0.7, c: 0.4, h: 150 })).toMatch(/^#[0-9a-f]{6}$/);
		expect(oklchToHex({ l: 2, c: 0, h: 0 })).toBe("#ffffff");
	});
});

describe("shared model", () => {
	it("defaults pass their own contrast rules", () => {
		for (const mode of ["light", "dark"] as const) {
			const d = THEME_DEFAULTS[mode];
			expect(
				contrastRatio(d["text.primary"], d["surface.canvas"]),
			).toBeGreaterThan(4.5);
		}
	});
	it("fixes low-contrast text and rejects unknown fonts", () => {
		const r = normalizeTheme({
			light: { "surface.canvas": "#ffffff", "text.primary": "#eeeeee" },
			"font.body": "Comic Sans",
		});
		expect(r.adjusted.length).toBeGreaterThan(0);
		expect(r.theme.fonts["font.body"]).toBeUndefined();
		expect(Object.keys(THEME_FONTS)).toContain("Inter");
	});
	it("oversize and invalid JSON give an empty theme", () => {
		expect(parseThemeText("x".repeat(MAX_THEME_FILE_BYTES + 1)).isEmpty).toBe(
			true,
		);
		expect(parseThemeText("{nope").isEmpty).toBe(true);
		expect(parseThemeText(null).isEmpty).toBe(true);
	});
});
