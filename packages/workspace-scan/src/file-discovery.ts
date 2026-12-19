import { type Dirent, Stats, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import ignore from "ignore";
import {
	bypassesWorkspaceGitignore,
	isSecretPath,
	normalizeGitignoredInclude,
} from "./gitignored-scope.js";

export * from "./files-scope.js";
export {
	createGitignoreEvaluator,
	type GitignoreEvaluator,
} from "./gitignore-evaluator.js";

export type WorkspaceSymlinkInfo = {
	is_symlink?: true;
	symlink_target?: string | null;
	symlink_target_exists?: boolean;
	symlink_target_in_workspace?: boolean;
	symlink_canonical_path?: string | null;
};

export type WorkspaceFileEntry = WorkspaceSymlinkInfo & {
	path: string;
	modified_at: number;
	/** Seconds since the epoch from `birthtimeMs`, falling back to `modified_at` where birthtime is unavailable. */
	created_at?: number;
	/** Raw byte size from the `stat` the walk already performed — lets sync use the stat hint without a second syscall per file. */
	size?: number;
	/** Opaque stat identity (`statFingerprint`): equal fingerprints mean the walk saw the same file bytes, up to filesystem timestamp resolution. */
	fingerprint?: string;
};

/**
 * Change-detection key from one stat: ms mtime + ms ctime + size + inode.
 * Any write, rename-over or truncate moves at least one of these. Callers
 * caching by it must still treat files modified within the last couple of
 * seconds as unknown (git's "racily clean" rule).
 */
export function statFingerprint(stat: {
	mtimeMs: number | bigint;
	ctimeMs: number | bigint;
	size: number | bigint;
	ino: number | bigint;
}): string {
	return `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.ino}`;
}

export type WorkspaceFolderEntry = WorkspaceFileEntry;

const DOCS_NOTE_RE = /\.(md|markdown|mdown)$/i;
const DOCS_IMAGE_RE = /\.(png|jpe?g|gif|bmp|svg|webp)$/i;

/**
 * What a "docs only" repo contributes (path relative to anywhere above the
 * file): Markdown notes, plus images inside a note's `*.assets` folder —
 * never code, never stray images beside code.
 */
export function isDocsOnlyRepoFile(candidatePath: string): boolean {
	if (DOCS_NOTE_RE.test(candidatePath)) return true;
	if (!DOCS_IMAGE_RE.test(candidatePath)) return false;
	const segments = candidatePath.split(/[\\/]/);
	return segments.slice(0, -1).some((segment) => segment.endsWith(".assets"));
}

/**
 * A single path the walk could not fully inspect (permission denied, a
 * directory that vanished mid-walk, etc). The walk always keeps going past
 * one of these — see R15 in the cloud-review-surface charter — the rest of
 * the workspace is still returned; the bad path is only reported here.
 */
export type WorkspaceDiscoveryError = {
	path: string;
	message: string;
};

export type WorkspaceDiscoveryStats = {
	visitedEntryCount: number;
	visitedDirectoryCount: number;
	ignoredDirectoryCount: number;
	ignoredFileCount: number;
	/** Subtrees pruned as nested repos (D-LW1) — essentially never workspace content. */
	prunedNestedRepoCount: number;
	durationMs: number;
};

export type WorkspaceDiscoveryResult = {
	files: WorkspaceFileEntry[];
	folders: WorkspaceFolderEntry[];
	stats: WorkspaceDiscoveryStats;
	isIgnoredPath: (candidatePath: string) => boolean;
	/** Unreadable paths encountered mid-walk. Never aborts the walk (R15). */
	errors: WorkspaceDiscoveryError[];
};

export type WorkspaceDiscoveryOptions = {
	workspaceRoot: string;
	isSupportedFile: (candidatePath: string) => boolean;
	includeIgnoredWorkspaceFiles?: boolean;
	alwaysIgnoredDirectoryNames?: Iterable<string>;
	maxEntries?: number;
	/**
	 * Caps how many DIRECTORIES the walk visits before throwing
	 * `WorkspaceDirectoryLimitError`. Directories are what consume OS watch
	 * handles — counting entries alone (SYNC_MAX_ENTRIES's old mistake) misses
	 * the watcher's actual constraint.
	 */
	maxDirectories?: number;
	/**
	 * Prune directories containing their own `.git` (repo/worktree boundary,
	 * file or dir) instead of descending — D-LW1. Opt-in so the sidebar's
	 * own listing is untouched; the sync walkers enable it. One `stat` per
	 * directory, not per file.
	 */
	pruneNestedRepos?: boolean;
	/**
	 * Nested repos (workspace-relative POSIX paths, e.g. `notes` or
	 * `team/handbook`) that `pruneNestedRepos` walks instead of pruning, as
	 * "docs only": inside them only files passing `isDocsOnlyRepoFile`
	 * (notes, plus images in a note's `*.assets` folder) are returned. Matched
	 * on the walk path, so a symlink to a repo never inherits its opt-in.
	 * Repos nested inside a chosen repo stay pruned unless listed themselves.
	 */
	docsOnlyRepos?: readonly string[];
	/**
	 * Top-level entries the workspace-ROOT ignore sources no longer hide
	 * (Cloud Sync "Files hidden by .gitignore" → Choose folders); see
	 * `gitignored-scope.ts`. Nested ignore files still apply inside them.
	 */
	gitignoredInclude?: readonly string[];
	/** Never return secrets (`isSecretPath`) — the sync walkers enable it. */
	denySecrets?: boolean;
	signal?: AbortSignal;
	isVisibleFolderName?: (folderName: string) => boolean;
	/**
	 * Called periodically during the walk with live counts — the ONLY
	 * honest indeterminate progress source (no total exists until the walk
	 * ends). Invoked at most every 50 visited entries; never per file.
	 */
	onVisit?: (visited: {
		visitedEntryCount: number;
		visitedDirectoryCount: number;
	}) => void;
	/**
	 * Reuse work from earlier walks of the same tree (see
	 * `WorkspaceWalkCache`). Results are identical with or without it.
	 */
	cache?: WorkspaceWalkCache;
};

/** Anything modified this close to "now" is not trusted from a cache: a change in the same timestamp tick would keep its fingerprint (git's "racily clean" rule). */
const RACY_WINDOW_MS = 2000;

/**
 * Carries work between walks of the same workspace, so a re-walk (sidebar
 * refresh, sync cycle) pays for what changed rather than for the whole tree:
 * - a directory whose stat fingerprint is unchanged reuses its listing
 *   (adding, removing or renaming an entry always moves the dir's mtime);
 * - a directory whose ignore files are unchanged reuses the SAME compiled
 *   matcher, and with it the matcher's own per-path verdict cache.
 * Entries modified within RACY_WINDOW_MS are never stored. Files are still
 * stat'ed on every walk (an edit doesn't touch its directory's mtime).
 */
export class WorkspaceWalkCache {
	/** Tests pass 0 so entries they just wrote are cacheable. */
	constructor(readonly racyWindowMs: number = RACY_WINDOW_MS) {}
	readonly listings = new Map<
		string,
		{
			fingerprint: string;
			entries: Dirent[];
			/** Ignore verdicts for `entries`, valid while the same rule objects and exclusions apply. */
			verdicts?: {
				rules: readonly IgnoreRule[];
				exclusionKey: string;
				flags: boolean[];
			};
		}
	>();
	readonly matchers = new Map<
		string,
		{ key: string; matcher: ReturnType<typeof ignore> | null }
	>();
}

/** Which of IGNORE_CONFIG_FILES the listing contains (without building a Set of every name). */
function ignoreFileNamesIn(entries: readonly Dirent[]): ReadonlySet<string> {
	const present = new Set<string>();
	for (const entry of entries)
		if (IGNORE_CONFIG_FILES.includes(entry.name)) present.add(entry.name);
	return present;
}

function sameRules(a: readonly IgnoreRule[], b: readonly IgnoreRule[]) {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++)
		if (a[i].matcher !== b[i].matcher || a[i].dir !== b[i].dir) return false;
	return true;
}

