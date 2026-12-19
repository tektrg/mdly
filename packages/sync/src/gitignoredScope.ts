import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
	ALWAYS_IGNORED_WORKSPACE_DIRECTORY_NAMES,
	discoverWorkspaceFiles,
	GITIGNORED_ROOT_FILES,
	isExcludedByEntries,
	isSecretPath,
	loadWorkspaceRootIgnoreRules,
	normalizeGitignoredInclude,
	SYNCED_NOTE_EXTENSION_RE,
	WorkspaceDirectoryLimitError,
	WorkspaceTraversalLimitError,
} from "@mdly/workspace-scan";
import { hasGitMarker } from "./scope.js";

export {
	bypassesWorkspaceGitignore,
	decideGitignoredScope,
	GITIGNORED_ROOT_FILES,
	type GitignoredScopeVerdict,
	isSecretPath,
	normalizeGitignoredInclude,
	SECRET_DENY_PATTERNS,
} from "@mdly/workspace-scan";

/** Budget for counting one gitignored folder's notes — a bigger tree reports "at least". */
export const GITIGNORED_COUNT_MAX_ENTRIES = 200_000;

export type GitignoredTopRow = {
	/** Top-level folder name, or `GITIGNORED_ROOT_FILES` for loose root files. */
	path: string;
	/** Markdown notes that would sync if ticked (secrets/hidden folders excluded). */
	markdownCount: number;
	/** True when the count walk hit its budget — `markdownCount` is a lower bound. */
	countIsLowerBound: boolean;
	/** Never syncable whatever is ticked: a secret, or an always-pruned folder. */
	alwaysExcluded: boolean;
	ticked: boolean;
};

const HIDDEN_FOLDERS = new Set([".hubble", ".mdly"]);

/**
 * The top-level entries the workspace's own ignore rules hide, each with its
 * Markdown count — the rows of Settings → "Files hidden by .gitignore".
 * Nested repos are left out (they have their own "Sync docs" rows). Async
 * fs only, one bounded walk per row, so the main process never blocks.
 */
export async function listGitignoredTops(
	workspaceRoot: string,
	options: {
		gitignoredInclude?: readonly string[];
		excludedEntries?: readonly string[];
		maxEntries?: number;
	} = {},
): Promise<GitignoredTopRow[]> {
	const include = normalizeGitignoredInclude(options.gitignoredInclude ?? []);
	const rootRules = await loadWorkspaceRootIgnoreRules(workspaceRoot);
	const entries = await readdir(workspaceRoot, { withFileTypes: true });
	const rows: GitignoredTopRow[] = [];
	let looseNotes = 0;
	let hasLooseIgnored = false;
	for (const entry of entries) {
		const abs = join(workspaceRoot, entry.name);
		if (entry.isFile()) {
			if (!SYNCED_NOTE_EXTENSION_RE.test(entry.name)) continue;
			if (!rootRules.ignoresTop(entry.name, false)) continue;
			hasLooseIgnored = true;
			if (!isSecretPath(entry.name)) looseNotes += 1;
			continue;
		}
		if (!entry.isDirectory()) continue;
		if (HIDDEN_FOLDERS.has(entry.name) || entry.name === ".git") continue;
		if (!rootRules.ignoresTop(entry.name, true)) continue;
		if (hasGitMarker(abs)) continue;
		const alwaysExcluded =
			isSecretPath(entry.name) ||
			ALWAYS_IGNORED_WORKSPACE_DIRECTORY_NAMES.has(entry.name) ||
			isExcludedByEntries(entry.name, options.excludedEntries ?? []);
		const counted = alwaysExcluded
			? { count: 0, bailed: false }
			: await countNotesUnder(abs, options);
		rows.push({
			path: entry.name,
			markdownCount: counted.count,
			countIsLowerBound: counted.bailed,
			alwaysExcluded,
			ticked: !alwaysExcluded && include.includes(entry.name),
		});
	}
	rows.sort((a, b) => b.markdownCount - a.markdownCount);
	if (hasLooseIgnored)
		rows.push({
			path: GITIGNORED_ROOT_FILES,
			markdownCount: looseNotes,
			countIsLowerBound: false,
			alwaysExcluded: false,
			ticked: include.includes(GITIGNORED_ROOT_FILES),
		});
	return rows;
}

/** Notes the status line reports as "skipped by .gitignore": unticked, syncable rows. */
export function countSkippedByGitignore(
	rows: readonly GitignoredTopRow[],
): number {
	let total = 0;
	for (const row of rows)
		if (!row.ticked && !row.alwaysExcluded) total += row.markdownCount;
	return total;
}

async function countNotesUnder(
	absDir: string,
	options: { excludedEntries?: readonly string[]; maxEntries?: number },
): Promise<{ count: number; bailed: boolean }> {
	try {
		// Rooted AT the folder: the workspace-root rules do not apply (as when
		// ticked) while the folder's own nested .gitignore files still do.
		const discovery = await discoverWorkspaceFiles({
			workspaceRoot: absDir,
			isSupportedFile: (candidate) => SYNCED_NOTE_EXTENSION_RE.test(candidate),
			isVisibleFolderName: (name) =>
				!HIDDEN_FOLDERS.has(name) && !name.endsWith(".assets"),
			alwaysIgnoredDirectoryNames: options.excludedEntries,
			pruneNestedRepos: true,
			denySecrets: true,
			maxEntries: options.maxEntries ?? GITIGNORED_COUNT_MAX_ENTRIES,
		});
		return { count: discovery.files.length, bailed: false };
	} catch (error) {
		if (
			error instanceof WorkspaceTraversalLimitError ||
			error instanceof WorkspaceDirectoryLimitError
		)
			return { count: 0, bailed: true };
		throw error;
	}
}
