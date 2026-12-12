import { describe, expect, it } from "vitest";
import {
	intentFromModifiers,
	recordGesture,
	setOpenIntent,
	takeOpenIntent,
} from "./openIntent";

const mods = (metaKey: boolean, shiftKey = false, altKey = false) => ({
	metaKey,
	shiftKey,
	altKey,
});

describe("open intent", () => {
	it("⌘ = background, ⌘⇧ = focused, plain / ⌥ = none", () => {
		expect(intentFromModifiers(mods(true))).toBe("background");
		expect(intentFromModifiers(mods(true, true))).toBe("focused");
		expect(intentFromModifiers(mods(false, true))).toBeNull();
		expect(intentFromModifiers(mods(true, false, true))).toBeNull();
	});

	it("a gesture is taken once and expires", () => {
		recordGesture(mods(true), 1000);
		expect(takeOpenIntent(1100)).toBe("background");
		expect(takeOpenIntent(1100)).toBeNull();
		recordGesture(mods(true), 1000);
		expect(takeOpenIntent(5000)).toBeNull();
	});

	it("a plain click clears a leftover gesture but not an explicit intent", () => {
		recordGesture(mods(true), 1000);
		recordGesture(mods(false), 1050);
		expect(takeOpenIntent(1100)).toBeNull();
		setOpenIntent("focused", 1000);
		recordGesture(mods(false), 1050);
		expect(takeOpenIntent(30_000)).toBe("focused");
	});
});