function isSettled(
	stat: Stats,
	now: number,
	cache: WorkspaceWalkCache,
): boolean {
	return now - Math.max(stat.mtimeMs, stat.ctimeMs) > cache.racyWindowMs;
}

type IgnoreRule = {
	dir: string;
	matcher: ReturnType<typeof ignore>;
};

type PendingSymlinkMetadata = {
	targetRealPath: string;
	symlinkTarget: string | null;
	listingEntry: WorkspaceFileEntry | WorkspaceFolderEntry;
};

type DiscoveryContext = {
	workspaceRootPath: string;
	workspaceRealPath: string;
	canonicalPathByRealPath: Map<string, string>;
	visitedRealPaths: Set<string>;
	pendingSymlinkMetadata: PendingSymlinkMetadata[];
	allIgnoreRules: IgnoreRule[];
	alwaysIgnoredDirectoryNames: ReadonlySet<string>;
	/** Full exclusion list (names + anchored paths) for `isExcludedByEntries`. */
	excludedEntries: readonly string[];
	/** Identity of everything besides ignore files that decides a verdict. */
	exclusionKey: string;
	/** Every directory path this walk entered (cache sweep). */
	walkedDirs: Set<string>;
	/** Workspace-relative paths of repos walked as docs-only. */
	docsOnlyRepos: ReadonlySet<string>;
	/** Absolute walk paths of the docs-only repos actually entered. */
	docsOnlyRoots: string[];
	gitignoredInclude: readonly string[];
	denySecrets: boolean;
	startedAtMs: number;
	stats: Omit<WorkspaceDiscoveryStats, "durationMs">;
	errors: WorkspaceDiscoveryError[];
	prefetch: IoPrefetcher;
};

/** How many speculative fs calls may be in flight at once. */
const PREFETCH_CONCURRENCY = 32;

/**
 * Speculative read-ahead for the walk. The walk itself stays strictly
 * serial — every decision (ignore rules, visited set, limits, abort, error
 * order, output order) happens in exactly the order it always did. This only
 * starts the fs calls the walk is about to make *before* it asks for them,
 * bounded to PREFETCH_CONCURRENCY in flight, so the serial loop mostly awaits
 * already-settled promises instead of one syscall round-trip at a time.
 *
 * Each prefetched result is consumed at most once (`take` deletes it), so a
 * path the walk asks about twice gets a fresh call the second time, exactly
 * as before. Rejections are parked (no unhandled rejection) and re-surface
 * only if the walk actually takes that key — the walk's own try/catch then
 * handles them as it would a direct call.
 */
class IoPrefetcher {
	private readonly results = new Map<string, Promise<unknown>>();
	private readonly queue: Array<() => void> = [];
	private active = 0;
	private closed = false;

	schedule(key: string, run: () => Promise<unknown>): void {
		if (this.closed || this.results.has(key)) return;
		const promise = new Promise<unknown>((resolve, reject) => {
			this.queue.push(() => {
				if (this.closed) {
					// Not counted as active (see pump), so no release — releasing
					// would re-enter pump once per queued task and overflow the
					// stack on a large queue.
					reject(new Error("prefetch closed"));
					return;
				}
				this.active += 1;
				run()
					.then(resolve, reject)
					.finally(() => this.release());
			});
		});
		promise.catch(() => {});
		this.results.set(key, promise);
		this.pump();
	}

