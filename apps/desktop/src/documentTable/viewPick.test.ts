import { describe, expect, it } from "vitest";
import { viewPickAction } from "./viewPick";

describe("viewPickAction", () => {
	it("ignores the active view when no plugin screen is open", () => {
		expect(viewPickAction("saved:a", "saved:a", false)).toBe("ignore");
	});
	it("leaves the plugin screen when the active view is picked", () => {
		expect(viewPickAction("saved:a", "saved:a", true)).toBe("leave-screen");
	});
	it("selects another view whether or not a plugin screen is open", () => {
		expect(viewPickAction("saved:b", "saved:a", false)).toBe("select");
		expect(viewPickAction("saved:b", "saved:a", true)).toBe("select");
		expect(viewPickAction("recent", null, false)).toBe("select");
	});
});
