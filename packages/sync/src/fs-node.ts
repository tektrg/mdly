import { createHash } from "node:crypto";
import {
	createReadStream,
	existsSync,
	mkdirSync,
	readFileSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
	notesAndAssetsWalker,
	notesWalker,
	sidecarWalker,
	type WalkerResult,
	WorkspaceWalkCache,
} from "@mdly/workspace-scan";
import type { FileSystem, LocalFile } from "./fs.js";
import { isSyncedSidecarPath, SYNCED_HUBBLE_FILES } from "./sidecarScope.js";

export {
	findNestedRepos,
	type NestedRepo,
	WorkspaceDirectoryLimitError,
	WorkspaceTraversalLimitError,
} from "@mdly/workspace-scan";

function isEnoent(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		(error as { code?: unknown }).code === "ENOENT"
	);
}

/** How many snapshot reads may be in flight at once. */
const READ_CONCURRENCY = 32;

/**
 * Assets go up to MAX_ASSET_SIZE (10 MB) each and keep only their hash, so
 * fewer run at once and big ones stream through SHA-256 instead of being
 * buffered: peak RAM stays ~ASSET_READ_CONCURRENCY x threshold, not 32 x 10 MB.
 */
export const ASSET_READ_CONCURRENCY = 4;
/** Assets at or above this size (bytes) are hashed via a read stream. */
export const ASSET_STREAM_THRESHOLD = 1024 * 1024;

/** SHA-256 lowercase hex of a file's bytes without buffering the whole file. */
export function hashFileStream(absolute: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const hash = createHash("sha256");
		createReadStream(absolute)
			.on("error", reject)
			.on("data", (chunk) => hash.update(chunk))
			.on("end", () => resolve(hash.digest("hex")));
	});
}

/**
 * SHA-256 lowercase hex via `node:crypto` — byte-identical to `contentHash`
 * in fs.ts (Web Crypto, kept for browser/worker consumers). Strings hash as
 * UTF-8, which is what `TextEncoder` produces too (lone surrogates → U+FFFD
 * in both). Synchronous and far cheaper than a `subtle.digest` round-trip.
 */
export function nodeContentHash(content: string | Uint8Array): string {
	const hash = createHash("sha256");
	if (typeof content === "string") hash.update(content, "utf8");
	else hash.update(content);
	return hash.digest("hex");
}

/**
 * Runs `read` for every path with at most READ_CONCURRENCY in flight and
 * returns results in input order. Error semantics match the old serial
 * loop: an ENOENT drops that path (walk-then-read race), and any other
 * error is rethrown — the one from the EARLIEST failing path in input
 * order, which is the one the serial loop would have hit first.
 */
export async function readInOrder<T>(
	paths: readonly string[],
	read: (relativePath: string) => Promise<T>,
	concurrency: number = READ_CONCURRENCY,
): Promise<T[]> {
	const settled: PromiseSettledResult<T>[] = new Array(paths.length);
	let next = 0;
	async function worker() {
		while (next < paths.length) {
			const index = next++;
			try {
				settled[index] = {
					status: "fulfilled",
					value: await read(paths[index]),
				};
			} catch (reason) {
				settled[index] = { status: "rejected", reason };
			}
		}
	}
	await Promise.all(
		Array.from({ length: Math.min(concurrency, paths.length) }, worker),
	);
	const results: T[] = [];
	for (const outcome of settled) {
		if (outcome.status === "fulfilled") results.push(outcome.value);
		else if (!isEnoent(outcome.reason)) throw outcome.reason;
	}
	return results;
}

/**
 * Prefer the stat snapshot the walk already took (one syscall total, not
 * two); fall back to a direct stat only when the walker predates it (e.g.
 * mocked in tests). mtime is seconds here (walker's clock), not ms —
 * consistent within a version. The stat is a hint only: a failure leaves
 * the fields undefined (a vanished file already failed its read).
 */
async function statHint(
	absolute: string,
	mtime: number | undefined,
	size: number | undefined,
): Promise<{ mtime?: number; size?: number }> {
	if (mtime !== undefined && size !== undefined) return { mtime, size };
	try {
		const st = await stat(absolute);
		return { mtime: Math.floor(st.mtimeMs / 1000), size: st.size };
	} catch {
		return { mtime, size };
	}
}

type WalkDetails =
	| Record<
			string,
			{ modifiedAt?: number; size?: number; fingerprint?: string } | undefined
	  >
	| undefined;

/**
 * Files whose mtime is this close to "now" are never served from the cache:
 * a write landing in the same timestamp tick as our read would leave the
 * fingerprint unchanged (git's "racily clean" problem).
 */