	take<T>(key: string, run: () => Promise<T>): Promise<T> {
		const promise = this.results.get(key);
		if (promise === undefined) return run();
		this.results.delete(key);
		return promise as Promise<T>;
	}

	close(): void {
		this.closed = true;
		this.results.clear();
		// Drain queued-but-unstarted tasks; each rejects without doing I/O.
		this.pump();
	}

	private release(): void {
		this.active -= 1;
		this.pump();
	}

	private pump(): void {
		while (
			this.queue.length > 0 &&
			(this.closed || this.active < PREFETCH_CONCURRENCY)
		) {
			const next = this.queue.shift() as () => void;
			next();
		}
	}
}

const fsKey = {
	realpath: (p: string) => `realpath\0${p}`,
	stat: (p: string) => `stat\0${p}`,
	lstat: (p: string) => `lstat\0${p}`,
	readlink: (p: string) => `readlink\0${p}`,
	readdir: (p: string) => `readdir\0${p}`,
	readFile: (p: string) => `readFile\0${p}`,
};

function cachedRealpath(context: DiscoveryContext, p: string) {
	return context.prefetch.take(fsKey.realpath(p), () => fs.realpath(p));
}
function cachedStat(context: DiscoveryContext, p: string) {
	return context.prefetch.take(fsKey.stat(p), () => fs.stat(p));
}
/**
 * Max entries stat'ed synchronously before yielding the event loop. A sync
 * `stat` is ~4x cheaper than a thread-pool round trip; 256 of them block for
 * about a millisecond, so the Electron main process stays responsive.
 */
const SYNC_STAT_CHUNK = 256;

/**
 * Stats the given entries of one directory, synchronously in bounded chunks.
 * Each slot holds the Stats or the error that stat threw (ENOENT included),
 * so callers keep the per-entry error handling they had with async stat.
 */
async function statEntries(
	paths: readonly (string | null)[],
): Promise<(Stats | unknown)[]> {
	const out: (Stats | unknown)[] = new Array(paths.length);
	for (let index = 0; index < paths.length; index++) {
		if (index > 0 && index % SYNC_STAT_CHUNK === 0)
			await new Promise((resolve) => setImmediate(resolve));
		const target = paths[index];
		if (target === null) continue;
		try {
			out[index] = statSync(target);
		} catch (error) {
			out[index] = error;
		}
	}
	return out;
}

function cachedLstat(context: DiscoveryContext, p: string) {
	return context.prefetch.take(fsKey.lstat(p), () => fs.lstat(p));
}
function cachedReadlink(context: DiscoveryContext, p: string) {
	return context.prefetch.take(fsKey.readlink(p), () => fs.readlink(p));
}
function cachedReaddir(context: DiscoveryContext, p: string) {
	return context.prefetch.take(fsKey.readdir(p), () =>
		fs.readdir(p, { withFileTypes: true }),
	);
}
function cachedReadText(context: DiscoveryContext, p: string) {
	return context.prefetch.take(fsKey.readFile(p), () => fs.readFile(p, "utf8"));
}

/**
 * Starts (bounded) the fs calls the serial walk will make for `entries` of
 * `dir`: per-entry stat/realpath, symlink probes, and for each visible
 * subdirectory its realpath, `.git` probe, ignore files and listing. Pure
 * read-ahead — it makes no decisions and mutates nothing the walk reads.
 */
/**
 * `path.join(dir, name)` for a listing entry: `dir` is already normalized
 * and a readdir name never contains a separator, so plain concatenation is
 * exact (and ~10x cheaper than `path.join` on the walk's hottest line).
 */
/**
 * Same order as `String.prototype.localeCompare` with default options (one
 * shared collator instead of resolving the locale on every comparison).
 */
export const compareNames = new Intl.Collator().compare;

function childPath(dir: string, name: string): string {
	return dir.endsWith(path.sep) ? dir + name : dir + path.sep + name;
}

function prefetchEntries(
	entryPaths: readonly string[],
	entries: Dirent[],
	ignoredFlags: boolean[],
	options: WorkspaceDiscoveryOptions,
	context: DiscoveryContext,
	entryStats: readonly unknown[],
): void {
	const prefetch = context.prefetch;
	for (let index = 0; index < entries.length; index++) {
		if (ignoredFlags[index]) continue;
		const entry = entries[index];
		const entryPath = entryPaths[index];
		if (entry.isSymbolicLink()) {
			prefetch.schedule(fsKey.lstat(entryPath), () => fs.lstat(entryPath));
			prefetch.schedule(fsKey.readlink(entryPath), () =>
				fs.readlink(entryPath),
			);
			prefetch.schedule(fsKey.stat(entryPath), () => fs.stat(entryPath));
			prefetch.schedule(fsKey.realpath(entryPath), () =>
				fs.realpath(entryPath),
			);
		} else if (entry.isDirectory()) {
			if (
				options.isVisibleFolderName &&
				!options.isVisibleFolderName(entry.name)
			)
				continue;
			const st = entryStats[index];
			const cached = options.cache?.listings.get(entryPath);
			if (
				cached &&
				st instanceof Stats &&
				cached.fingerprint === statFingerprint(st)
			)
				continue; // listing comes from the cache, nothing to read ahead
			prefetch.schedule(fsKey.readdir(entryPath), () =>
				fs.readdir(entryPath, { withFileTypes: true }),
			);
		}
	}
}

const IGNORE_CONFIG_FILES = [".gitignore", ".ignore"];

export const ALWAYS_IGNORED_WORKSPACE_DIRECTORY_NAMES = new Set([
	".dev-electron",
	".git",
	"dist",
	"node_modules",
]);

export class WorkspaceTraversalLimitError extends Error {
	readonly code = "WORKSPACE_TRAVERSAL_LIMIT";

