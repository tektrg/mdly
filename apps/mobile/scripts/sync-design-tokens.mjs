// Copies the JS tokens from IndieLibKit (@tektrg/design-tokens) into
// vendor/design-tokens so the app builds without IndieLibKit beside it
// (EAS cloud builds only upload this repo). Run after IndieLibKit tokens change:
//   node apps/mobile/scripts/sync-design-tokens.mjs [path/to/IndieLibKit/ts/design-tokens]
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = resolve(
	process.argv[2] ??
		resolve(appDir, "../../../../IndieLibKit/ts/design-tokens"),
);
const dest = resolve(appDir, "vendor/design-tokens");
mkdirSync(dest, { recursive: true });
for (const f of ["index.js", "index.d.ts"])
	copyFileSync(resolve(src, "dist", f), resolve(dest, f));
const upstream = JSON.parse(readFileSync(resolve(src, "package.json"), "utf8"));
const pkg = {
	name: upstream.name,
	version: upstream.version,
	private: true,
	type: "module",
	description:
		"Vendored JS subset of IndieLibKit @tektrg/design-tokens (no fonts/CSS). Regenerate with apps/mobile/scripts/sync-design-tokens.mjs; do not edit.",
	main: "index.js",
	types: "index.d.ts",
	exports: {
		".": { types: "./index.d.ts", default: "./index.js" },
		"./package.json": "./package.json",
	},
};
writeFileSync(
	resolve(dest, "package.json"),
	`${JSON.stringify(pkg, null, "\t")}\n`,
);
console.log(`synced ${src} -> ${dest}`);
