export {
	ALWAYS_IGNORED_WORKSPACE_DIRECTORY_NAMES,
	discoverWorkspaceFiles,
	isAlwaysIgnoredWorkspacePath,
	isDocsOnlyRepoFile,
	isExcludedByEntries,
	rootExtraIgnoreFiles,
	WorkspaceDirectoryLimitError,
	type WorkspaceDiscoveryError,
	type WorkspaceDiscoveryOptions,
	type WorkspaceDiscoveryResult,
	type WorkspaceDiscoveryStats,
	type WorkspaceFileEntry,
	type WorkspaceFolderEntry,
	type WorkspaceSymlinkInfo,
	WorkspaceTraversalLimitError,
	WorkspaceWalkCache,
} from "./file-discovery.js";
export * from "./files-scope.js";
export {
	createGitignoreEvaluator,
	type GitignoreEvaluator,
	loadWorkspaceRootIgnoreRules,
} from "./gitignore-evaluator.js";
export * from "./gitignored-scope.js";
export { assetsWalker, MAX_ASSET_SIZE } from "./walkers/assetsWalker.js";
export {
	countDocsOnlyRepoNotes,
	type FindNestedReposOptions,
	findNestedRepos,
	type NestedRepo,
} from "./walkers/docsOnlyRepos.js";
export { notesAndAssetsWalker } from "./walkers/notesAndAssetsWalker.js";
export { notesWalker } from "./walkers/notesWalker.js";
export { sidecarWalker } from "./walkers/sidecarWalker.js";
export type { WalkerErrorEntry, WalkerResult } from "./walkers/types.js";
