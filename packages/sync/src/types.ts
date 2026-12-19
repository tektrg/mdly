import { z } from "zod/v4";
import { RemoteIndexSchema } from "./remoteIndex.js";

// Stage 4 finding: `.hubble/config.json` is shared with the desktop app's own
// `pinnedNotes`/`version` fields (apps/desktop/electron/main.ts's
// `workspaceConfigSchema`), which this schema previously didn't know about.
// `z.object()` strips unrecognized keys on `.parse()` by default, so reading
// a desktop-authored config through `readConfigOrDefault`/`readConfig` and
// writing it back through `writeCloudSyncConfig` (both round-trip through
// this schema) would silently drop `pinnedNotes`/`version` from the file the
// next time any `hubble cloud` command ran. `.passthrough()` keeps any
// unrecognized top-level key intact across that round trip; it does not
// change validation of the fields this schema DOES know about.
export const PendingFolderSchema = z.object({
	/** Workspace-relative POSIX path of the held folder. */
	path: z.string(),
	/** Lower bound — the detector bails at 1,001, so this is "at least". */
	fileCountAtLeast: z.number(),
	dirCountAtLeast: z.number().optional(),
	discoveredAt: z.number(),
});
export type PendingFolder = z.infer<typeof PendingFolderSchema>;

export const WorkspaceConfigSchema = z
	.object({
		cloudSync: z
			.object({
				provider: z.literal("cloudflare"),
				deploymentUrl: z.string(),
				workspaceId: z.string(),
				deviceId: z.string(),
				backgroundSync: z.boolean(),
				// Stage 5b (R36 honesty requirement): set when turning cloud sync
				// off tried and FAILED to delete this workspace's cloud copy
				// (offline, rotated password, etc.) -- the local toggle still goes
				// off immediately, but this flag records that the cloud copy has
				// NOT actually been removed yet, so a later launch can retry rather
				// than the Mac silently claiming "deleted" when nothing was.
				// Cleared once the retry succeeds.
				pendingRemoteDelete: z.boolean().optional(),
				// Exclusion entries with gitignore's own convention in ONE list: a
				// bare name (`node_modules`) matches at any depth; an entry
				// containing a separator (`fe/docs`) is anchored to the workspace
				// root. Built-in defaults stay name-based and unchanged. Absent
				// means "use the built-in defaults" rather than "exclude
				// nothing".
				excludedFolders: z.array(z.string()).optional(),
				// Folders held out of sync until the user approves them (D-LW5).
				// First sync IS this queue at t=0 — one surface, one persisted
				// state, not two features.
				pendingFolders: z.array(PendingFolderSchema).optional(),
				// Top-level dirs the user explicitly approved. Approval is
				// DURABLE: the vet check never spontaneously re-holds an
				// approved path (stale watcher backlog must not un-approve),
				// and restarts/enables carry it over like exclusions.
				approvedFolders: z.array(z.string()).optional(),
				// "Files hidden by .gitignore" → Choose folders: top-level
				// gitignored folders (and "." for loose root files) the owner
				// ticked to sync. Absent/empty = "Skip" (old configs).
				gitignoredInclude: z.array(z.string()).optional(),
			})
			.optional(),
	})
	.passthrough();
export type WorkspaceConfig = z.infer<typeof WorkspaceConfigSchema>;
export type CloudSyncConfig = NonNullable<WorkspaceConfig["cloudSync"]>;

export const FileStateSchema = z.object({
	hash: z.string(),
	lastSyncedAt: z.number(),
	// Cheap-change-detection hint (D-LW Tier 1.2): "might have changed →
	// verify by hashing", never proof. Optional so state files written before
	// these fields existed still parse. Unit is SECONDS since epoch (the
	// walker's clock) — states written by the previous cut used ms and will
	// simply miss the hint once, then rewrite. A miss only costs a hash.
	mtime: z.number().optional(),
	size: z.number().optional(),
});
export type FileState = z.infer<typeof FileStateSchema>;

/** One permanently-rejected file, persisted so later runs skip re-pushing it. */
export const RejectedFileSchema = z.object({
	hash: z.string(),
	code: z.string().optional(),
	message: z.string(),
	rejectedAt: z.number(),
});
export type RejectedFile = z.infer<typeof RejectedFileSchema>;

export const SyncStateSchema = z.object({
	lastSyncedAt: z.number(),
	files: z.record(z.string(), FileStateSchema),
	assets: z.record(z.string(), FileStateSchema).optional(),
	// Sidecar baseline (Round 3, codename sidecar-union-plan): comment logs
	// + history index shards keyed by path, same shape as `files`. A
	// SEPARATE map on purpose — sidecars must never be mixed into
	// `state.files`, which is what keeps the Round 1 fence permanent.
	// Optional so state files written before Round 3 still parse.
	sidecars: z.record(z.string(), FileStateSchema).optional(),
	// Files the server permanently refused (HTTP 413 — physically unable to
	// store, e.g. over the per-value ceiling). Keyed by path with the hash
	// that was refused: an unchanged file is not retried on later runs, an
	// edited file (new hash) is. Optional so older state files still parse.
	rejectedFiles: z.record(z.string(), RejectedFileSchema).optional(),
	// Body-free copy of the server's rows + delta cursor (incremental
	// fetch, `remoteIndex.ts`). A malformed index just means one full
	// listing, never an unreadable state file.
	remoteIndex: RemoteIndexSchema.optional().catch(undefined),
});
export type SyncState = z.infer<typeof SyncStateSchema>;

