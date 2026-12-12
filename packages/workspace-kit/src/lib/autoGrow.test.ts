import { describe, expect, it } from "vitest";
import { AUTO_GROW_TEXTAREA_CLASS, computeAutoGrowHeight } from "./autoGrow";

describe("computeAutoGrowHeight", () => {
	it("grows with content between min and max", () => {
		expect(
			computeAutoGrowHeight({
				scrollHeight: 120,
				minHeight: 56,
				maxHeight: 288,
			}),
		).toBe(120);
	});
	it("never shrinks below the minimum (empty box after send)", () => {
		expect(
			computeAutoGrowHeight({
				scrollHeight: 20,
				minHeight: 56,
				maxHeight: 288,
			}),
		).toBe(56);
	});
	it("caps at the maximum, then the box scrolls", () => {
		expect(
			computeAutoGrowHeight({
				scrollHeight: 900,
				minHeight: 56,
				maxHeight: 288,
			}),
		).toBe(288);
	});
	it("treats a missing max (none) as uncapped", () => {
		expect(
			computeAutoGrowHeight({ scrollHeight: 900, minHeight: 56, maxHeight: 0 }),
		).toBe(900);
	});
	it("class uses native field-sizing with a capped, scrolling box", () => {
		expect(AUTO_GROW_TEXTAREA_CLASS).toContain("[field-sizing:content]");
		expect(AUTO_GROW_TEXTAREA_CLASS).toContain("overflow-y-auto");
	});
});
