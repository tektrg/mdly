import {
	discoverWorkspaceFiles,
	WorkspaceWalkCache,
} from "@mdly/workspace-kit/file-discovery";
import type { DirectoryListing } from "../src/desktopApi/types";
import {
	hasDocumentExtension,
	isHiddenSidebarFolderName,
} from "../src/lib/filePath";

export type DocumentDiscoveryOptions = {
	includeIgnoredWorkspaceFiles?: boolean;
	/** Files-scope rules with "In app" unchecked. */
	excludedEntries?: readonly string[];
};

/**
 * One walk cache per listed root, so the sidebar refresh that follows every
 * file change re-reads only directories that changed. Few roots are ever
 * open; the oldest is dropped past MAX_CACHED_ROOTS.
 */
const walkCaches = new Map<string, WorkspaceWalkCache>();
const MAX_CACHED_ROOTS = 4;

function walkCacheFor(root: string): WorkspaceWalkCache {
	let cache = walkCaches.get(root);
	if (cache) walkCaches.delete(root);
	else cache = new WorkspaceWalkCache();
	walkCaches.set(root, cache);
	for (const key of walkCaches.keys()) {
		if (walkCaches.size <= MAX_CACHED_ROOTS) break;
		walkCaches.delete(key);
	}
	return cache;
}

export async function collectDocumentFiles(
	dir: string,
	out: DirectoryListing,
	options: DocumentDiscoveryOptions = {},
): Promise<void> {
	const discovery = await discoverWorkspaceFiles({
		workspaceRoot: dir,
		isSupportedFile: hasDocumentExtension,
		isVisibleFolderName: (folderName) => !isHiddenSidebarFolderName(folderName),
		includeIgnoredWorkspaceFiles: options.includeIgnoredWorkspaceFiles,
		alwaysIgnoredDirectoryNames: options.excludedEntries,
		cache: walkCacheFor(dir),
	});
	out.files.push(...discovery.files);
	out.folders.push(...discovery.folders);
}
