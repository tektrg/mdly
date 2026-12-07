import type { PluginIconPair } from "@mdly/plugin-host";
import { describe, expect, it } from "vitest";
import { pickImageIcon } from "./pluginIconModel";

const img = (n: string) =>
	({
		kind: "image",
		mime: "image/svg+xml",
		dataUrl: `data:image/svg+xml;base64,${n}`,
		template: true,
	}) as const;

describe("pickImageIcon", () => {
	it("picks the theme's variant", () => {
		const pair: PluginIconPair = { light: img("L"), dark: img("D") };
		expect(pickImageIcon(pair, false)?.dataUrl).toContain("L");
		expect(pickImageIcon(pair, true)?.dataUrl).toContain("D");
	});
	it("symbols and missing icons use the generic icon", () => {
		const sym: PluginIconPair = {
			light: { kind: "symbol", name: "graduationcap" },
			dark: { kind: "symbol", name: "graduationcap" },
		};
		expect(pickImageIcon(sym, false)).toBeNull();
		expect(pickImageIcon(null, true)).toBeNull();
		expect(pickImageIcon(undefined, false)).toBeNull();
	});
});
