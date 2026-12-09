import { describe, expect, it } from "vitest";
import {
	firstDeepLinkArg,
	parseDeepLink,
	parseDemoLaunch,
	parseWindowSize,
} from "./demoLaunch";

describe("parseDemoLaunch", () => {
	it("is all off by default", () => {
		expect(parseDemoLaunch([], {})).toEqual({
			demo: false,
			windowSize: null,
			theme: null,
		});
	});

	it("reads env", () => {
		expect(
			parseDemoLaunch([], {
				MDLY_DEMO: "1",
				MDLY_WINDOW_SIZE: "1440x900",
				MDLY_THEME: "dark",
			}),
		).toEqual({
			demo: true,
			windowSize: { width: 1440, height: 900 },
			theme: "dark",
		});
	});

	it("CLI flags win over env", () => {
		const options = parseDemoLaunch(
			["--demo", "--window-size=880x900", "--theme=light"],
			{ MDLY_WINDOW_SIZE: "1440x900", MDLY_THEME: "dark" },
		);
		expect(options.windowSize).toEqual({ width: 880, height: 900 });
		expect(options.theme).toBe("light");
		expect(options.demo).toBe(true);
	});

	it("ignores bad values", () => {
		expect(parseDemoLaunch(["--theme=pink"], {}).theme).toBeNull();
		expect(parseWindowSize("1440")).toBeNull();
		expect(parseWindowSize("100x100")).toBeNull();
		expect(parseWindowSize("99999x900")).toBeNull();
		expect(parseWindowSize("$(echo INJECTED)x900")).toBeNull();
	});
});

describe("parseDeepLink", () => {
	it("parses workspace, path and view", () => {
		expect(
			parseDeepLink(
				"mdly://open?workspace=%2FUsers%2Fme%2Fmdly-demo%2Fnorthwind&path=skills%2Frefund-policy.md&view=Content%20board",
			),
		).toEqual({
			workspace: "/Users/me/mdly-demo/northwind",
			path: "skills/refund-policy.md",
			view: "Content board",
		});
	});

	it("allows a view-only link", () => {
		expect(parseDeepLink("mdly://open?view=recent")).toEqual({
			workspace: null,
			path: null,
			view: "recent",
		});
	});

	it("rejects escapes and foreign links", () => {
		expect(parseDeepLink("mdly://open?path=..%2F..%2Fetc%2Fpasswd")).toBeNull();
		expect(parseDeepLink("mdly://open?path=a%2F..%2F..%2Fb.md")).toBeNull();
		expect(parseDeepLink("mdly://open?path=%2Fetc%2Fpasswd")).toBeNull();
		expect(parseDeepLink("mdly://open?workspace=relative%2Fdir")).toBeNull();
		expect(parseDeepLink("mdly://delete?path=a.md")).toBeNull();
		expect(parseDeepLink("https://open?path=a.md")).toBeNull();
		expect(parseDeepLink("mdly://open")).toBeNull();
		expect(parseDeepLink("not a url")).toBeNull();
	});

	it("keeps an inert sentinel as plain text", () => {
		const link = parseDeepLink(
			`mdly://open?view=${encodeURIComponent("$(echo INJECTED)")}`,
		);
		expect(link?.view).toBe("$(echo INJECTED)");
	});

	it("finds the deep link among argv", () => {
		expect(firstDeepLinkArg(["/app", "--demo", "mdly://open?view=x"])).toBe(
			"mdly://open?view=x",
		);
		expect(firstDeepLinkArg(["/app"])).toBeNull();
	});
});