export const RACY_WINDOW_MS = 2000;
/** Upper bound on cached text (UTF-16 code units) per listing kind and workspace. */
export const TEXT_CACHE_MAX_CHARS = 64 * 1024 * 1024;

type CachedText = { fingerprint: string; content: string; hash: string };
/** Per-workspace cache of the last snapshot's text, keyed by relative path. */
export type TextSnapshotCache = Map<string, Map<string, CachedText>>;

/** Later of mtime and ctime (fingerprint = `mtimeMs:ctimeMs:size:ino`): ctime also moves when a tool restores an old mtime. */
function fingerprintMtimeMs(fingerprint: string): number {
	const [mtime, ctime] = fingerprint.split(":", 2).map(Number);
	return Math.max(mtime, ctime);
}

/**
 * Reads + hashes text files (notes, sidecars) — content is kept because
 * plan()/execute() push and merge it. With a `cache`, a file whose walk
 * fingerprint (mtime/ctime ms, size, inode) matches the previous snapshot
 * reuses that content + hash instead of re-reading: a sync cycle over an
 * unchanged workspace then costs only the walk.
 */
async function readTextSnapshot(
	dir: string,
	files: readonly string[],
	details: WalkDetails,
	cache?: TextSnapshotCache,
): Promise<LocalFile[]> {
	const previous = cache?.get(dir);
	const next = new Map<string, CachedText>();
	let cachedChars = 0;
	const now = Date.now();
	const result = await readInOrder(files, async (relativePath) => {
		const absolute = join(dir, relativePath);
		const detail = details?.[relativePath];
		const fingerprint = detail?.fingerprint;
		const settled =
			fingerprint !== undefined &&
			now - fingerprintMtimeMs(fingerprint) > RACY_WINDOW_MS;
		const hit = settled ? previous?.get(relativePath) : undefined;
		let content: string;
		let hash: string;
		if (hit && hit.fingerprint === fingerprint) {
			content = hit.content;
			hash = hit.hash;
		} else {
			content = await readFile(absolute, "utf-8");
			hash = nodeContentHash(content);
		}
		if (
			settled &&
			fingerprint !== undefined &&
			cachedChars + content.length <= TEXT_CACHE_MAX_CHARS
		) {
			cachedChars += content.length;
			next.set(relativePath, { fingerprint, content, hash });
		}
		const hint = await statHint(absolute, detail?.modifiedAt, detail?.size);
		return {
			relativePath,
			content,
			hash,
			mtime: hint.mtime,
			size: hint.size,
		};
	});
	cache?.set(dir, next);
	return result;
}

export interface CreateNodeFileSystemOptions {
	/** Exclusion entries (names at any depth, or workspace-anchored paths) the notes/assets walk never descends into, on top of the walkers' built-in defaults. */
	excludedFolders?: readonly string[];
	/** Nested repos walked as "docs only" (their Markdown syncs, code never) instead of pruned — `syncDocsOnlyRepos(scope)`. */
	docsOnlyRepos?: readonly string[];
	/** Top-level gitignored entries the owner ticked to sync (`cloudSync.gitignoredInclude`); the workspace-root .gitignore no longer hides them. Secrets stay denied regardless. */
	gitignoredInclude?: readonly string[];
	/** Caps how many entries the notes/assets walk visits before throwing `WorkspaceTraversalLimitError`, instead of walking an unbounded tree. */
	maxEntries?: number;
	/** Caps how many directories the walk visits before throwing `WorkspaceDirectoryLimitError` — directories are what consume OS watch handles, so this is the watcher's actual constraint. */
	maxDirectories?: number;
	/**
	 * Live walk counts for indeterminate progress UI ("scanned N entries…",
	 * no total until the walk ends). Called at most every 50 visited
	 * entries per walker — throttled upstream, never per file.
	 */
	onScan?: (visited: {
		visitedEntryCount: number;
		visitedDirectoryCount: number;
	}) => void;
}

