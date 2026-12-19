import { describe, expect, it } from "vitest";
import { HEADING_FONT_OPTIONS } from "../../desktop/src/lib/theme";
import {
	DEFAULT_FONT_PLAN,
	fontPlanFor,
	IOS_FONT_FAMILIES,
	macFamilyChoice,
	personalFontPlan,
	resolveFont,
} from "../src/model/fonts";
import {
	applyServerFonts,
	personalOverrideFrom,
} from "../src/model/personalFonts";
import { themeOverrideFrom } from "../src/model/workspaceTheme";

const fonts = (editorFont: string, headingFont: string, updatedAt = 1) => ({
	editorFont,
	headingFont,
	updatedAt,
});
const none = new Set<string>();

describe("Mac family name → phone face", () => {
	it("bundled families use the bundled files, any casing", () => {
		expect(macFamilyChoice("Inter")).toEqual({
			kind: "bundled",
			family: "Inter",
		});
		expect(macFamilyChoice("geist mono")).toEqual({
			kind: "bundled",
			family: "Geist Mono",
		});
		expect(macFamilyChoice("Instrument Serif")).toEqual({
			kind: "bundled",
			family: "Instrument Serif",
		});
	});

	it("iOS built-in families use the system font by name, with their weights", () => {
		expect(macFamilyChoice("Avenir Next")).toMatchObject({
			kind: "system",
			family: "Avenir Next",
		});
		expect(macFamilyChoice("  georgia ")).toMatchObject({
			kind: "system",
			family: "Georgia",
		});
		for (const name of Object.keys(IOS_FONT_FAMILIES))
			expect(macFamilyChoice(name), name).toMatchObject({ kind: "system" });
	});

	it("Apple's own Mac names map to the iOS design families", () => {
		expect(macFamilyChoice("SF Pro")).toEqual({
			kind: "system",
			family: undefined,
		});
		expect(macFamilyChoice("New York")).toEqual({
			kind: "system",
			family: "ui-serif",
		});
		expect(macFamilyChoice("SF Mono")).toEqual({
			kind: "system",
			family: "ui-monospace",
		});
	});

	it("an unknown (Mac-only) font falls back to the system font", () => {
		expect(macFamilyChoice("Comic Sans Mac Only")).toEqual({
			kind: "system",
			family: undefined,
		});
		expect(macFamilyChoice("__proto__")).toEqual({
			kind: "system",
			family: undefined,
		});
	});
});

describe("personalFontPlan precedence", () => {
	const themed = fontPlanFor({
		"font.body": "Georgia",
		"font.heading": "Fraunces",
	});

	it("no personal choice keeps the theme's fonts", () => {
		expect(personalFontPlan(themed, null)).toEqual(themed);
		expect(personalFontPlan(themed, fonts("system", "default"))).toEqual(
			themed,
		);
	});

	it("the personal editor font beats the theme's body font; code is untouched", () => {
		const plan = personalFontPlan(themed, fonts("Avenir Next", "default"));
		expect(plan.body).toMatchObject({ kind: "system", family: "Avenir Next" });
		expect(plan.heading).toEqual(themed.heading);
		expect(plan.code).toEqual(themed.code);
	});

	it("the personal heading font beats the theme's heading font", () => {
		const plan = personalFontPlan(themed, fonts("system", "instrument-serif"));
		expect(plan.heading).toEqual({
			kind: "bundled",
			family: "Instrument Serif",
		});
		expect(plan.body).toEqual(themed.body);
	});

	it("beats the defaults when the theme sets nothing", () => {
		const plan = personalFontPlan(
			DEFAULT_FONT_PLAN,
			fonts("Georgia", "fraunces"),
		);
		expect(plan.body).toMatchObject({ family: "Georgia" });
		expect(plan.heading).toEqual({ kind: "bundled", family: "Fraunces" });
	});

	it("every Mac heading id maps to a phone face", () => {
		for (const { id } of HEADING_FONT_OPTIONS) {
			const plan = personalFontPlan(DEFAULT_FONT_PLAN, fonts("system", id));
			if (id === "default")
				expect(plan.heading).toEqual(DEFAULT_FONT_PLAN.heading);
			else expect(plan.heading, id).not.toEqual(DEFAULT_FONT_PLAN.heading);
		}
		expect(
			personalFontPlan(DEFAULT_FONT_PLAN, fonts("system", "system-serif"))
				.heading,
		).toEqual({ kind: "system", family: "ui-serif" });
	});

	it("an unknown heading id falls back to the system font", () => {
		expect(
			personalFontPlan(themed, fonts("system", "future-font")).heading,
		).toEqual({ kind: "system", family: undefined });
	});
});

