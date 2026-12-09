/**
 * Launch options for scripted demo recording (marketing pipeline in the parent
 * repo, `marketing/demo/shoot.sh`), plus the `mdly://open` deep link.
 *
 * Pure: takes argv/env/strings, never imports `electron`, so it is unit-tested
 * headless. main.ts applies the result.
 *
 * Flags (CLI wins over env):
 *   --demo / MDLY_DEMO=1           isolated profile: no account, recents, grants
 *   --window-size=1440x900 / MDLY_WINDOW_SIZE   fixed window size, not persisted
 *   --theme=light|dark / MDLY_THEME             forces the app theme
 *   mdly://open?... as an argv entry            deep link (see parseDeepLink)
 */
import path from "node:path";

export type DemoLaunchOptions = {
	demo: boolean;
	windowSize: { width: number; height: number } | null;
	theme: "light" | "dark" | null;
};

export type DeepLink = {
	/** Absolute workspace folder, or null to use the current workspace. */
	workspace: string | null;
	/** Workspace-relative document path (never absolute, never `..`). */
	path: string | null;
	/** Saved view name or id, or a built-in view id. */
	view: string | null;
};

const MIN_SIZE = 400;
const MAX_SIZE = 8000;

function flagValue(argv: readonly string[], name: string): string | undefined {
	const prefix = `--${name}=`;
	const hit = argv.find((arg) => arg.startsWith(prefix));
	return hit?.slice(prefix.length);
}

export function parseWindowSize(
	value: string | undefined,
): DemoLaunchOptions["windowSize"] {
	const match = /^(\d{3,4})x(\d{3,4})$/.exec(value?.trim() ?? "");
	if (!match) return null;
	const width = Number(match[1]);
	const height = Number(match[2]);
	if (
		width < MIN_SIZE ||
		height < MIN_SIZE ||
		width > MAX_SIZE ||
		height > MAX_SIZE
	)
		return null;
	return { width, height };
}

export function parseDemoLaunch(
	argv: readonly string[],
	env: Record<string, string | undefined>,
): DemoLaunchOptions {
	const themeRaw = flagValue(argv, "theme") ?? env.MDLY_THEME;
	return {
		demo: argv.includes("--demo") || env.MDLY_DEMO === "1",
		windowSize: parseWindowSize(
			flagValue(argv, "window-size") ?? env.MDLY_WINDOW_SIZE,
		),
		theme: themeRaw === "light" || themeRaw === "dark" ? themeRaw : null,
	};
}

/**
 * Parses `mdly://open?workspace=<abs>&path=<rel>&view=<name>`. Returns null for
 * anything else. A document path must stay inside the workspace: absolute
 * paths and `..` segments are rejected, not normalised.
 */
export function parseDeepLink(raw: string): DeepLink | null {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	if (url.protocol !== "mdly:" || url.hostname !== "open") return null;
	const workspaceRaw = url.searchParams.get("workspace");
	const pathRaw = url.searchParams.get("path");
	const viewRaw = url.searchParams.get("view")?.trim() || null;
	let workspace: string | null = null;
	if (workspaceRaw) {
		if (!path.isAbsolute(workspaceRaw)) return null;
		workspace = path.resolve(workspaceRaw);
	}
	let docPath: string | null = null;
	if (pathRaw) {
		if (path.isAbsolute(pathRaw) || pathRaw.includes("\0")) return null;
		if (pathRaw.split(/[\\/]/).includes("..")) return null;
		docPath = path.normalize(pathRaw);
	}
	if (!workspace && !docPath && !viewRaw) return null;
	return { workspace, path: docPath, view: viewRaw };
}

export function firstDeepLinkArg(argv: readonly string[]): string | null {
	return argv.find((arg) => arg.startsWith("mdly://")) ?? null;
}
