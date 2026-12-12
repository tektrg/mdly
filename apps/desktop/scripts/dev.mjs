import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const devAppDir = path.join(appDir, ".dev-electron");
const worktreeId = createHash("sha1")
	.update(path.resolve(appDir, "../.."))
	.digest("hex")
	.slice(0, 8);
const devAppName = `mdly Dev ${worktreeId}`;
const devBundleId = `com.tektrg.mdly.desktop.dev.${worktreeId}`;
const devAppPath = path.join(devAppDir, `${devAppName}.app`);
const devExecPath = path.join(devAppPath, "Contents", "MacOS", devAppName);
const markerPath = path.join(devAppDir, "metadata.json");
const fixturePath = path.join(appDir, "fixtures", "playground");
const playgroundPath = path.join(devAppDir, "playground");
// 3: AppleScript dictionary (mdly.sdef) in the dev bundle.
const wrapperVersion = 3;
const currentPlaygroundHtmlMarkers = ["bg-card", "text-foreground"];
const stalePlaygroundHtmlMarkers = ["./vendor/", "px-6"];
const uiDistReadyFiles = [
	path.resolve(appDir, "../../packages/ui/dist/index.js"),
	// @hubble.md/ui no longer bundles its own CSS (AppShellFrame has none of
	// its own; Button/Modal styling now ships from workspace-kit below) — its
	// dist has no index.css to wait for.
	path.resolve(appDir, "../../packages/ui/dist/theme.css"),
	path.resolve(appDir, "../../packages/ui/dist/fonts.css"),
	path.resolve(appDir, "../../packages/ui/dist/tailwind.css"),
	// Navigation + editor surface now ship from workspace-kit's own build.
	path.resolve(appDir, "../../packages/workspace-kit/dist/index.js"),
	path.resolve(appDir, "../../packages/workspace-kit/dist/index.css"),
];
const uiDistWaitIntervalMs = 100;
const uiDistWaitTimeoutMs = 15_000;

async function pathExists(input) {
	try {
		await fs.access(input);
		return true;
	} catch {
		return false;
	}
}

function run(command, args, options = {}) {
	const result = spawnSync(command, args, {
		stdio: options.stdio ?? "pipe",
		encoding: "utf8",
		...options,
	});
	if (result.status === 0) return result;

	const details = [result.stderr, result.stdout].filter(Boolean).join("\n");
	throw new Error(
		`Command failed: ${command} ${args.join(" ")}${details ? `\n${details}` : ""}`,
	);
}

function setPlistValue(plistPath, key, value) {
	const command = `/usr/libexec/PlistBuddy`;
	const setResult = spawnSync(
		command,
		["-c", `Set :${key} ${value}`, plistPath],
		{
			encoding: "utf8",
		},
	);
	if (setResult.status === 0) return;

	run(command, ["-c", `Add :${key} string ${value}`, plistPath]);
}

function electronAppPath(executablePath) {
	const marker = `${path.sep}Electron.app${path.sep}`;
	const markerIndex = executablePath.indexOf(marker);
	if (markerIndex === -1) {
		throw new Error(
			`Electron executable is not inside Electron.app: ${executablePath}`,
		);
	}
	return executablePath.slice(0, markerIndex + "Electron.app".length + 1);
}

function getElectronVersion() {
	const electronPackagePath = require.resolve("electron/package.json");
	return require(electronPackagePath).version;
}

async function readMarker() {
	try {
		return JSON.parse(await fs.readFile(markerPath, "utf8"));
	} catch {
		return null;
	}
}

async function shouldRefreshDevApp(sourceAppPath, electronVersion) {
	const marker = await readMarker();
	if (!marker) return true;
	if (marker.wrapperVersion !== wrapperVersion) return true;
	if (marker.electronVersion !== electronVersion) return true;
	if (marker.sourceAppPath !== sourceAppPath) return true;
	return !(await pathExists(devExecPath));
}

async function writeMarker(sourceAppPath, electronVersion) {
	await fs.writeFile(
		markerPath,
		JSON.stringify(
			{
				wrapperVersion,
				electronVersion,
				sourceAppPath,
				bundleId: devBundleId,
				executablePath: devExecPath,
			},
			null,
			2,
		),
	);
}