	constructor(
		readonly limit: number,
		readonly visitedEntryCount: number,
	) {
		super(
			`Workspace contains more than ${limit.toLocaleString()} traversable entries`,
		);
		this.name = "WorkspaceTraversalLimitError";
	}
}

/** Thrown when a walk visits more directories than `maxDirectories` — the watcher's actual constraint, not entry count. */
export class WorkspaceDirectoryLimitError extends Error {
	readonly code = "WORKSPACE_DIRECTORY_LIMIT";

	constructor(
		readonly limit: number,
		readonly visitedDirectoryCount: number,
	) {
		super(
			`Workspace contains more than ${limit.toLocaleString()} directories to watch`,
		);
		this.name = "WorkspaceDirectoryLimitError";
	}
}

/**
 * `path.relative` for the walk's hot path. Every path here is built by
 * `path.join`/`resolve` (already normalized), so when `to` sits under `from`
 * the answer is a plain slice; anything else falls back to `path.relative`.
 */
export function relativeWithin(from: string, to: string): string {
	if (to.startsWith(from)) {
		if (to.length === from.length) return "";
		if (from.endsWith(path.sep)) return to.slice(from.length);
		if (to[from.length] === path.sep) return to.slice(from.length + 1);
	}
	return path.relative(from, to);
}

export function isAlwaysIgnoredWorkspacePath(
	candidatePath: string,
	workspaceRootPath: string,
	directoryNames: ReadonlySet<string> = ALWAYS_IGNORED_WORKSPACE_DIRECTORY_NAMES,
): boolean {
	const relative = relativeWithin(workspaceRootPath, candidatePath);
	if (
		relative === "" ||
		relative.startsWith("..") ||
		path.isAbsolute(relative)
	) {
		return false;
	}
	return relative
		.split(/[\\/]+/)
		.some((segment) => directoryNames.has(segment));
}

/**
 * Gitignore's own convention over ONE shared list (D-LW4) — SINGLE SOURCE
 * for exclusion matching (`@hubble.md/sync` re-exports this): a bare name
 * (`node_modules`) matches at any depth; an entry containing a separator
 * (`fe/docs`) or a leading slash (`/dist`, gitignore's root-anchor) is
 * anchored to the workspace root.
 */
