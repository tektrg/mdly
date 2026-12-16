import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
	ALWAYS_IGNORED_WORKSPACE_DIRECTORY_NAMES,
	compareNames,
	discoverWorkspaceFiles,
	isDocsOnlyRepoFile,
	isExcludedByEntries,
	WorkspaceDirectoryLimitError,
	WorkspaceTraversalLimitError,
} from "../file-discovery.js";
import { SYNCED_NOTE_EXTENSION_RE } from "../files-scope.js";
import { isHiddenSidebarFolderName } from "./shared.js";

export { isDocsOnlyRepoFile };

export type NestedRepo = {
	/** Workspace-relative POSIX path — the value stored in `scope.docsOnlyRepos`. */
	path: string;
	/** `.git` is a file (a git worktree or submodule gitlink), not a directory. */
	isWorktree: boolean;
	/** Notes "Sync docs" would upload; null when over `maxMarkdownCount` (or too big to walk). */
	markdownCount: number | null;
};

export type FindNestedReposOptions = {
	/** Exclusion entries (Files-scope sync exclusions) — repos under them are not offered. */
	excludedEntries?: readonly string[];
	/** How deep below the workspace root to look for repos. */
	maxDepth?: number;
	/** Stop looking after this many directories (bounded on a huge workspace). */
	maxDirectories?: number;
	/** Report `null` past this many notes instead of counting exactly. */
	maxMarkdownCount?: number;
};

/**
 * The repos Settings offers as "Sync docs" rows: every directory with its
 * own `.git` (dir or gitlink file) not under an excluded folder, never
 * descending into a repo (a repo's own nested repos are listed only if
 * reachable without entering it — same boundary sync uses). Each carries the
 * note count docs-only sync would upload, counted by the SAME walk sync runs.
 */
export async function findNestedRepos(
	workspaceRoot: string,
	options: FindNestedReposOptions = {},
): Promise<NestedRepo[]> {
	const root = path.resolve(workspaceRoot);
	const maxDepth = options.maxDepth ?? 4;
	const maxDirectories = options.maxDirectories ?? 5000;
	const excluded = [
		...ALWAYS_IGNORED_WORKSPACE_DIRECTORY_NAMES,
		...(options.excludedEntries ?? []),
	];
	const found: { path: string; isWorktree: boolean }[] = [];
	let visited = 0;
	const queue: { abs: string; rel: string; depth: number }[] = [
		{ abs: root, rel: "", depth: 0 },
	];
	while (queue.length > 0 && visited < maxDirectories) {
		const { abs, rel, depth } = queue.shift() as (typeof queue)[number];
		visited += 1;
		let entries: Dirent[];
		try {
			entries = await fs.readdir(abs, { withFileTypes: true });
		} catch {
			continue;
		}
		if (rel !== "") {
			const gitEntry = entries.find((entry) => entry.name === ".git");
			if (gitEntry) {
				found.push({ path: rel, isWorktree: !gitEntry.isDirectory() });
				continue; // never descend into a repo
			}
		}
		if (depth >= maxDepth) continue;
		for (const entry of entries.sort((a, b) => compareNames(a.name, b.name))) {
			if (!entry.isDirectory()) continue; // symlinks are never offered
			if (isHiddenSidebarFolderName(entry.name)) continue;
			const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
			if (isExcludedByEntries(childRel, excluded)) continue;
			queue.push({
				abs: path.join(abs, entry.name),
				rel: childRel,
				depth: depth + 1,
			});
		}
	}
	found.sort((a, b) => compareNames(a.path, b.path));
	const maxMarkdownCount = options.maxMarkdownCount ?? 1000;
	const result: NestedRepo[] = [];
	for (const repo of found) {
		result.push({
			...repo,
			markdownCount: await countDocsOnlyRepoNotes(root, repo.path, {
				excludedEntries: options.excludedEntries,
				maxCount: maxMarkdownCount,
			}),
		});
	}
	return result;
}

/** Bounded walk budget for counting one repo's notes (gitignored trees like node_modules are never entered). */
const COUNT_MAX_ENTRIES = 100_000;

/**
 * The notes a docs-only repo would sync — the same rules as the sync walk
 * (ignore files, exclusions, nested repos pruned), counting notes only, so a
 * repo's code never inflates it. `null` past `maxCount` or the walk budget.
 */
export async function countDocsOnlyRepoNotes(
	workspaceRoot: string,
	repoRelativePath: string,
	options: { excludedEntries?: readonly string[]; maxCount?: number } = {},
): Promise<number | null> {
	const maxCount = options.maxCount ?? 1000;
	try {
		const discovery = await discoverWorkspaceFiles({
			workspaceRoot: path.join(path.resolve(workspaceRoot), repoRelativePath),
			isSupportedFile: (candidate) => SYNCED_NOTE_EXTENSION_RE.test(candidate),
			isVisibleFolderName: (name) => !isHiddenSidebarFolderName(name),
			alwaysIgnoredDirectoryNames: options.excludedEntries,
			pruneNestedRepos: true,
			maxEntries: COUNT_MAX_ENTRIES,
		});
		return discovery.files.length > maxCount ? null : discovery.files.length;
	} catch (error) {
		if (
			error instanceof WorkspaceTraversalLimitError ||
			error instanceof WorkspaceDirectoryLimitError
		)
			return null;
		throw error;
	}
}