async function patchMainBundle() {
	const plistPath = path.join(devAppPath, "Contents", "Info.plist");
	const resourcesDir = path.join(devAppPath, "Contents", "Resources");
	const macosDir = path.join(devAppPath, "Contents", "MacOS");
	const sourceExecutable = path.join(macosDir, "Electron");
	const iconPath = path.join(resourcesDir, "mdly-dev.icns");

	if (await pathExists(sourceExecutable)) {
		await fs.rename(sourceExecutable, devExecPath);
	}
	await fs.copyFile(path.join(appDir, "assets", "icon.icns"), iconPath);

	setPlistValue(plistPath, "CFBundleIdentifier", devBundleId);
	setPlistValue(plistPath, "CFBundleName", devAppName);
	setPlistValue(plistPath, "CFBundleDisplayName", devAppName);
	setPlistValue(plistPath, "CFBundleExecutable", devAppName);
	setPlistValue(plistPath, "CFBundleIconFile", "mdly-dev.icns");
	// AppleScript (tabs): the dictionary must be in the launched bundle.
	await fs.copyFile(
		path.join(appDir, "native", "applescript-bridge", "mdly.sdef"),
		path.join(resourcesDir, "mdly.sdef"),
	);
	setPlistValue(plistPath, "OSAScriptingDefinition", "mdly.sdef");
	spawnSync("/usr/libexec/PlistBuddy", [
		"-c",
		"Delete :NSAppleScriptEnabled",
		plistPath,
	]);
	run("/usr/libexec/PlistBuddy", [
		"-c",
		"Add :NSAppleScriptEnabled bool true",
		plistPath,
	]);

	// Embed a shim app so Electron loads our dev main.js when launched via
	// 'open -n -a App.app'. Without this, macOS injects -psn_XXXXXX before
	// any --args, so Electron falls back to default_app.asar.
	const devAppResourcesAppDir = path.join(resourcesDir, "app");
	await fs.mkdir(devAppResourcesAppDir, { recursive: true });
	const devMainPath = path.join(appDir, "out", "main", "main.js");
	await fs.writeFile(
		path.join(devAppResourcesAppDir, "package.json"),
		JSON.stringify({ name: "mdly-dev", version: "0.0.1", main: "shim.js" }),
	);
	await fs.writeFile(
		path.join(devAppResourcesAppDir, "shim.js"),
		`// Dev shim — loads the electron-vite build output.\nrequire(${JSON.stringify(devMainPath)});\n`,
	);
}

async function patchHelperBundle(helperAppPath, suffix) {
	const plistPath = path.join(helperAppPath, "Contents", "Info.plist");
	setPlistValue(
		plistPath,
		"CFBundleIdentifier",
		`${devBundleId}.helper${suffix}`,
	);
}

async function patchHelperBundles() {
	const frameworksDir = path.join(devAppPath, "Contents", "Frameworks");
	const helperSuffixes = new Map([
		["Electron Helper.app", ""],
		["Electron Helper (GPU).app", ".GPU"],
		["Electron Helper (Plugin).app", ".Plugin"],
		["Electron Helper (Renderer).app", ".Renderer"],
	]);

	for (const [helperName, suffix] of helperSuffixes) {
		const helperAppPath = path.join(frameworksDir, helperName);
		if (await pathExists(helperAppPath)) {
			await patchHelperBundle(helperAppPath, suffix);
		}
	}
}

function signAndRegisterDevApp() {
	run("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", devAppPath], {
		stdio: "inherit",
	});
	run(
		"/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
		["-f", devAppPath],
	);
}

async function createDevApp(sourceAppPath, electronVersion) {
	await fs.rm(devAppPath, { force: true, recursive: true });
	await fs.mkdir(devAppDir, { recursive: true });
	run("/usr/bin/ditto", [sourceAppPath, devAppPath]);
	await patchMainBundle();
	await patchHelperBundles();
	signAndRegisterDevApp();
	await writeMarker(sourceAppPath, electronVersion);
}

async function ensurePlayground() {
	if (await pathExists(playgroundPath)) return;
	await fs.mkdir(devAppDir, { recursive: true });
	run("/usr/bin/ditto", [fixturePath, playgroundPath]);
}

async function ensurePlaygroundHtml() {
	const htmlPath = path.join(playgroundPath, "file-index.html");
	const fixtureHtmlPath = path.join(fixturePath, "file-index.html");
	try {
		const html = await fs.readFile(htmlPath, "utf8");
		const isCurrent = currentPlaygroundHtmlMarkers.every((marker) =>
			html.includes(marker),
		);
		const isStale = stalePlaygroundHtmlMarkers.some((marker) =>
			html.includes(marker),
		);
		if (isCurrent && !isStale) return;
	} catch {
		// Missing file gets restored from the fixture below.
	}
	await fs.copyFile(fixtureHtmlPath, htmlPath);
}

