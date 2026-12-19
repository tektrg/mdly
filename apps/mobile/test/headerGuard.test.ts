import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Past mistakes (2026-12-19): the root stack drew a second header ("Workspaces"
// + the raw route name `w/[ws]`) above the workspace stack's own header.
// Vitest can't render RN, so these guard the source.
const SRC = join(__dirname, "..", "src");

describe("one header per screen", () => {
	it("the root stack hides its header for the nested workspace stack", () => {
		const src = readFileSync(join(SRC, "app", "_layout.tsx"), "utf8");
		expect(src).toMatch(
			/<Stack\.Screen\s+name="w\/\[ws\]"\s+options=\{\{\s*headerShown:\s*false\s*\}\}/,
		);
	});
});

function files(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory()
			? files(path)
			: /\.tsx?$/.test(path)
				? [path]
				: [];
	});
}
const read = (...p: string[]) => readFileSync(join(SRC, ...p), "utf8");

// Like Agent Bar's edge-fade test: the fade IS the bar. A screen that paints
// its own header background or a line under it brings the solid bar back.
describe("edge fade: the fade is the bar", () => {
	const all = files(SRC);

	it("no screen sets its own header background, blur or visible shadow", () => {
		const bad = all.filter((f) =>
			/\b(headerStyle|headerBackground|headerBlurEffect|headerLargeStyle)\b|headerShadowVisible:\s*true|headerTransparent:\s*false/.test(
				readFileSync(f, "utf8"),
			),
		);
		expect(bad).toEqual([]);
	});

	it("the shared header options are transparent with no shadow", () => {
		const src = read("ui", "header.tsx");
		expect(src).toMatch(/headerTransparent:\s*true/);
		expect(src).toMatch(/headerShadowVisible:\s*false/);
	});

	it("the fade is anchored at the screen top, ignores taps, has no line", () => {
		const src = read("ui", "EdgeFade.tsx");
		expect(src).toMatch(/pointerEvents="none"/);
		expect(src).toMatch(/top:\s*0/);
		expect(src).not.toMatch(/border(Top|Bottom)?Width|hairline|shadow/i);
	});

	it("Screen draws the fade above its content", () => {
		const src = read("ui", "components.tsx");
		expect(src).toMatch(/\{children\}\s*<EdgeFade \/>/);
	});

	it("no raw rgb colour literal outside the fade helper", () => {
		const bad = all
			.filter((f) => !f.endsWith(join("model", "edgeFade.ts")))
			.filter((f) => /rgba?\(/.test(readFileSync(f, "utf8")));
		expect(bad).toEqual([]);
	});

	it("every screen with a header uses Screen (so it gets the fade)", () => {
		const bad = files(join(SRC, "app"))
			.filter((f) => f.endsWith(".tsx"))
			.filter((f) => /Stack\.Screen options=/.test(readFileSync(f, "utf8")))
			.filter((f) => !/<Screen>/.test(readFileSync(f, "utf8")));
		expect(bad).toEqual([]);
	});
});