export function isExcludedByEntries(
	workspaceRelativePosixPath: string,
	entries: readonly string[],
): boolean {
	const rel = workspaceRelativePosixPath.replace(/\\/g, "/");
	const segments = rel.split("/").filter(Boolean);
	for (const raw of entries) {
		const text = raw.trim().replace(/\\/g, "/");
		const anchored = text.startsWith("/");
		const pattern = text.replace(/^\/+|\/+$/g, "");
		if (pattern === "") continue;
		if (/[*?[]/.test(pattern)) {
			if (rel !== "" && globMatcher(text).ignores(rel)) return true;
		} else if (anchored || pattern.includes("/")) {
			if (rel === pattern || rel.startsWith(`${pattern}/`)) return true;
		} else if (segments.includes(pattern)) {
			return true;
		}
	}
	return false;
}

const globMatcherCache = new Map<string, ReturnType<typeof ignore>>();

/** Gitignore matching for glob entries (`*.log`, `/drafts/*.md`); `ignore` also matches files under a matched folder. */
function globMatcher(entry: string): ReturnType<typeof ignore> {
	let matcher = globMatcherCache.get(entry);
	if (!matcher) {
		matcher = ignore().add(entry);
		globMatcherCache.set(entry, matcher);
	}
	return matcher;
}

function toIgnorePath(input: string): string {
	return path.sep === "/" ? input : input.split(path.sep).join("/");
}

function isIgnoredByRules(
	candidatePath: string,
	rules: IgnoreRule[],
	workspaceRootPath: string,
	alwaysIgnoredDirectoryNames: ReadonlySet<string>,
	excludedEntries?: readonly string[],
	/**
	 * Known entry type from the listing. A file only needs the plain-path
	 * test and a directory only the trailing-slash test (which also matches
	 * slash-less patterns), halving matcher calls. Unknown (symlinks, ad-hoc
	 * `isIgnoredPath` probes) keeps testing both forms.
	 */
	kind?: "file" | "directory",
	scope?: { gitignoredInclude: readonly string[]; denySecrets: boolean },
): boolean {
	const scopeRelative =
		scope && (scope.denySecrets || scope.gitignoredInclude.length > 0)
			? relativeWithin(workspaceRootPath, candidatePath)
					.split(path.sep)
					.join("/")
			: "";
	if (
		scope?.denySecrets &&
		scopeRelative !== "" &&
		!scopeRelative.startsWith("..") &&
		isSecretPath(scopeRelative)
	)
		return true;
	const skipRootRules =
		scope !== undefined &&
		scopeRelative !== "" &&
		!scopeRelative.startsWith("..") &&
		bypassesWorkspaceGitignore(
			scopeRelative,
			kind === "directory",
			scope.gitignoredInclude,
		);
	if (
		isAlwaysIgnoredWorkspacePath(
			candidatePath,
			workspaceRootPath,
			alwaysIgnoredDirectoryNames,
		)
	) {
		return true;
	}

	if (excludedEntries && excludedEntries.length > 0) {
		const relative = relativeWithin(workspaceRootPath, candidatePath);
		if (
			relative !== "" &&
			!relative.startsWith("..") &&
			!path.isAbsolute(relative)
		) {
			if (
				isExcludedByEntries(relative.split(path.sep).join("/"), excludedEntries)
			) {
				return true;
			}
		}
	}

	let ignored = false;
	for (const { dir, matcher } of rules) {
		if (skipRootRules && dir === workspaceRootPath) continue;
		const relative = relativeWithin(dir, candidatePath);
		if (
			relative === "" ||
			relative.startsWith("..") ||
			path.isAbsolute(relative)
		) {
			continue;
		}
		const ignorePath = toIgnorePath(relative);
		if (kind !== undefined) {
			const result = matcher.test(
				kind === "directory" ? `${ignorePath}/` : ignorePath,
			);
			if (result.ignored) ignored = true;
			if (result.unignored) ignored = false;
			continue;
		}
		const result = matcher.test(ignorePath);
		const directoryResult = matcher.test(`${ignorePath}/`);
		if (result.ignored || directoryResult.ignored) ignored = true;
		if (result.unignored || directoryResult.unignored) ignored = false;
	}
	return ignored;
}

function isMissingPathError(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Records a path the walk could not inspect, without throwing (R15). */
function recordError(
	context: DiscoveryContext,
	entryPath: string,
	error: unknown,
): void {
	context.errors.push({ path: entryPath, message: errorMessage(error) });
}

function modifiedAtSeconds(stat: { mtimeMs: number | bigint }): number {
	return Math.floor(Number(stat.mtimeMs) / 1000);
}

function createdAtSeconds(stat: {
	birthtimeMs?: number | bigint;
	mtimeMs: number | bigint;
}): number {
	const birthtimeMs =
		stat.birthtimeMs === undefined ? null : Number(stat.birthtimeMs);
	if (birthtimeMs === null || !Number.isFinite(birthtimeMs) || birthtimeMs <= 0)
		return modifiedAtSeconds(stat);
	return Math.floor(birthtimeMs / 1000);
}

function isPathInside(parentPath: string, candidatePath: string): boolean {
	const relative = path.relative(parentPath, candidatePath);
	return (
		relative === "" ||
		(Boolean(relative) &&
			!relative.startsWith("..") &&
			!path.isAbsolute(relative))
	);
}

function symlinkTargetInfo(
	target: string | null,
	targetRealPath: string | null,
	context: DiscoveryContext,
): Pick<
	WorkspaceSymlinkInfo,
	"symlink_target_in_workspace" | "symlink_canonical_path"
> {
	if (!targetRealPath) {
		return {
			symlink_target_in_workspace: target
				? isPathInside(context.workspaceRealPath, path.resolve(target))
				: false,
			symlink_canonical_path: null,
		};
	}
	const canonicalPath = context.canonicalPathByRealPath.get(targetRealPath);
	return {
		symlink_target_in_workspace:
			Boolean(canonicalPath) ||
			isPathInside(context.workspaceRealPath, targetRealPath),
		symlink_canonical_path: canonicalPath ?? null,
	};
}

async function readSymlinkInfo(
	entryPath: string,
	context: DiscoveryContext,
): Promise<WorkspaceSymlinkInfo> {
	try {
		const target = await cachedReadlink(context, entryPath);
		const resolvedTarget = path.resolve(path.dirname(entryPath), target);
		return {
			is_symlink: true,
			symlink_target: resolvedTarget,
			symlink_target_exists: true,
			...symlinkTargetInfo(resolvedTarget, null, context),
		};
	} catch (error) {
		if (isMissingPathError(error)) {
			return {
				is_symlink: true,
				symlink_target: null,
				symlink_target_exists: false,
				symlink_target_in_workspace: false,
				symlink_canonical_path: null,
			};
		}
		// Anything other than "the link is fine but its target is missing"
		// (e.g. a permission error reading the link itself) is reported and
		// treated as an unresolvable symlink rather than aborting the walk.
		recordError(context, entryPath, error);
		return {
			is_symlink: true,
			symlink_target: null,
			symlink_target_exists: false,
			symlink_target_in_workspace: false,
			symlink_canonical_path: null,
		};
	}
}

async function rulesForDirectory(
	dir: string,
	inheritedRules: IgnoreRule[],
	context: DiscoveryContext,
	/** Names in `dir`'s listing: an ignore file absent from it is not opened (saves two failed opens per directory). */
	entryNames: ReadonlySet<string>,
	cache?: WorkspaceWalkCache,
): Promise<IgnoreRule[]> {
	const candidates = [
		...IGNORE_CONFIG_FILES.filter((name) => entryNames.has(name)).map((name) =>
			path.join(dir, name),
		),
		...(dir === context.workspaceRootPath ? rootExtraIgnoreFiles(context) : []),
	];
	if (cache) {
		// Key = every candidate rule file's stat fingerprint. Unchanged key →
		// same rules → reuse the compiled matcher (and its verdict cache).
		const now = Date.now();
		let key = "";
		let settled = true;
		for (const file of candidates) {
			let st: Stats | undefined;
			try {
				st = statSync(file, { throwIfNoEntry: false });
			} catch {
				settled = false; // let the uncached path report the real error
				break;
			}
			key += `${file}\0${st ? statFingerprint(st) : "-"}\0`;
			if (st && !isSettled(st, now, cache)) settled = false;
		}
		const hit = settled ? cache.matchers.get(dir) : undefined;
		if (hit && hit.key === key) {
			if (!hit.matcher) return inheritedRules;
			const reused = { dir, matcher: hit.matcher };
			context.allIgnoreRules.push(reused);
			return [...inheritedRules, reused];
		}
		const rules = await rulesForDirectory(
			dir,
			inheritedRules,
			context,
			entryNames,
		);
		if (settled) {
			const own =
				rules.length > inheritedRules.length ? rules[rules.length - 1] : null;
			cache.matchers.set(dir, { key, matcher: own?.matcher ?? null });
		} else cache.matchers.delete(dir);
		return rules;
	}
	const matcher = ignore();
	let hasRules = false;
	for (const fileName of IGNORE_CONFIG_FILES) {
		if (!entryNames.has(fileName)) continue;
		try {
			matcher.add(await cachedReadText(context, path.join(dir, fileName)));
			hasRules = true;
		} catch (error) {
			if (isMissingPathError(error)) continue;
			throw error;
		}
	}
	// D-LW1: git's OTHER ignore sources apply at the workspace root. This is
	// the original root cause — git ignored `.claude/worktrees` via
	// `.git/info/exclude`, which mdly never read, so it walked straight in.
	if (dir === context.workspaceRootPath) {
		for (const absoluteFile of rootExtraIgnoreFiles(context)) {
			try {
				matcher.add(await fs.readFile(absoluteFile, "utf8"));
				hasRules = true;
			} catch (error) {
				if (isMissingPathError(error)) continue;
				throw error;
			}
		}
	}
	if (!hasRules) return inheritedRules;
	const nextRule = { dir, matcher };
	context.allIgnoreRules.push(nextRule);
	return [...inheritedRules, nextRule];
}

/**
 * Workspace-root ignore files beyond `.gitignore`/`.ignore`: git's
 * per-clone `.git/info/exclude` plus the global excludes file (git's
 * documented default location — `$XDG_CONFIG_HOME/git/ignore`, else
 * `~/.config/git/ignore`). A custom `core.excludesFile` path is NOT
 * honored (reading it needs a `git config` subprocess per walk); that
 * limitation is documented, not silent: nested-repo pruning below covers
 * the worktree case regardless of which ignore file names it.
 */
export function rootExtraIgnoreFiles(context: {
	workspaceRootPath: string;
}): string[] {
	const files = [
		path.join(context.workspaceRootPath, ".git", "info", "exclude"),
	];
	const xdg = process.env.XDG_CONFIG_HOME;
	const home = process.env.HOME ?? process.env.USERPROFILE;
	const configDir =
		xdg && xdg.length > 0
			? xdg
			: home && home.length > 0
				? path.join(home, ".config")
				: null;
	if (configDir) files.push(path.join(configDir, "git", "ignore"));
	return files;
}

function throwIfTraversalStopped(
	options: WorkspaceDiscoveryOptions,
	context: DiscoveryContext,
) {
	if (options.signal?.aborted) {
		throw (
			options.signal.reason ??
			new DOMException("Workspace discovery aborted", "AbortError")
		);
	}
	context.stats.visitedEntryCount += 1;
	if (
		options.maxEntries !== undefined &&
		context.stats.visitedEntryCount > options.maxEntries
	) {
		throw new WorkspaceTraversalLimitError(
			options.maxEntries,
			context.stats.visitedEntryCount,
		);
	}
	if (
		options.onVisit !== undefined &&
		context.stats.visitedEntryCount % 50 === 0
	) {
		options.onVisit({
			visitedEntryCount: context.stats.visitedEntryCount,
			visitedDirectoryCount: context.stats.visitedDirectoryCount,
		});
	}
}

function throwIfDirectoryLimitExceeded(
	options: WorkspaceDiscoveryOptions,
	context: DiscoveryContext,
) {
	context.stats.visitedDirectoryCount += 1;
	if (
		options.maxDirectories !== undefined &&
		context.stats.visitedDirectoryCount > options.maxDirectories
	) {
		throw new WorkspaceDirectoryLimitError(
			options.maxDirectories,
			context.stats.visitedDirectoryCount,
		);
	}
}

async function walkDirectory(
	dir: string,
	options: WorkspaceDiscoveryOptions,
	files: WorkspaceFileEntry[],
	folders: WorkspaceFolderEntry[],
	inheritedRules: IgnoreRule[],
	context: DiscoveryContext,
	/**
	 * Real path of `dir` when the caller already knows it: a non-symlink
	 * entry's real path is exactly `join(realpath(parent), name)`, so the
	 * per-entry `realpath` syscall (about half the walk's cost) is skipped.
	 */
	knownRealDir?: string,
	/** `dir`'s own stat when the parent already took it (cache key). */
	knownStat?: Stats,
): Promise<void> {
	if (options.signal?.aborted) {
		throw (
			options.signal.reason ??
			new DOMException("Workspace discovery aborted", "AbortError")
		);
	}

	let realDir: string;
	try {
		realDir = knownRealDir ?? (await cachedRealpath(context, dir));
	} catch (error) {
		// The directory disappeared or is unreadable — skip this subtree, keep
		// walking the rest of the workspace (R15).
		recordError(context, dir, error);
		return;
	}
	context.walkedDirs.add(dir);
	if (context.visitedRealPaths.has(realDir)) return;
	context.visitedRealPaths.add(realDir);
	context.canonicalPathByRealPath.set(realDir, dir);
	throwIfDirectoryLimitExceeded(options, context);

	// D-LW1 nested-repo boundary: a dir with its own `.git` (file for a
	// worktree gitlink, dir for a plain repo) is essentially never workspace
	// content — prune the whole subtree. Never applies to the workspace root
	// itself. One stat, before the listing read. Any probe failure (missing,
	// unreadable) falls through to the normal walk, which records the real
	// error itself — the probe must never change which path an error is
	// reported against.
	if (options.pruneNestedRepos && dir !== context.workspaceRootPath) {
		let isRepoBoundary = false;
		try {
			statSync(path.join(dir, ".git"));
			isRepoBoundary = true;
		} catch {
			isRepoBoundary = false;
		}
		if (isRepoBoundary) {
			const relative = path
				.relative(context.workspaceRootPath, dir)
				.split(path.sep)
				.join("/");
			if (!context.docsOnlyRepos.has(relative)) {
				context.stats.prunedNestedRepoCount += 1;
				return;
			}
			context.docsOnlyRoots.push(dir);
		}
	}

	const cache = options.cache;
	const dirFingerprint = knownStat ? statFingerprint(knownStat) : undefined;
	const cachedListing = cache?.listings.get(dir);
	let entries: Dirent[];
	try {
		if (
			cachedListing &&
			dirFingerprint !== undefined &&
			cachedListing.fingerprint === dirFingerprint
		) {
			entries = cachedListing.entries;
		} else {
			entries = (await cachedReaddir(context, dir)).sort((left, right) =>
				compareNames(left.name, right.name),
			);
			if (cache) {
				if (
					knownStat &&
					dirFingerprint &&
					isSettled(knownStat, Date.now(), cache)
				)
					cache.listings.set(dir, { fingerprint: dirFingerprint, entries });
				else cache.listings.delete(dir);
			}
		}
	} catch (error) {
		// Permission denied (or similar) reading this directory's listing —
		// report it and move on rather than aborting the whole walk (R15).
		recordError(context, dir, error);
		return;
	}

	let rules: IgnoreRule[];
	try {
		rules = options.includeIgnoredWorkspaceFiles
			? inheritedRules
			: await rulesForDirectory(
					dir,
					inheritedRules,
					context,
					ignoreFileNamesIn(entries),
					cache,
				);
	} catch (error) {
		// Reading this directory's own .gitignore/.ignore failed — skip this
		// subtree rather than aborting the whole walk (R15).
		recordError(context, dir, error);
		return;
	}

	// With ignore files disabled `rules` is empty, so only the always-
	// ignored names and caller exclusions (Files-scope rules) apply. Pure in
	// (path, rules), so evaluating it for the whole listing up front yields
	// the same verdicts the loop used to compute one entry at a time.
	const entryPaths = entries.map((entry) => childPath(dir, entry.name));
	// Verdicts are pure in (entries, rule objects, exclusions): with the
	// listing and every matcher reused from the cache, so are the verdicts.
	const listingEntry = cache?.listings.get(dir);
	const reusable =
		listingEntry?.entries === entries ? listingEntry.verdicts : undefined;
	const ignoredFlags =
		reusable &&
		reusable.exclusionKey === context.exclusionKey &&
		sameRules(reusable.rules, rules)
			? reusable.flags
			: entries.map((entry, index) =>
					isIgnoredByRules(
						entryPaths[index],
						rules,
						context.workspaceRootPath,
						context.alwaysIgnoredDirectoryNames,
						context.excludedEntries,
						entry.isDirectory()
							? "directory"
							: entry.isFile()
								? "file"
								: undefined,
						context,
					),
				);
	if (listingEntry?.entries === entries && ignoredFlags !== reusable?.flags)
		listingEntry.verdicts = {
			rules,
			exclusionKey: context.exclusionKey,
			flags: ignoredFlags,
		};
	// Plain dirs and supported files need a stat; symlinks keep their own
	// lstat/stat path below.
	const entryStats = await statEntries(
		entries.map((entry, index) => {
			if (ignoredFlags[index] || entry.isSymbolicLink()) return null;
			if (entry.isDirectory()) {
				return options.isVisibleFolderName &&
					!options.isVisibleFolderName(entry.name)
					? null
					: entryPaths[index];
			}
			return entry.isFile() && options.isSupportedFile(entryPaths[index])
				? entryPaths[index]
				: null;
		}),
	);
	prefetchEntries(
		entryPaths,
		entries,
		ignoredFlags,
		options,
		context,
		entryStats,
	);

	for (let index = 0; index < entries.length; index++) {
		const entry = entries[index];
		throwIfTraversalStopped(options, context);
		const entryPath = entryPaths[index];
		const ignored = ignoredFlags[index];
		if (ignored) {
			if (entry.isDirectory()) context.stats.ignoredDirectoryCount += 1;
			else context.stats.ignoredFileCount += 1;
			continue;
		}

		if (entry.isSymbolicLink()) {
			let linkStat: Awaited<ReturnType<typeof fs.lstat>>;
			try {
				linkStat = await cachedLstat(context, entryPath);
			} catch (error) {
				recordError(context, entryPath, error);
				continue;
			}
			const symlinkInfo = await readSymlinkInfo(entryPath, context);
			let targetStat: Awaited<ReturnType<typeof fs.stat>> | null = null;
			let targetRealPath: string | null = null;
			if (symlinkInfo.symlink_target_exists) {
				try {
					targetStat = await cachedStat(context, entryPath);
					targetRealPath = await cachedRealpath(context, entryPath);
					Object.assign(
						symlinkInfo,
						symlinkTargetInfo(
							symlinkInfo.symlink_target ?? null,
							targetRealPath,
							context,
						),
					);
				} catch (error) {
					if (!isMissingPathError(error))
						recordError(context, entryPath, error);
					symlinkInfo.symlink_target_exists = false;
					symlinkInfo.symlink_target_in_workspace = false;
					symlinkInfo.symlink_canonical_path = null;
				}
			}
			if (targetStat?.isDirectory()) {
				if (
					options.isVisibleFolderName &&
					!options.isVisibleFolderName(entry.name)
				)
					continue;
				folders.push({
					path: entryPath,
					modified_at: modifiedAtSeconds(targetStat),
					created_at: createdAtSeconds(targetStat),
					...symlinkInfo,
				});
				if (targetRealPath) {
					context.pendingSymlinkMetadata.push({
						targetRealPath,
						symlinkTarget: symlinkInfo.symlink_target ?? null,
						listingEntry: folders[folders.length - 1],
					});
				}
			} else if (targetStat?.isFile() && options.isSupportedFile(entryPath)) {
				files.push({
					path: entryPath,
					modified_at: modifiedAtSeconds(targetStat),
					created_at: createdAtSeconds(targetStat),
					size: Number(targetStat.size),
					fingerprint: statFingerprint(targetStat),
					...symlinkInfo,
				});
				if (targetRealPath) {
					context.pendingSymlinkMetadata.push({
						targetRealPath,
						symlinkTarget: symlinkInfo.symlink_target ?? null,
						listingEntry: files[files.length - 1],
					});
				}
			} else if (!targetStat && !symlinkInfo.symlink_target_exists) {
				const brokenEntry = {
					path: entryPath,
					modified_at: modifiedAtSeconds(linkStat),
					created_at: createdAtSeconds(linkStat),
					...symlinkInfo,
				};
				if (options.isSupportedFile(entryPath)) files.push(brokenEntry);
				else if (
					!options.isVisibleFolderName ||
					options.isVisibleFolderName(entry.name)
				) {
					folders.push(brokenEntry);
				}
			}
			continue;
		}

		if (entry.isDirectory()) {
			if (
				options.isVisibleFolderName &&
				!options.isVisibleFolderName(entry.name)
			)
				continue;
			const stat = entryStats[index];
			if (!(stat instanceof Stats)) {
				recordError(context, entryPath, stat);
				continue;
			}
			folders.push({
				path: entryPath,
				modified_at: modifiedAtSeconds(stat),
				created_at: createdAtSeconds(stat),
			});
			await walkDirectory(
				entryPath,
				options,
				files,
				folders,
				rules,
				context,
				childPath(realDir, entry.name),
				stat,
			);
			continue;
		}
		// A supported plain file is exactly what statEntries stat'ed above.
		if (!entry.isFile() || entryStats[index] === undefined) continue;
		const stat = entryStats[index];
		if (!(stat instanceof Stats)) {
			recordError(context, entryPath, stat);
			continue;
		}
		context.canonicalPathByRealPath.set(
			realDir === dir ? entryPath : childPath(realDir, entry.name),
			entryPath,
		);
		files.push({
			path: entryPath,
			modified_at: modifiedAtSeconds(stat),
			created_at: createdAtSeconds(stat),
			size: Number(stat.size),
			fingerprint: statFingerprint(stat),
		});
	}
}

function rootStatOrUndefined(root: string): Stats | undefined {
	try {
		return statSync(root);
	} catch {
		return undefined; // the walk reports the real error itself
	}
}

export async function discoverWorkspaceFiles(
	options: WorkspaceDiscoveryOptions,
): Promise<WorkspaceDiscoveryResult> {
	const workspaceRoot = path.resolve(options.workspaceRoot);
	const alwaysIgnoredDirectoryNames = new Set([
		...ALWAYS_IGNORED_WORKSPACE_DIRECTORY_NAMES,
		...(options.alwaysIgnoredDirectoryNames ?? []),
	]);
	const context: DiscoveryContext = {
		workspaceRootPath: workspaceRoot,
		workspaceRealPath: await fs.realpath(workspaceRoot),
		canonicalPathByRealPath: new Map(),
		visitedRealPaths: new Set(),
		pendingSymlinkMetadata: [],
		allIgnoreRules: [],
		alwaysIgnoredDirectoryNames,
		excludedEntries: [...(options.alwaysIgnoredDirectoryNames ?? [])],
		walkedDirs: new Set(),
		docsOnlyRepos: new Set(
			(options.docsOnlyRepos ?? []).map((entry) =>
				entry.replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""),
			),
		),
		docsOnlyRoots: [],
		gitignoredInclude: normalizeGitignoredInclude(options.gitignoredInclude),
		denySecrets: options.denySecrets === true,
		exclusionKey: JSON.stringify([
			workspaceRoot,
			normalizeGitignoredInclude(options.gitignoredInclude),
			options.denySecrets === true,
			[...alwaysIgnoredDirectoryNames],
			[...(options.alwaysIgnoredDirectoryNames ?? [])],
		]),
		startedAtMs: Date.now(),
		stats: {
			visitedEntryCount: 0,
			visitedDirectoryCount: 0,
			ignoredDirectoryCount: 0,
			ignoredFileCount: 0,
			prunedNestedRepoCount: 0,
		},
		errors: [],
		prefetch: new IoPrefetcher(),
	};
	let files: WorkspaceFileEntry[] = [];
	const folders: WorkspaceFolderEntry[] = [];
	try {
		await walkDirectory(
			workspaceRoot,
			options,
			files,
			folders,
			[],
			context,
			context.workspaceRealPath,
			options.cache ? rootStatOrUndefined(workspaceRoot) : undefined,
		);
		// Forget directories this walk no longer reached (deleted, renamed,
		// newly ignored), so the cache tracks the live tree, not its history.
		if (options.cache) {
			for (const map of [options.cache.listings, options.cache.matchers]) {
				for (const dir of map.keys()) {
					if (!context.walkedDirs.has(dir)) map.delete(dir);
				}
			}
		}
	} finally {
		// Drop unconsumed read-ahead (ignored-by-limit/abort/pruned subtrees).
		context.prefetch.close();
	}

	if (context.docsOnlyRoots.length > 0) {
		const prefixes = context.docsOnlyRoots.map((dir) => dir + path.sep);
		files = files.filter((entry) => {
			const prefix = prefixes.find((p) => entry.path.startsWith(p));
			return !prefix || isDocsOnlyRepoFile(entry.path.slice(prefix.length));
		});
	}

	for (const pending of context.pendingSymlinkMetadata) {
		Object.assign(
			pending.listingEntry,
			symlinkTargetInfo(pending.symlinkTarget, pending.targetRealPath, context),
		);
	}

	return {
		files,
		folders,
		stats: { ...context.stats, durationMs: Date.now() - context.startedAtMs },
		isIgnoredPath: (candidatePath) =>
			isIgnoredByRules(
				candidatePath,
				context.allIgnoreRules,
				workspaceRoot,
				alwaysIgnoredDirectoryNames,
				context.excludedEntries,
				undefined,
				context,
			),
		errors: context.errors,
	};
}
