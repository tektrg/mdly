import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Past mistake (2026-12-19): the shared Text set no colour, so unstyled text
// fell back to RN's black and vanished in dark mode. Vitest can't render RN,
// so this guards the source: the wrapper defaults to the theme colour, and
// no screen reaches around it to RN's own Text.
const SRC = join(__dirname, "..", "src");

function files(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory()
			? files(path)
			: path.endsWith(".tsx")
				? [path]
				: [];
	});
}

describe("text colour", () => {
	it("Text and TextInput default to the theme text colour", () => {
		const src = readFileSync(join(SRC, "ui", "Text.tsx"), "utf8");
		const defaults = src.match(/\{ color: theme\.color\.text \}/g) ?? [];
		expect(defaults.length).toBe(2);
	});

	it("no file imports RN's Text or TextInput except the wrapper", () => {
		const offenders = files(SRC)
			.filter((f) => !f.endsWith(join("ui", "Text.tsx")))
			.filter((f) => {
				const src = readFileSync(f, "utf8");
				const rn = [
					...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*"react-native"/g),
				];
				return rn.some((m) => /\b(Text|TextInput)\b/.test(m[1] ?? ""));
			});
		expect(offenders).toEqual([]);
	});
});
