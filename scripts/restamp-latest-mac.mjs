// restamp-latest-mac.mjs <latest-mac.yml> <file>
// Rewrites sha512 + size of the `files:` entry whose url is basename(<file>) (used after stapling
// the DMG, which changes its bytes). Fails if the entry is missing.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const [ymlPath, filePath] = process.argv.slice(2);
const name = path.basename(filePath);
const buf = fs.readFileSync(filePath);
const sha512 = crypto.createHash("sha512").update(buf).digest("base64");
const lines = fs.readFileSync(ymlPath, "utf8").split("\n");
const i = lines.findIndex((l) => l.trim() === `- url: ${name}`);
if (i < 0) throw new Error(`no entry for ${name} in ${ymlPath}`);
let done = 0;
for (let j = i + 1; j < lines.length && !lines[j].trim().startsWith("- ") && /^\s/.test(lines[j]); j++) {
	if (lines[j].trim().startsWith("sha512:")) { lines[j] = lines[j].replace(/sha512:.*/, `sha512: ${sha512}`); done++; }
	if (lines[j].trim().startsWith("size:")) { lines[j] = lines[j].replace(/size:.*/, `size: ${buf.length}`); done++; }
}
if (done !== 2) throw new Error(`entry for ${name} lacks sha512/size`);
fs.writeFileSync(ymlPath, lines.join("\n"));
console.log(`[restamp] ${name}: size ${buf.length}`);
