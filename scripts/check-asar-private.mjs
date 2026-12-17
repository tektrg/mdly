#!/usr/bin/env node
// Private-source leak guard for a packaged app.asar, no dependencies.
// Usage: node check-asar-private.mjs <path/to/app.asar>
// The public release must ship only built JS + package.json for the private
// @tektrg/* packages (2026-12-17: desktop-v0.1.15 shipped table-core src/,
// fixtures/, scripts/ and diagram-kit src/). Fails (exit 1) on any file under
// node_modules/@tektrg/<pkg>/ that is not package.json, LICENSE* or dist/**,
// and on any .ts (including .d.ts), .map, README or test/fixture/script/src
// path there. Prints the count and list of @tektrg files that do ship.
import fs from "node:fs";

const asarPath = process.argv[2];
if (!asarPath) {
	console.error("usage: check-asar-private.mjs <app.asar>");
	process.exit(2);
}
const fail = (msg) => {
	console.error(`[asar-private] FAILED ${asarPath}: ${msg}`);
	process.exit(1);
};
let fd;
try {
	fd = fs.openSync(asarPath, "r");
} catch (e) {
	fail(`cannot open (${e.message})`);
}
const read = (pos, len) => {
	const b = Buffer.alloc(len);
	if (fs.readSync(fd, b, 0, len, pos) !== len) fail(`short read at ${pos}+${len}`);
	return b;
};
const headerSize = read(0, 8).readUInt32LE(4);
const hdr = read(8, headerSize);
let header;
try {
	header = JSON.parse(hdr.subarray(8, 8 + hdr.readUInt32LE(4)).toString("utf8"));
} catch (e) {
	fail(`header JSON unreadable (${e.message})`);
}

const paths = [];
const walk = (node, prefix) => {
	for (const [name, child] of Object.entries(node.files ?? {})) {
		const p = prefix ? `${prefix}/${name}` : name;
		if (child.files) walk(child, p);
		else paths.push(p);
	}
};
walk(header, "");

const PRIVATE = /(^|\/)node_modules\/@tektrg\/([^/]+)\/(.+)$/;
const BANNED_DIR = /(^|\/)(src|fixtures|scripts|test|tests|__tests__)\//;
const BANNED_FILE = /\.(ts|tsx|mts|cts|map)$|(^|\/)readme[^/]*$/i;
const ALLOWED = /^(package\.json|LICENSE[^/]*|dist\/.+)$/;
const shipped = [];
const bad = [];
for (const p of paths) {
	const m = PRIVATE.exec(p);
	if (!m) continue;
	shipped.push(p);
	const rel = m[3];
	if (BANNED_DIR.test(rel) || BANNED_FILE.test(rel) || !ALLOWED.test(rel)) bad.push(p);
}
if (bad.length) {
	fail(`${bad.length} private-source file(s) packed:\n  ${bad.slice(0, 40).join("\n  ")}${bad.length > 40 ? "\n  ..." : ""}`);
}
console.log(`[asar-private] OK ${asarPath}: ${shipped.length} @tektrg file(s), all dist JS / package.json`);
for (const p of shipped) console.log(`  ${p}`);
