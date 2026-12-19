import path from "node:path";
import { discoverWorkspaceFiles } from "../file-discovery.js";
import {
	type AssetsWalkerOptions,
	assetsFromDiscovery,
	isAssetFile,
	isAssetsWalkVisibleFolderName,
} from "./assetsWalker.js";
import { isNoteFile, notesFromDiscovery } from "./notesWalker.js";
import { isHiddenSidebarFolderName } from "./shared.js";
import type { WalkerResult } from "./types.js";

/**
 * `notesWalker` + `assetsWalker` in ONE pass over the tree (sync lists both
 * every cycle). The assets walk already visits every entry the notes walk
 * does — same ignore rules, exclusions and nested-repo pruning — and only
 * additionally descends into `*.assets` folders. So the notes result is the
 * union walk's note files minus anything under a folder the notes walker
 * hides (`*.assets`; `.hubble`/`.mdly` are pruned by both).
 *
 * Limits count entries exactly like `assetsWalker` (the larger walk).
 */
export async function notesAndAssetsWalker(
	workspaceRoot: string,
	options?: AssetsWalkerOptions,
): Promise<{ notes: WalkerResult; assets: WalkerResult }> {
	const root = path.resolve(workspaceRoot);
	const discovery = await discoverWorkspaceFiles({
		workspaceRoot: root,
		isSupportedFile: (p) => isNoteFile(p) || isAssetFile(p),
		isVisibleFolderName: isAssetsWalkVisibleFolderName,
		alwaysIgnoredDirectoryNames: options?.excludedFolders,
		maxEntries: options?.maxEntries,
		maxDirectories: options?.maxDirectories,
		pruneNestedRepos: true,
		docsOnlyRepos: options?.docsOnlyRepos,
		gitignoredInclude: options?.gitignoredInclude,
		denySecrets: options?.denySecrets,
		onVisit: options?.onVisit,
		cache: options?.cache,
	});
	const underHiddenFolder = (absolute: string) =>
		path
			.relative(root, path.dirname(absolute))
			.split(path.sep)
			.some(isHiddenSidebarFolderName);
	const notes = notesFromDiscovery(
		{
			files: discovery.files.filter(
				(entry) => isNoteFile(entry.path) && !underHiddenFolder(entry.path),
			),
			errors: discovery.errors.filter(
				(error) =>
					!underHiddenFolder(error.path) &&
					!isHiddenSidebarFolderName(path.basename(error.path)),
			),
			stats: discovery.stats,
		},
		root,
	);
	const assets = await assetsFromDiscovery(discovery, root);
	return { notes, assets };
}
