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
