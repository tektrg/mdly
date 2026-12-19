import { describe, expect, it } from "vitest";
import {
	effectiveScale,
	headingRole,
	scaledWidth,
	TYPE_SCALE,
	type TypeRole,
} from "../src/model/typeScale";

// iOS accessibility sizes top out near 3.1x for body text.
const LARGEST = 3.1;
const roles = Object.keys(TYPE_SCALE) as TypeRole[];

describe("type scale", () => {
	it("note reading text scales fully", () => {
		for (const r of ["body", "code"] as const)
			expect(TYPE_SCALE[r].maxFontSizeMultiplier).toBeUndefined();
	});

	it("layout-critical text is capped tight", () => {
		for (const r of ["cell", "cellHead", "badge", "caption"] as const) {
			const cap = TYPE_SCALE[r].maxFontSizeMultiplier;
			expect(cap).toBeDefined();
			expect(cap as number).toBeLessThanOrEqual(1.4);
		}
	});

	it("everything else has a cap of at most 1.6", () => {
		for (const r of roles) {
			if (r === "body" || r === "code") continue;
			expect(TYPE_SCALE[r].maxFontSizeMultiplier ?? 99).toBeLessThanOrEqual(
				1.6,
			);
		}
	});

	it("line height always leaves room for the glyphs", () => {
		for (const r of roles)
			expect(TYPE_SCALE[r].lineHeight).toBeGreaterThanOrEqual(
				TYPE_SCALE[r].fontSize * 1.2,
			);
	});

	it("the heading ladder steps down and h1 stays sane at the largest size", () => {
		const sizes = [1, 2, 3, 4, 5, 6].map(
			(l) => TYPE_SCALE[headingRole(l)].fontSize,
		);
		for (let i = 1; i < sizes.length; i++)
			expect(sizes[i]).toBeLessThanOrEqual(sizes[i - 1] as number);
		expect(
			(sizes[0] as number) * effectiveScale("h1", LARGEST),
		).toBeLessThanOrEqual(46);
		// A heading is never smaller than body at any shared scale.
		expect(sizes[5]).toBeGreaterThanOrEqual(TYPE_SCALE.body.fontSize);
	});

	it("heading level is clamped", () => {
		expect(headingRole(0)).toBe("h1");
		expect(headingRole(9)).toBe("h6");
	});

	it("capped cells never render text bigger than the cap", () => {
		expect(effectiveScale("cell", LARGEST)).toBe(1.3);
		expect(effectiveScale("body", LARGEST)).toBe(LARGEST);
		expect(effectiveScale("body", 0.9)).toBe(0.9);
	});

	it("box widths grow with capped text and never shrink below base", () => {
		expect(scaledWidth(140, "cell", 1)).toBe(140);
		expect(scaledWidth(140, "cell", 0.8)).toBe(140);
		expect(scaledWidth(140, "cell", LARGEST)).toBe(182);
	});
});
