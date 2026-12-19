import path from "node:path";
import {
	discoverWorkspaceFiles,
	type WorkspaceDiscoveryResult,
	type WorkspaceWalkCache,
} from "../file-discovery.js";
import { SYNCED_NOTE_EXTENSION_RE as NOTE_EXTENSION_RE } from "../files-scope.js";
import {
	isHiddenSidebarFolderName,
	toWorkspaceRelativePath,
} from "./shared.js";
import type { WalkerResult } from "./types.js";

/**
 * The cloud-sync "notes" walker (R13): `.md` / `.markdown` / `.mdown` files,
 * under the SAME ignore rules as the Mac app's sidebar — nested
 * `.gitignore` / `.ignore` with Git negation semantics — pruning `.hubble`,
 * `.mdly`, and `*.assets` folders exactly like the sidebar does.
 *
 * Unlike the sidebar, other dot-prefixed folders are no longer blanket
 * skipped: a non-ignored `.something/note.md` now syncs (R14).
 */
export interface NotesWalkerOptions {
	/** Exclusion entries (bare names at any depth, or workspace-anchored paths) pruned on top of the built-in `.hubble`/`.mdly`/`*.assets` rules. */
	excludedFolders?: readonly string[];
	/** Forwarded to `discoverWorkspaceFiles` — throws `WorkspaceTraversalLimitError` past this many visited entries instead of walking an unbounded tree. */
	maxEntries?: number;
	/** Forwarded to `discoverWorkspaceFiles` — throws `WorkspaceDirectoryLimitError` past this many visited directories (the watcher's actual constraint). */
	maxDirectories?: number;
	/** Live walk counts for indeterminate progress — no total exists until the walk ends. */
	onVisit?: (visited: {
		visitedEntryCount: number;
		visitedDirectoryCount: number;
	}) => void;
	/** Reuse unchanged listings/ignore rules from earlier walks (`WorkspaceWalkCache`). */
	cache?: WorkspaceWalkCache;
	/** Nested repos walked as "docs only" instead of pruned (see `discoverWorkspaceFiles`). */
	docsOnlyRepos?: readonly string[];
	/** Ticked top-level entries the workspace-root .gitignore no longer hides (`gitignored-scope.ts`). */
	gitignoredInclude?: readonly string[];
	/** Never return secrets (`isSecretPath`). */
	denySecrets?: boolean;
}

export async function notesWalker(
	workspaceRoot: string,
	options?: NotesWalkerOptions,
): Promise<WalkerResult> {
	const root = path.resolve(workspaceRoot);
	const discovery = await discoverWorkspaceFiles({
		workspaceRoot: root,
		isSupportedFile: isNoteFile,
		isVisibleFolderName: (name) => !isHiddenSidebarFolderName(name),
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
	return notesFromDiscovery(discovery, root);
}

export function isNoteFile(candidatePath: string): boolean {
	return NOTE_EXTENSION_RE.test(candidatePath);
}

/** Shapes a discovery (whose files are already note files) into the notes result. */
export function notesFromDiscovery(
	discovery: Pick<WorkspaceDiscoveryResult, "files" | "errors" | "stats">,
	root: string,
): WalkerResult {
	const details: NonNullable<WalkerResult["details"]> = {};
	for (const entry of discovery.files) {
		if (entry.size !== undefined) {
			details[toWorkspaceRelativePath(entry.path, root)] = {
				size: entry.size,
				modifiedAt: entry.modified_at,
				fingerprint: entry.fingerprint,
			};
		}
	}

	return {
		files: discovery.files
			.map((entry) => toWorkspaceRelativePath(entry.path, root))
			.sort(),
		errors: discovery.errors,
		stats: {
			visitedEntryCount: discovery.stats.visitedEntryCount,
			visitedDirectoryCount: discovery.stats.visitedDirectoryCount,
		},
		details,
	};
}