async function ensureDevApp() {
	const electronExecutablePath = require("electron");
	const sourceAppPath = electronAppPath(electronExecutablePath);
	const electronVersion = getElectronVersion();
	await fs.mkdir(devAppDir, { recursive: true });

	if (await shouldRefreshDevApp(sourceAppPath, electronVersion)) {
		console.log(`Preparing ${devAppName}.app (${devBundleId})`);
		await killExistingDevAppProcesses();
		await createDevApp(sourceAppPath, electronVersion);
	}

	return devExecPath;
}

async function killExistingDevAppProcesses() {
	if (!(await pathExists(devAppPath))) return;

	const result = run("/bin/ps", ["-axo", "pid=,args="]);
	const pids = result.stdout
		.split("\n")
		.map((line) => {
			const match = line.trim().match(/^(\d+)\s+(.*)$/);
			if (!match) return null;
			const [, pid, args] = match;
			return args.includes(devAppPath) ? Number(pid) : null;
		})
		.filter((pid) => pid && pid !== process.pid);

	if (pids.length === 0) return;
	for (const pid of pids) {
		try {
			process.kill(pid, "SIGTERM");
		} catch {
			// Process already exited.
		}
	}
	await new Promise((resolve) => setTimeout(resolve, 1000));
	for (const pid of pids) {
		try {
			process.kill(pid, 0);
			process.kill(pid, "SIGKILL");
		} catch {
			// Process already exited.
		}
	}
}

function startElectronVite(env) {
	const electronVitePackagePath = require.resolve("electron-vite/package.json");
	const { bin } = require(electronVitePackagePath);
	const electronViteBin = typeof bin === "string" ? bin : bin["electron-vite"];
	const electronViteCli = path.join(
		path.dirname(electronVitePackagePath),
		electronViteBin,
	);
	const child = spawn(
		process.execPath,
		// --watch enables main-process rebuild + electron restart on file changes.
		[electronViteCli, "dev", "--watch", ...process.argv.slice(2)],
		{
			cwd: appDir,
			env,
			stdio: "inherit",
		},
	);

	const forwardSignal = (signal) => {
		if (!child.killed) child.kill(signal);
	};
	process.on("SIGINT", () => forwardSignal("SIGINT"));
	process.on("SIGTERM", () => forwardSignal("SIGTERM"));

	child.on("exit", (code, signal) => {
		if (signal) {
			process.kill(process.pid, signal);
			return;
		}
		process.exit(code ?? 0);
	});
}

async function waitForUiDist() {
	const startedAt = Date.now();
	while (Date.now() - startedAt < uiDistWaitTimeoutMs) {
		const readyFiles = await Promise.all(uiDistReadyFiles.map(pathExists));
		if (readyFiles.every(Boolean)) return;
		await new Promise((resolve) => setTimeout(resolve, uiDistWaitIntervalMs));
	}

	console.warn(
		"Timed out waiting for @hubble.md/ui / @mdly/workspace-kit dist files; starting desktop dev anyway.",
	);
}

const env = { ...process.env };

if (process.platform === "darwin") {
	await ensureDevApp();
	// On macOS 26+ (Darwin 25+), directly spawning the Electron binary via
	// spawn() does not initialize the browser process (process.type stays
	// undefined, require("electron") returns the npm path string). Launching via
	// 'open -n -a Bundle.app' triggers the full Electron browser init.
	//
	// We set ELECTRON_EXEC_PATH to a wrapper shell script that calls
	// 'open -n -W -a App.app --args <entry>' and propagates env vars via
	// launchctl setenv so they're visible to the launched app.
	env.ELECTRON_EXEC_PATH = path.join(
		appDir,
		"scripts",
		"electron-launcher-mac.sh",
	);
	env.HUBBLE_DEV_APP_BUNDLE = devAppPath;
	// The launcher script rewrites the shim before each launch with current
	// env vars embedded, so the app receives them without launchctl setenv.
	env.HUBBLE_DEV_MAIN_PATH = path.join(appDir, "out", "main", "main.js");
	env.HUBBLE_DESKTOP_FORCE_DEV = "1";
	env.HUBBLE_DESKTOP_DEV_APP_NAME = devAppName;
	await ensurePlayground();
	await ensurePlaygroundHtml();
	// Default to the playground, but let an explicit env value win (set it empty
	// to launch with no workspace and test the first-run welcome screen).
	env.HUBBLE_DESKTOP_DEV_WORKSPACE =
		process.env.HUBBLE_DESKTOP_DEV_WORKSPACE ?? playgroundPath;
	await killExistingDevAppProcesses();
	console.log(`Computer Use app: ${devBundleId}`);
	console.log(`Playground: ${playgroundPath}`);
}

await waitForUiDist();
startElectronVite(env);
