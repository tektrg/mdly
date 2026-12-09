#!/usr/bin/env node
// Stages the shared first-party plugins (IndieLibKit/plugins/*) into
// .plugin-bundle/, which electron-builder ships as extraResources ->
// Contents/Resources/plugins. The app copies them into the shared theindie
// plugin folder at launch (see electron/pluginHostWiring.ts). One home for each
// plugin (IndieLibKit), never a copy committed here.
//   INDIELIBKIT_DIR overrides the source checkout.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const source = path.resolve(
	process.env.INDIELIBKIT_DIR ??
		path.join(desktopDir, "../../../../IndieLibKit"),
	"plugins",
);
const outDir = path.join(desktopDir, ".plugin-bundle");

if (!fs.existsSync(source)) {
	console.error(`[plugins] ${source} not found. Set INDIELIBKIT_DIR.`);
	process.exit(1);
}
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
let count = 0;
for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
	if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
	if (!fs.existsSync(path.join(source, entry.name, "plugin.json"))) continue;
	fs.cpSync(path.join(source, entry.name), path.join(outDir, entry.name), {
		recursive: true,
		dereference: true,
		filter: (src) => path.basename(src) !== "test",
	});
	count += 1;
}
// The authoring guide (served by MCP `plugin_guide`), staged beside the plugins;
// the installer only copies folders with a plugin.json, so it stays put.
const guide = path.join(source, "..", "spec", "plugins", "AUTHORING.md");
if (fs.existsSync(guide))
	fs.copyFileSync(guide, path.join(outDir, "AUTHORING.md"));
else console.warn(`[plugins] ${guide} not found: plugin_guide will be empty`);
console.log(`[plugins] staged ${count} plugin(s) -> ${outDir}`);