export function createNodeFileSystem(
	options?: CreateNodeFileSystemOptions,
): FileSystem {
	// One per listing kind so notes and sidecars never evict each other.
	const noteCache: TextSnapshotCache = new Map();
	const sidecarCache: TextSnapshotCache = new Map();
	// Unchanged directories skip readdir + ignore evaluation on the next
	// cycle; results are identical with or without it.
	const walkCache = new WorkspaceWalkCache();
	const walkOptions = {
		excludedFolders: options?.excludedFolders,
		docsOnlyRepos: options?.docsOnlyRepos,
		gitignoredInclude: options?.gitignoredInclude,
		// Hard deny list: secrets never sync, whatever is ticked.
		denySecrets: true,
		maxEntries: options?.maxEntries,
		maxDirectories: options?.maxDirectories,
		onVisit: options?.onScan,
		cache: walkCache,
	};
	// One tree walk serves both listings when they overlap: listAssetFiles
	// starts a combined notes+assets walk, and a listMarkdownFiles for the
	// same dir issued while it is in flight joins it instead of walking the
	// tree again (sync's plan() issues the two together). Only in-flight walks
	// are shared — a settled one is never reused, so nothing goes stale.
	const inFlight = new Map<
		string,
		Promise<{ notes: WalkerResult; assets: WalkerResult }>
	>();
	function combinedWalk(dir: string) {
		const walk = notesAndAssetsWalker(dir, walkOptions).finally(() => {
			if (inFlight.get(dir) === walk) inFlight.delete(dir);
		});
		inFlight.set(dir, walk);
		return walk;
	}
	return {
		async readFile(path) {
			return readFileSync(path, "utf-8");
		},
		async writeFile(path, content) {
			writeFileSync(path, content);
		},
		async deleteFile(path) {
			unlinkSync(path);
		},
		async readFileOrNull(path) {
			return existsSync(path) ? readFileSync(path, "utf-8") : null;
		},
		async ensureDir(path) {
			mkdirSync(path, { recursive: true });
		},
		// Notes sync through the same ignore-rule-aware walker as the Mac
		// sidebar (packages/workspace-scan) — nested .gitignore/.ignore with
		// Git negation, pruning .mdly/.hubble — replacing the old blanket
		// "skip every dot-prefixed entry, honor no ignore file" rule (R12-R14).
		async listMarkdownFiles(dir) {
			const shared = inFlight.get(dir);
			const { files, details } = shared
				? (await shared).notes
				: await notesWalker(dir, walkOptions);
			// The walk above and this read are two separate passes, so a file
			// (or its parent directory) deleted in between — a real race in a
			// workspace with concurrently-churning content, e.g. active git
			// worktrees — must not fail the whole sync run. Skipping it is
			// safe: sync reconciles it as removed on the next cycle.
			return readTextSnapshot(dir, files, details, noteCache);
		},
		async readBinaryFile(path) {
			return new Uint8Array(readFileSync(path));
		},
		async writeBinaryFile(path, data) {
			writeFileSync(path, data);
		},
		// Sidecars deliberately ignore options.excludedFolders: the desktop
		// default list contains `.mdly`, so forwarding it would silently
		// return nothing forever. The walker's own hard exclusion of
		// `.mdly/history/objects/**` plus the isSyncedSidecarPath allowlist
		// are the only filters. Same ENOENT-skip read loop as
		// listMarkdownFiles above. Wired into plan() (Round 3) and
		// execute() (Round 4).
		async listSidecarFiles(dir) {
			const walked = await sidecarWalker(dir, {
				include: isSyncedSidecarPath,
			});
			const details = walked.details;
			// The walker only covers `.mdly/`; the synced `.hubble` files (saved
			// views R24, field settings) are added by exact path.
			const files = [
				...walked.files,
				...SYNCED_HUBBLE_FILES.filter((f) => existsSync(join(dir, f))),
			];
			return readTextSnapshot(dir, files, details, sidecarCache);
		},
		// Same ignore rules as notes, except it still descends into
		// `*.assets` folders — the sidebar hides those, sync cannot (R13).
		// The 10MB cap is enforced inside assetsWalker itself.
		async listAssetFiles(dir) {
			const { files, details } = (
				await (inFlight.get(dir) ?? combinedWalk(dir))
			).assets;
			// Same walk-then-read race as listMarkdownFiles above — skip a file
			// deleted between the two passes rather than failing the sync run.
			return readInOrder(
				files,
				async (relativePath) => {
					const absolute = join(dir, relativePath);
					const walkedSize = details?.[relativePath]?.size;
					// Unknown size (mocked walker): stream — safe for any size.
					const hash =
						walkedSize !== undefined && walkedSize < ASSET_STREAM_THRESHOLD
							? nodeContentHash(await readFile(absolute))
							: await hashFileStream(absolute);
					const hint = await statHint(
						absolute,
						details?.[relativePath]?.modifiedAt,
						walkedSize,
					);
					return {
						relativePath,
						hash,
						mtime: hint.mtime,
						size: hint.size,
					};
				},
				ASSET_READ_CONCURRENCY,
			);
		},
	};
}