describe("weights of a named iOS family", () => {
	it("snaps to a weight the family has (never a missing one)", () => {
		const plan = personalFontPlan(
			DEFAULT_FONT_PLAN,
			fonts("Georgia", "default"),
		);
		expect(resolveFont(plan, "body", 400, none)).toEqual({
			fontFamily: "Georgia",
			fontWeight: undefined,
		});
		expect(resolveFont(plan, "body", 600, none)).toEqual({
			fontFamily: "Georgia",
			fontWeight: "700",
		});
		expect(resolveFont(plan, "body", 500, none).fontWeight).toBeUndefined();
	});
	it("a family with a 600 keeps it", () => {
		const plan = personalFontPlan(
			DEFAULT_FONT_PLAN,
			fonts("Avenir Next", "default"),
		);
		expect(resolveFont(plan, "body", 600, none).fontWeight).toBe("600");
	});
});

describe("personalOverrideFrom + themeOverrideFrom", () => {
	it("nothing personal and no theme changes nothing", () => {
		expect(themeOverrideFrom(null, null)).toBeNull();
		expect(personalOverrideFrom(null)).toBeNull();
		expect(personalOverrideFrom(fonts("system", "default"))).toBeNull();
	});

	it("a personal font alone still produces an override (colours untouched)", () => {
		const o = themeOverrideFrom(null, fonts("Georgia", "default"));
		expect(o?.fonts.body).toMatchObject({ family: "Georgia" });
		expect(o?.theme.light).toEqual({});
	});

	it("beats the workspace theme's font but keeps its colours", () => {
		const text = JSON.stringify({
			version: 1,
			"font.body": "Inter",
			"font.heading": "Fraunces",
			light: { "text.primary": "#222222" },
		});
		const o = themeOverrideFrom(text, fonts("Menlo", "default"));
		expect(o?.fonts.body).toMatchObject({ family: "Menlo" });
		expect(o?.fonts.heading).toEqual({ kind: "bundled", family: "Fraunces" });
		expect(Object.keys(o?.theme.light ?? {})).toContain("text.primary");
	});
});

describe("applyServerFonts (cached on the session)", () => {
	const session = { user: { id: "u" }, fonts: fonts("Georgia", "default", 5) };
	it("a newer server value replaces the cached one", () => {
		const next = applyServerFonts(session, fonts("Menlo", "fraunces", 9));
		expect(next.fonts).toEqual(fonts("Menlo", "fraunces", 9));
	});
	it("the same value returns the same object", () => {
		expect(applyServerFonts(session, { ...session.fonts })).toBe(session);
	});
	it("the server having nothing clears the cached value", () => {
		expect(applyServerFonts(session, null).fonts).toBeUndefined();
		const bare: { user: { id: string }; fonts?: ReturnType<typeof fonts> } = {
			user: { id: "u" },
		};
		expect(applyServerFonts(bare, null)).toBe(bare);
	});
	it("an invalid or oversized server value keeps what is cached", () => {
		expect(applyServerFonts(session, { editorFont: "" })).toBe(session);
		expect(applyServerFonts(session, "garbage")).toBe(session);
		expect(applyServerFonts(session, undefined)).toBe(session);
	});
});
