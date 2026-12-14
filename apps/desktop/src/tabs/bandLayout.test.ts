import { describe, expect, it } from "vitest";
import { tabBandInsets } from "./bandLayout";

const base = { stripStart: 300, stripEnd: 1200, lightsEnd: 78, gap: 8 };

describe("tabBandInsets", () => {
	it("keeps tabs clear of the ⋯ pill however wide it grows", () => {
		expect(tabBandInsets({ ...base, pillStart: 1150 }).end).toBe(58);
		// Review chip appears: the pill starts further left, the tabs give way.
		expect(tabBandInsets({ ...base, pillStart: 900 }).end).toBe(308);
	});

	it("clears the traffic lights only when the pane touches the window's left", () => {
		expect(tabBandInsets({ ...base, pillStart: null }).start).toBe(8);
		expect(
			tabBandInsets({ ...base, stripStart: 0, pillStart: null }).start,
		).toBe(86);
	});

	it("never yields a negative inset when the pill is off to the side", () => {
		expect(tabBandInsets({ ...base, pillStart: 1300 }).end).toBe(8);
		expect(tabBandInsets({ ...base, pillStart: null }).end).toBe(8);
	});

	it("a pane narrower than the pill leaves no room rather than overlapping", () => {
		const { start, end } = tabBandInsets({
			stripStart: 0,
			stripEnd: 200,
			lightsEnd: 78,
			pillStart: 120,
			gap: 8,
		});
		expect(start + end).toBeGreaterThanOrEqual(200 - 120 + 78);
	});
});
