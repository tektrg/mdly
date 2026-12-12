#!/usr/bin/env node
// Builds the AppleScript bridge (native/applescript-bridge/bridge.mm) into
// native/build/applescript_bridge.node with clang++ (Command Line Tools is
// enough). It is a plain N-API module, so building against the local Node
// headers yields a binary Electron loads too (N-API is ABI-stable); no
// node-gyp or Electron headers needed. electron-builder copies it and
// mdly.sdef into Contents/Resources (`build.extraResources`).
// Skipped (with a note) off macOS; the app runs without AppleScript then.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);
const source = path.join(
	desktopDir,
	"native",
	"applescript-bridge",
	"bridge.mm",
);
const outDir = path.join(desktopDir, "native", "build");
const output = path.join(outDir, "applescript_bridge.node");

if (process.platform !== "darwin") {
	console.log("[applescript-bridge] not macOS: skipping the native build");
	process.exit(0);
}
const upToDate =
	fs.existsSync(output) &&
	fs.statSync(output).mtimeMs >= fs.statSync(source).mtimeMs;
if (upToDate) {
	console.log("[applescript-bridge] up to date");
	process.exit(0);
}

const nodeInclude = [
	path.resolve(path.dirname(process.execPath), "..", "include", "node"),
	process.env.NODE_INCLUDE_DIR,
].find((dir) => dir && fs.existsSync(path.join(dir, "node_api.h")));
if (!nodeInclude) {
	console.error(
		"[applescript-bridge] node_api.h not found next to this Node; set NODE_INCLUDE_DIR",
	);
	process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
execFileSync(
	"xcrun",
	[
		"clang++",
		"-std=c++17",
		"-fobjc-arc",
		"-O2",
		"-target",
		"arm64-apple-macos12.0",
		"-bundle",
		"-undefined",
		"dynamic_lookup",
		"-DNODE_GYP_MODULE_NAME=applescript_bridge",
		"-DNAPI_VERSION=8",
		`-I${nodeInclude}`,
		"-framework",
		"Cocoa",
		"-framework",
		"ApplicationServices",
		source,
		"-o",
		output,
	],
	{ stdio: "inherit" },
);
console.log(`[applescript-bridge] built ${path.relative(desktopDir, output)}`);
