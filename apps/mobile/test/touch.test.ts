import { describe, expect, it } from "vitest";
import { hitSlopFor, MIN_TARGET, reaches44 } from "../src/model/touch";

describe("hitSlopFor", () => {
	it("lifts a 32pt control to 44 with 6pt each side", () => {
		expect(hitSlopFor(32, 32)).toEqual({
			top: 6,
			bottom: 6,
			left: 6,
			right: 6,
		});
	});
	it("gives nothing to a side that is already big enough", () => {
		expect(hitSlopFor(120, 32)).toEqual({
			top: 6,
			bottom: 6,
			left: 0,
			right: 0,
		});
		expect(hitSlopFor(44, 44)).toEqual({
			top: 0,
			bottom: 0,
			left: 0,
			right: 0,
		});
	});
	it("rounds up odd sizes so the target is never short", () => {
		expect(hitSlopFor(31, 31).top).toBe(7);
		for (const n of [8, 16, 20, 24, 28, 31, 32, 43, 44, 60])
			expect(reaches44(n, n)).toBe(true);
	});
	it("min target is 44", () => {
		expect(MIN_TARGET).toBe(44);
	});
});
