import { describe, expect, it } from "vitest";
import {
	isNeutralPersonalFonts,
	newerPersonalFonts,
	parsePersonalFonts,
	samePersonalChoice,
} from "../src/index";

const good = {
	editorFont: "Avenir Next",
	headingFont: "fraunces",
	updatedAt: 9,
};

describe("parsePersonalFonts", () => {
	it("accepts a valid value, trims, drops unknown keys", () => {
		expect(
			parsePersonalFonts({ ...good, editorFont: " Avenir Next ", x: 1 }),
		).toEqual(good);
	});
	it.each([
		["null", null],
		["array", []],
		["empty family", { ...good, editorFont: "" }],
		["huge family", { ...good, editorFont: "a".repeat(121) }],
		["control char", { ...good, editorFont: "A\nB" }],
		["bad heading id", { ...good, headingFont: "Fraunces Bold" }],
		["no stamp", { editorFont: "x", headingFont: "default" }],
		["fractional stamp", { ...good, updatedAt: 0.5 }],
	])("rejects %s", (_n, v) => expect(parsePersonalFonts(v)).toBeNull());
});

describe("last writer wins", () => {
	it("picks the newer, keeps current on a tie, ignores null", () => {
		const older = { ...good, updatedAt: 1 };
		expect(newerPersonalFonts(older, good)).toBe(good);
		expect(newerPersonalFonts(good, older)).toBe(good);
		expect(newerPersonalFonts(good, { ...older, updatedAt: 9 })).toBe(good);
		expect(newerPersonalFonts(good, null)).toBe(good);
		expect(newerPersonalFonts(null, good)).toBe(good);
	});
});

describe("helpers", () => {
	it("neutral = nothing personal chosen", () => {
		expect(isNeutralPersonalFonts(null)).toBe(true);
		expect(
			isNeutralPersonalFonts({
				editorFont: "system",
				headingFont: "default",
				updatedAt: 1,
			}),
		).toBe(true);
		expect(isNeutralPersonalFonts(good)).toBe(false);
	});
	it("samePersonalChoice ignores the stamp", () => {
		expect(samePersonalChoice(good, { ...good, updatedAt: 99 })).toBe(true);
		expect(samePersonalChoice(good, { ...good, headingFont: "default" })).toBe(
			false,
		);
	});
});
