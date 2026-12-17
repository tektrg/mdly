#!/usr/bin/env node
// Test helper: writes a minimal valid asar with the given paths (each holds "x").
// Usage: node make-fake-asar.mjs <out.asar> <path>...
import fs from "node:fs";
const [out, ...paths] = process.argv.slice(2);
const root = { files: {} };
let offset = 0;
for (const p of paths) {
	const parts = p.split("/");
	let node = root;
	for (const d of parts.slice(0, -1)) node = node.files[d] ??= { files: {} };
	node.files[parts.at(-1)] = { size: 1, offset: String(offset++) };
}
const json = Buffer.from(JSON.stringify(root));
const pad = (4 - (json.length % 4)) % 4;
const pickle = Buffer.alloc(8 + json.length + pad);
pickle.writeUInt32LE(4 + json.length + pad, 0);
pickle.writeUInt32LE(json.length, 4);
json.copy(pickle, 8);
const head = Buffer.alloc(8);
head.writeUInt32LE(4, 0);
head.writeUInt32LE(pickle.length, 4);
fs.writeFileSync(out, Buffer.concat([head, pickle, Buffer.from("x".repeat(paths.length))]));
