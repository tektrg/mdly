import { describe, expect, it } from "vitest";
import {
	incomingWins,
	MAX_CLOCK_LEAD_MS,
	parseUserSettings,
} from "./userSettings.js";

const good = {
	editorFont: "Avenir Next",
	headingFont: "fraunces",
	updatedAt: 5,
};

describe("parseUserSettings", () => {
	it("accepts a valid value and drops unknown keys", () => {
		expect(parseUserSettings({ ...good, extra: 1 })).toEqual(good);
	});
	it("trims the editor font", () => {
		expect(
			parseUserSettings({ ...good, editorFont: "  Georgia " })?.editorFont,
		).toBe("Georgia");
	});
	it.each([
		["not an object", "x"],
		["array", []],
		["null", null],
		["empty editor font", { ...good, editorFont: "  " }],
		["oversized editor font", { ...good, editorFont: "a".repeat(121) }],
		["control character", { ...good, editorFont: "Ave\u0000nir" }],
		["number editor font", { ...good, editorFont: 3 }],
		["bad heading id", { ...good, headingFont: "Fraunces!" }],
		["long heading id", { ...good, headingFont: "a".repeat(41) }],
		["fractional stamp", { ...good, updatedAt: 1.5 }],
		["negative stamp", { ...good, updatedAt: -1 }],
		["string stamp", { ...good, updatedAt: "5" }],
	])("rejects %s", (_name, value) => {
		expect(parseUserSettings(value)).toBeNull();
	});
});

describe("incomingWins", () => {
	it("wins over nothing and over older, loses on tie or newer", () => {
		expect(incomingWins(null, good)).toBe(true);
		expect(incomingWins({ ...good, updatedAt: 4 }, good)).toBe(true);
		expect(incomingWins({ ...good, updatedAt: 5 }, good)).toBe(false);
		expect(incomingWins({ ...good, updatedAt: 6 }, good)).toBe(false);
	});
	it("tolerates five minutes of clock lead", () => {
		expect(MAX_CLOCK_LEAD_MS).toBe(300000);
	});
});