export type SyncResult = {
	pushed: string[];
	pulled: string[];
	deleted: string[];
	conflicts: string[];
	unchanged: number;
	assetsPushed: number;
	assetsPulled: number;
	assetsDeleted: number;
	/**
	 * Sidecar ops completed this run (Round 4: comment logs + history
	 * index shards). The note `pushed`/`pulled` arrays above never carry
	 * `.mdly` paths — the fence holds in results as well as in plan/state.
	 */
	sidecarsPushed: number;
	sidecarsPulled: number;
	sidecarsMerged: number;
	/** Files that failed to push this run. `permanent` (HTTP 413) means the
	 * server can never store this content — kept local, unsynced, reported,
	 * and not retried while unchanged. Anything else is transient and retried
	 * next run. Always present (possibly empty) so callers can report it. */
	failedFiles: FailedFile[];
	/**
	 * Who wrote each pulled note, when the server attributed it to a signed-in
	 * person (per-person identity). Absent for unattributed rows (legacy
	 * shared password, older servers). Optional so hand-built results compile.
	 */
	pulledBy?: Record<string, { id: string; name: string }>;
};

/** One file that failed to push during a sync run. */
export type FailedFile = {
	path: string;
	permanent: boolean;
	code?: string;
	message: string;
	/**
	 * Present only for sidecar (comment log / history index) failures, so
	 * a caller can tell them apart from note failures without sniffing the
	 * `.mdly/` path prefix. Note failures leave it absent (pre-Round-4
	 * shape, unchanged).
	 */
	kind?: "sidecar";
};

export type RemoteFile = {
	_id: string;
	path: string;
	contentHash: string;
	content: string;
	updatedAt: number;
	deviceId: string;
	deleted: boolean;
	/** Signed-in person who last wrote it (server identity), when known. */
	updatedBy?: string;
	updatedByName?: string;
};

export type RemoteAsset = {
	_id: string;
	path: string;
	storageId: string;
	contentHash: string;
	updatedAt: number;
	deviceId: string;
	deleted: boolean;
};

/**
 * A same-origin-or-authenticated URL for a raw asset upload/download.
 * `headers` carries whatever the caller must attach to actually reach it —
 * a bearer `Authorization` header for a non-browser (CLI/desktop) caller, or
 * nothing at all for a browser caller, since a same-origin `fetch`/`<img>`
 * request already carries the session cookie automatically. This is the fix
 * for the "bare unauthenticated fetch" defect: every backend now hands back
 * whatever is needed to actually reach the URL, instead of the sync engine
 * (or apps/www) guessing at auth on its own.
 */
export type AuthorizedUrl = {
	url: string;
	headers?: Record<string, string>;
};

/** Auto-exclusion reason shown greyed with the folder in the review UI. */
export type FolderAutoExcludeReason =
	| "gitignored"
	| "nested-repo"
	| "over-threshold";

/** Per-folder roll-up of a sync plan — the review UI selects folders, not files. */
export type FolderSummaryEntry = {
	/** Top-level folder (POSIX, relative), or "(root)" for workspace-top files. */
	folder: string;
	fileCount: number;
	bytes: number;
	autoExcluded?: FolderAutoExcludeReason;
};

/** One decided file action inside a plan. */
export type PlannedPush = {
	path: string;
	hash: string;
	content: string;
	mtime?: number;
	size?: number;
};
export type PlannedPull = { path: string; hash: string; content: string };
/** One diverged-both-changed sidecar with its computed union content. */
export type PlannedSidecarMerge = {
	path: string;
	hash: string;
	content: string;
};
export type PlannedDelete = {
	path: string;
	kind: "local" | "remote-tombstone";
};

/**
 * The decidable half of sync (D-LW3): everything `execute()` will do,
 * computed before anything is pushed/pulled. The dry-run preview and the
 * real count come from the SAME call, so the number shown before enabling
 * is the number that actually happens.
 */
export type SyncPlan = {
	toPush: PlannedPush[];
	toPull: PlannedPull[];
	toDelete: PlannedDelete[];
	conflicts: string[];
	unchanged: number;
	assetOps: {
		toPush: { path: string; hash: string; mtime?: number; size?: number }[];
		toPull: string[];
		toDelete: string[];
	};
	folders: FolderSummaryEntry[];
	totalOps: number;
	/**
	 * Pushes withheld because a previous run permanently rejected the same
	 * content (HTTP 413). Not actions — execute() reports (not retries) them.
	 * Optional so hand-built plans from older callers still work.
	 */
	skippedPushes?: {
		path: string;
		hash: string;
		code?: string;
		message: string;
	}[];
	/**
	 * Rejected-file entries whose path is no longer present locally.
	 * execute() drops them from persisted state. Optional for the same
	 * backward-compatibility reason.
	 */
	prunedRejected?: string[];
	/**
	 * Sidecar intent (Round 3 planned, Round 4 executes): comment logs +
	 * history index shards, kept apart from the note `toPush`/`toPull` so
	 * the Round 1 fence stays permanent. `merged` holds diverged-both-changed
	 * sidecars with their computed union content. Optional so hand-built
	 * plans from older callers still work.
	 */
	sidecarOps?: {
		toPush: PlannedPush[];
		toPull: PlannedPull[];
		merged: PlannedSidecarMerge[];
		/** Sidecar paths deleted locally on purpose (only `.hubble/theme.json`): soft-delete remotely. */
		toDelete?: string[];
	};
};

/** Structured progress payload — the old enum+string channel cannot carry counts. */
export type SyncProgress = {
	/** `scan` is indeterminate (no total exists until the walk ends). */
	phase: "scan" | "push" | "pull" | "assets" | "done";
	done: number;
	total: number | null;
	currentPath?: string;
};

export type SyncProgressCallback = (progress: SyncProgress) => void;
