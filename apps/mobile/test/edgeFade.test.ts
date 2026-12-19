import { indieTokens } from "@tektrg/design-tokens";
import { describe, expect, it } from "vitest";
import {
	fadePlan,
	fallbackHeaderHeight,
	parseHex,
	withAlpha,
} from "../src/model/edgeFade";

const spec = indieTokens.edgeFade.top;

describe("edge fade colours", () => {
	it("parses 3, 6 and 8 digit hex, rejects the rest", () => {
		expect(parseHex("#fff")).toEqual([255, 255, 255]);
		expect(parseHex("#F4F4F2")).toEqual([244, 244, 242]);
		expect(parseHex("#12121080")).toEqual([18, 18, 16]);
		expect(parseHex("red")).toBeNull();
		expect(parseHex("#12")).toBeNull();
	});

	it("derives rgba from the token hex and clamps alpha", () => {
		expect(withAlpha("#121210", 0.85)).toBe("rgba(18, 18, 16, 0.85)");
		expect(withAlpha("#121210", 2)).toBe("rgba(18, 18, 16, 1)");
		expect(withAlpha("#121210", -1)).toBe("rgba(18, 18, 16, 0)");
	});

	it("keeps a non-hex colour unchanged instead of guessing", () => {
		expect(withAlpha("transparent", 0.5)).toBe("transparent");
	});
});

describe("edge fade plan", () => {
	it("uses the token ramp over header + tail", () => {
		const p = fadePlan({
			canvas: "#F4F4F2",
			headerHeight: 100,
			spec,
			solid: false,
		});
		expect(p.colors).toEqual([
			"rgba(244, 244, 242, 1)",
			"rgba(244, 244, 242, 0.85)",
			"rgba(244, 244, 242, 0)",
		]);
		expect(p.locations).toEqual([0, 0.5, 1]);
		expect(p.height).toBe(100 + spec.tail);
		expect(p.contentInset).toBe(100 + spec.tail);
	});

	it("follows a themed canvas", () => {
		const p = fadePlan({
			canvas: "#102030",
			headerHeight: 90,
			spec,
			solid: false,
		});
		expect(p.colors[0]).toBe("rgba(16, 32, 48, 1)");
	});

	it("is solid at the bar height with reduced transparency", () => {
		const p = fadePlan({
			canvas: "#F4F4F2",
			headerHeight: 100,
			spec,
			solid: true,
		});
		expect(p.colors).toEqual([
			"rgba(244, 244, 242, 1)",
			"rgba(244, 244, 242, 1)",
		]);
		expect(p.height).toBe(100);
		expect(p.contentInset).toBe(100);
	});

	it("falls back to safe area + 44 when the navigator gives no height", () => {
		expect(fallbackHeaderHeight(59)).toBe(103);
	});
});
