import { existsSync } from "node:fs";
import { THEME_FONTS } from "@mdly/workspace-theme";
import { describe, expect, it } from "vitest";
import {
	BUNDLED_FACES,
	DEFAULT_FONT_PLAN,
	faceName,
	facesToLoad,
	fontPlanFor,
	resolveFont,
	weightOf,
} from "../src/model/fonts";

describe("font plan", () => {
	it("every name the Mac theme accepts maps to something on the phone", () => {
		for (const name of Object.keys(THEME_FONTS)) {
			const plan = fontPlanFor({ "font.body": name });
			expect(plan.body).toBeDefined();
			const isDefaultFallback = plan.body === DEFAULT_FONT_PLAN.body;
			// only `system` may equal the default (it is the system face)
			if (name !== "system") expect(isDefaultFallback, name).toBe(false);
		}
	});

	it("unset roles keep today's defaults (system text, Menlo code)", () => {
		const plan = fontPlanFor({ "font.heading": "Fraunces" });
		expect(plan.body).toEqual({ kind: "system", family: undefined });
		expect(plan.code).toEqual({ kind: "system", family: "Menlo" });
		expect(plan.heading).toEqual({ kind: "bundled", family: "Fraunces" });
	});

	it("system names map to the iOS design families", () => {
		expect(fontPlanFor({ "font.body": "system-serif" }).body).toEqual({
			kind: "system",
			family: "ui-serif",
		});
		expect(fontPlanFor({ "font.body": "system-rounded" }).body).toEqual({
			kind: "system",
			family: "ui-rounded",
		});
		expect(fontPlanFor({ "font.code": "system-mono" }).code).toEqual({
			kind: "system",
			family: "ui-monospace",
		});
	});

	it("a bundled face file exists for every shipped weight", () => {
		for (const [family, weights] of Object.entries(BUNDLED_FACES))
			for (const w of weights) {
				const file = `${family.replace(/ /g, "")}-${w}.ttf`;
				expect(
					existsSync(new URL(`../assets/fonts/${file}`, import.meta.url)),
					file,
				).toBe(true);
			}
	});

	it("loads only the faces a plan uses", () => {
		expect(facesToLoad(DEFAULT_FONT_PLAN)).toEqual([]);
		expect(
			facesToLoad(
				fontPlanFor({ "font.body": "Inter", "font.code": "Lilex" }),
			).sort(),
		).toEqual(
			[
				faceName("Inter", 400),
				faceName("Inter", 600),
				faceName("Lilex", 400),
				faceName("Lilex", 600),
			].sort(),
		);
	});
});

describe("resolveFont", () => {
	const plan = fontPlanFor({
		"font.body": "Inter",
		"font.heading": "Instrument Serif",
	});
	const none = new Set<string>();

	it("falls back to the system face until (or unless) the bundled one loads", () => {
		expect(resolveFont(plan, "body", 400, none)).toEqual({
			fontFamily: undefined,
			fontWeight: undefined,
		});
		expect(resolveFont(plan, "body", 600, none)).toEqual({
			fontFamily: undefined,
			fontWeight: "600",
		});
		expect(resolveFont(plan, "heading", 700, none).fontFamily).toBe("ui-serif");
	});

	it("uses the loaded face and never fakes its weight", () => {
		const loaded = new Set([faceName("Inter", 400), faceName("Inter", 600)]);
		expect(resolveFont(plan, "body", 400, loaded)).toEqual({
			fontFamily: "mdly-Inter-400",
		});
		expect(resolveFont(plan, "body", 500, loaded)).toEqual({
			fontFamily: "mdly-Inter-400",
		});
		expect(resolveFont(plan, "body", 700, loaded)).toEqual({
			fontFamily: "mdly-Inter-600",
		});
	});

	it("a family with one weight shows bold as that weight", () => {
		const loaded = new Set([faceName("Instrument Serif", 400)]);
		expect(resolveFont(plan, "heading", 700, loaded)).toEqual({
			fontFamily: "mdly-InstrumentSerif-400",
		});
	});

	it("a face that is only half loaded still falls back for the missing weight", () => {
		const loaded = new Set([faceName("Inter", 400)]);
		expect(resolveFont(plan, "body", 700, loaded).fontFamily).toBeUndefined();
		expect(resolveFont(plan, "body", 700, loaded).fontWeight).toBe("700");
	});

	it("reads RN weight values", () => {
		expect(weightOf(undefined)).toBe(400);
		expect(weightOf("bold")).toBe(700);
		expect(weightOf("600")).toBe(600);
		expect(weightOf("garbage")).toBe(400);
	});
});
