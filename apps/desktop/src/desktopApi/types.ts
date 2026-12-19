// Type-only: the rules live in `@mdly/workspace-scan`'s files-scope module.
import type {
	ActionOutcome as PluginActionOutcome,
	PluginIconPair,
	ScreenData as PluginScreenData,
	ScreenEntry as PluginScreenEntry,
	ScreenOutcome as PluginScreenOutcome,
} from "@mdly/plugin-host";
import type { FilesScope } from "@mdly/workspace-kit/file-discovery";
import type {
	ViewStoreReadResult,
	ViewStoreSnapshot,
	ViewStoreWriteResult,
	ViewsFile,
} from "@tektrg/table-core";
import type { ScreenSnapshot } from "../agent/screenSnapshot";
import type { TabAction, TabsState } from "../tabs/tabModel";

/** File/Go menu tab commands. */
export type TabMenuCommand = "new" | "close" | "reopen" | "next" | "previous";

export type {
	FilesScope,
	FilesScopeRule,
} from "@mdly/workspace-kit/file-discovery";

export type WorkspaceFilesScopeState = {
	scope: FilesScope;
	/** False until this workspace's Files settings are saved (it runs on migrated/global defaults). */
	isCustomized: boolean;
	/** Locked rows: always hidden and never synced. */
	builtInPatterns: string[];
};

export type FilesScopeCounts = {
	visible: number | null;
	synced: number | null;
};

/** A folder with its own `.git` that Settings offers as a "Sync docs" row. */
export type NestedRepoRow = {
	/** Workspace-relative path — the value stored in `scope.docsOnlyRepos`. */
	path: string;
	/** A git worktree or submodule (`.git` is a file). */
	isWorktree: boolean;
	/** Notes "Sync docs" would upload; null = more than 1,000. */
	markdownCount: number | null;
};

export type FileEntry = {
	path: string;
	modified_at: number;
	created_at?: number;
	is_symlink?: boolean;
	symlink_target?: string | null;
	symlink_target_exists?: boolean;
	symlink_target_in_workspace?: boolean;
	symlink_canonical_path?: string | null;
};

export type FolderEntry = FileEntry;

export type DirectoryListing = {
	files: FileEntry[];
	folders: FolderEntry[];
};

export type DirectoryListingOptions = {
	includeIgnoredWorkspaceFiles?: boolean;
};

export type HtmlAppFileEntry = {
	name: string;
	path: string;
	modified_at: number;
	size: number;
};

/**
 * One front-matter value as the property scan reports it: the editor's own
 * per-value type (`parseMarkdownFrontMatter`), never a guess from the wire.
 * Unsupported values (nested maps, mixed lists) are left out.
 */
export type ScannedFrontMatterProperty =
	| { type: "text"; value: string }
	| { type: "number"; value: number }
	| { type: "checkbox"; value: boolean }
	| { type: "date"; value: string }
	| { type: "tags"; value: string[] };

export type FrontMatterPropertyScan = {
	/** Keyed by path, then by front-matter key as written. Files with none are omitted. */
	propertiesByPath: Record<string, Record<string, ScannedFrontMatterProperty>>;
	/** Files whose front matter could not be parsed (malformed YAML, too long). */
	invalidPaths: string[];
	/** First `# H1` of the body per path (head read only); files without one are omitted. */
	headingsByPath?: Record<string, string>;
	/** Only when asked with `includeStats`: every readable path's size and body word count. */
	statsByPath?: Record<string, ScannedFileStats>;
};

export type ScannedFileStats = {
	sizeBytes: number;
	/** Words in the body (front matter excluded). */
	wordCount: number;
};

export type FrontMatterPropertyScanOptions = {
	/** Read whole files for Size / Word count. Off by default: heads only. */
	includeStats?: boolean;
};

export type PersistPastedImageInput = {
	filePath: string;
	bytes: number[];
	mimeType: string | null;
};

export type PersistPastedImageOutput = {
	relativeMarkdownPath: string;
	deduped: boolean;
};

export type WatchOptions = {
	recursive: boolean;
};

export type Unsubscribe = () => void;

/**
 * F3: compact main-process fault notice. Mirrors
 * `MainProcessErrorNoticePayload` in `apps/desktop/electron/mainProcessErrors.ts`
 * (kept as a separate shape here so the renderer never imports Electron-side
 * code) — short line for the UI only, stack stays in crash-trace.
 */
export type MainProcessErrorNoticePayload = {
	key: string;
	message: string;
};

export type MenuState = {
	hasWorkspace: boolean;
};

export type DesktopUpdateStatus =
	| "idle"
	| "checking"
	| "up-to-date"
	| "downloading"
	| "ready"
	| "error";

export type DesktopUpdateState = {
	isSupported: boolean;
	status: DesktopUpdateStatus;
	currentVersion: string;
	availableVersion: string | null;
	progressPercent: number | null;
	message: string | null;
	lastCheckedAt: number | null;
};

export type DesktopPlatform = NodeJS.Platform;

export type NotionObjectType = "page" | "database" | "data_source";

export type NotionSearchResult = {
	id: string;
	object: NotionObjectType;
	account: string | null;
	title: string;
	url: string | null;
	lastEditedTime: string | null;
};

export type NotionPageMarkdown = {
	pageId: string;
	account: string | null;
	markdown: string;
	contentHash: string;
};

export type NotionPageUpdate = {
	pageId: string;
	account: string | null;
	contentHash: string;
};

export type NotionPageUpdateOptions = {
	previousMarkdown?: string;
	currentMarkdown?: string;
};

export type NotionDatabaseQueryInput = {
	sourceId: string;
	sourceObject: Extract<NotionObjectType, "database" | "data_source">;
	account?: string | null;
	startCursor?: string | null;
	pageSize?: number;
};

export type NotionDatabaseRow = {
	pageId: string;
	title: string;
	url: string | null;
	lastEditedTime: string | null;
	properties: Record<string, string>;
};

export type NotionDatabaseQueryResult = {
	sourceId: string;
	columns: string[];
	/** Notion property type per column (e.g. "checkbox", "date"); sizes columns. */
	columnTypes?: Record<string, string>;
	rows: NotionDatabaseRow[];
	hasMore: boolean;
	nextCursor: string | null;
};

export type NotionConnectionStatus = {
	account: string;
	availableAccounts: string[];
	tokenKind: "oauth" | "api_key" | "missing";
	connected: boolean;
	botName: string | null;
	error: string | null;
};

export type DocImportResult = {
	markdown: string;
	contentHash: string;
	title: string;
	kind: string;
	converter: string;
	origin?: "url" | "file";
	url?: string | null;
	path?: string | null;
};

export type DocImportErrorKind =
	| "converter-missing"
	| "unreadable"
	| "scanned-pdf"
	| "unsupported-format"
	| "timeout"
	| "unknown";

export type ConverterStatus = {
	available: boolean;
	version: string | null;
	installHint: string;
};

export type WorkspaceConfig = {
	version: 1;
	pinnedNotes: string[];
};

/** Mirrors `apps/desktop/electron/cloudSyncWiring.ts`'s `CloudSyncStatus` (charter rules R19-R30). */
export type CloudSyncStatus =
	| "off"
	| "connecting"
	| "syncing"
	| "idle"
	| "error"
	| "needs-reauth"
	| "workspace-unavailable"
	| "workspace-too-large";

/** Mirrors `apps/desktop/electron/cloudSyncWiring.ts`'s `CloudSyncWorkspaceState`. */
export type CloudSyncWorkspaceState = {
	backgroundSync: boolean;
	status: CloudSyncStatus;
	workspaceId: string | null;
	deploymentUrl: string | null;
	detail: string | null;
	/** The EFFECTIVE never-synced exclusion list (bare names match at any depth; entries with a separator are anchored to the workspace root). */
	excludedFolders: string[];
	/** Folders held out of sync until approved (D-LW5). Empty when none pending. */
	pendingFolders: PendingFolder[];
	/** Latest structured sync progress, if a sync is or recently was running. */
	progress: SyncProgress | null;
};

/** A folder held out of sync until the user approves it. */
export type PendingFolder = {
	path: string;
	fileCountAtLeast: number;
	dirCountAtLeast?: number;
	discoveredAt: number;
};

/** One top-level entry hidden by the workspace .gitignore (Settings → Cloud Sync). */
export type GitignoredTopRow = {
	/** Folder name, or "." for loose files in the root. */
	path: string;
	markdownCount: number;
	countIsLowerBound: boolean;
	/** Secrets / always-pruned folders: never sync, whatever is ticked. */
	alwaysExcluded: boolean;
	ticked: boolean;
};

export type CloudSyncGitignoredState = {
	rows: GitignoredTopRow[];
	skippedNotes: number;
};

/** Structured sync progress — `scan` is indeterminate (no total until the walk ends). */
export type SyncProgress = {
	phase: "scan" | "push" | "pull" | "assets" | "done";
	done: number;
	total: number | null;
	currentPath?: string;
};

/** Per-folder roll-up of a sync plan for the first-sync review dialog. */
export type SyncFolderSummary = {
	folder: string;
	fileCount: number;
	bytes: number;
	autoExcluded?: "gitignored" | "nested-repo" | "over-threshold";
};

/** Dry-run preview: the SAME plan the real sync will execute, plus greyed excluded rows with engine-emitted reasons. */
export type SyncPreview = {
	folders: SyncFolderSummary[];
	totalOps: number;
	toPush: number;
	toPull: number;
	conflicts: number;
};

/** Inputs the review dialog passes to prepare its plan-backed preview (password stored in the Keychain, remote record ensured, nothing started). */
export type PrepareSyncPreviewOptions = {
	workspaceName: string;
	deploymentUrl: string;
	password?: string;
};

export type EnableCloudSyncOptions = {
	workspaceName: string;
	deploymentUrl: string;
	/** The shared Cloud Sync password (R20). Required only the first time, or to rotate it; omit to reuse whatever is already in the Keychain. */
	password?: string;
	/** Folders the first-sync review dialog left unchecked — the initial exclusion list instead of the defaults. */
	excludedFolders?: string[];
};

/** First-sync review preview is always plan-backed (prepare step); no local-only estimator exists by design. */

/**
 * Tags an in-app save so `@mdly/doc-history` can cut a version alongside the
 * real write. Undefined by default so ordinary writes are unaffected.
 * `'external-write'` is deliberately excluded — that cause is reserved for
 * the active-file watcher hook.
 */
export type InAppHistoryCause =
	| "idle-session"
	| "manual"
	| "import"
	| "restore";

export type WriteFileTextOptions = {
	historyCause?: InAppHistoryCause;
};

export type HistoryRevisionAuthorKind = "human" | "agent" | "external";

export type HistoryRevisionAuthor = {
	kind: HistoryRevisionAuthorKind;
	id: string;
	label?: string;
};

/** Mirrors `@mdly/doc-history`'s `RevisionCause` (kept as a local literal union, matching this file's existing `InAppHistoryCause` convention, rather than importing the package into the renderer-facing IPC contract). */
export type HistoryRevisionCause =
	| "external-write"
	| "idle-session"
	| "manual"
	| "import"
	| "restore";

/** Mirrors `@mdly/doc-history`'s `Revision` shape (the "public, 7-field revision shape"). */
export type HistoryRevision = {
	id: string;
	hash: string;
	at: number;
	by: HistoryRevisionAuthor;
	cause: HistoryRevisionCause;
	bytes: number;
	prev: string | null;
};

export type ReadRevisionContentResult =
	| { status: "ok"; content: string }
	| { status: "unavailable" }
	| { status: "not-found" };

/** Mirrors `@mdly/workspace-kit`'s `CommentAuthor` (itself a local mirror of `@mdly/doc-comments`'s `CommentAuthor`, which is `HistoryRevisionAuthor`'s shape under a different name -- same kind/id/label triple). */
export type CommentAuthor = HistoryRevisionAuthor;

/** Mirrors `@mdly/workspace-kit`'s `TextAnchor` (rendered-text-space comment anchor). */
export type CommentTextAnchor = {
	from: number;
	to: number;
	quote: string;
	mode: "revision" | "quote";
	revisionId?: string;
	contextBefore?: string;
	contextAfter?: string;
};

export type CommentThreadEventKind =
	| "thread-opened"
	| "replied"
	| "resolved"
	| "reopened"
	| "deleted";

/** Mirrors `@mdly/workspace-kit`'s `CommentThreadEvent`. */
export type CommentThreadEvent = {
	id: string;
	kind: CommentThreadEventKind;
	by: CommentAuthor;
	text?: string;
	prev: string | null;
};

/** Mirrors `@mdly/workspace-kit`'s `CommentThread`. */
export type CommentThread = {
	id: string;
	opener: {
		id: string;
		by: CommentAuthor;
		anchor: CommentTextAnchor;
		text: string;
	};
	events: CommentThreadEvent[];
	state: "open" | "resolved" | "deleted";
};

/**
 * `desktop:comment-list-threads` folds `docId` resolution and the current
 * user's stable author identity into this response rather than exposing two
 * more IPC channels -- both are needed by the renderer before it can build a
 * `CommentOptions` object (its `docId`/`currentAuthor` fields aren't
 * promises).
 */
export type CommentThreadListResult = {
	docId: string;
	currentAuthor: CommentAuthor;
	threads: CommentThread[];
};

/** One note's threads in the Inbox. `path` is null when the note was deleted. Threads are the store's raw shape: `events` starts with the opener. */
export type CommentInboxDocument = {
	docId: string;
	path: string | null;
	relativePath: string | null;
	threads: (CommentThread & {
		anchorResolution?: {
			status: "anchored" | "orphaned" | "fallback-anchored";
		};
	})[];
};

export type CommentInboxListResult = {
	/** The viewer: author plus `aliases` (this Mac's id, the account's other device ids) for "is this mine". */
	currentAuthor: CommentAuthor & { aliases?: string[] };
	documents: CommentInboxDocument[];
};

/**
 * Slice 4 (agent access to comments). These mirror
 * `electron/agentToolContract.ts` -- the main process is the single source of
 * truth for the tool table, and the renderer only republishes it to WebMCP, so
 * these types exist to type that pass-through and must stay structurally
 * identical to the contract's.
 */
export type {
	ActionOutcome as PluginActionOutcome,
	PluginIconPair,
	ScreenEntry as PluginScreenEntry,
	ScreenOutcome as PluginScreenOutcome,
	ScreenRow as PluginScreenRow,
} from "@mdly/plugin-host";

export type AgentToolAnnotations = {
	readOnlyHint?: boolean;
	/** Mandatory on anything returning comment or document text -- that text is model-read and is a prompt-injection vector by construction. */
	untrustedContentHint?: boolean;
};

export type AgentToolDescriptor = {
	name: string;
	description: string;
	inputSchema: {
		type: "object";
		properties: Record<string, unknown>;
		required?: string[];
		additionalProperties?: boolean;
	};
	annotations: AgentToolAnnotations;
};

export type AgentToolResult = {
	content: Array<{ type: "text"; text: string }>;
	structuredContent?: Record<string, unknown>;
	isError?: boolean;
};

/**
 * `connectCommand` is the ready-to-paste `claude mcp add ...` line for the
 * loopback MCP server, folded in here so Settings never has to assemble a URL
 * and a bearer token itself. Null whenever the server is not listening.
 */
export type AgentAccessState = {
	enabled: boolean;
	mcpUrl: string | null;
	connectCommand: string | null;
};

/** Settings > Plugins: one installed plugin, as `listPluginSummaries` in the main process builds it. */
export type PluginSummary = {
	id: string;
	name: string;
	description: string | null;
	permissions: string[];
	enabled: boolean;
	/** Consent exists for an older manifest: the person must approve the new one. */
	manifestChanged: boolean;
	/** Why the manifest is ignored (invalid, id/folder mismatch); null when fine. */
	error: string | null;
	toolCount: number;
	screenTitles: string[];
	/** The plugin's own icon (vetted by the main process); null = generic. */
	icon: PluginIconPair | null;
	lastRun: {
		at: string;
		status: "ok" | "failed" | "timeout" | "skipped";
		event: string;
		durationMs: number;
		error: string | null;
	} | null;
};

export type PluginOpenPathResult =
	| { opened: "none" | "app" }
	| { opened: "editor"; path: string };

export type PluginActionRequest = {
	pluginId: string;
	screenId: string;
	level: "list" | "open";
	actionId: string;
	ids: string[];
	openId?: string;
};

export type DesktopApi = {
	platform: DesktopPlatform;
	homeDir: string;
	listDirectory(
		path: string,
		options?: DirectoryListingOptions,
	): Promise<DirectoryListing>;
	listHtmlAppFiles(
		workspacePath: string,
		glob: string,
	): Promise<HtmlAppFileEntry[]>;
	/**
	 * Maps each path to the tags in its front matter, omitting files with none.
	 * Reads only the head of each file; workspace discovery itself never opens
	 * files, so this is a separate, on-demand step (see ADR-0008).
	 */
	scanFrontMatterTags(paths: string[]): Promise<Record<string, string[]>>;
	/**
	 * Every supported front-matter property of each path, from an ~8 KB head
	 * read. Read-only; the document table's property columns are built from it.
	 */
	scanFrontMatterProperties(
		paths: string[],
		options?: FrontMatterPropertyScanOptions,
	): Promise<FrontMatterPropertyScan>;
	readWorkspaceConfig(workspacePath: string): Promise<WorkspaceConfig>;
	writeWorkspaceConfig(
		workspacePath: string,
		config: WorkspaceConfig,
	): Promise<void>;
	/** Field settings: raw `<workspace>/.hubble/schema.json`, null when absent. */
	readFieldSettings?(workspacePath: string): Promise<string | null>;
	/** Saved views: strict read of `<workspace>/.hubble/views.json` (never error → empty). */
	/** Reads `<workspace>/.hubble/theme.json` and watches it for this window (replacing any earlier theme watch); changes arrive via `onWorkspaceThemeChanged`. */
	watchWorkspaceTheme?(workspacePath: string): Promise<WorkspaceThemeState>;
	/** Deletes the workspace theme file (app defaults). */
	resetWorkspaceTheme?(workspacePath: string): Promise<void>;
	readWorkspaceViews(workspacePath: string): Promise<ViewStoreReadResult>;
	/** Compare-and-swap write; `expected` null = the file must not exist yet. */
	writeWorkspaceViews(
		workspacePath: string,
		file: ViewsFile,
		expected: ViewStoreSnapshot | null,
	): Promise<ViewStoreWriteResult>;
	/** Backs a corrupt views.json up to `views.json.corrupt-<ts>`, then writes `file`. */
	resetCorruptWorkspaceViews(
		workspacePath: string,
		file: ViewsFile,
	): Promise<ViewStoreWriteResult>;
	/**
	 * Saved views R20: main asks before a window closes / the app quits; the
	 * window is held until `flush` settles (or main's timeout).
	 */
	onFlushPendingSaves?(flush: () => Promise<void>): Unsubscribe;
	/** Read-only: never starts or stops a watcher/subscription (R27, R29). */
	getCloudSyncState(workspacePath: string): Promise<CloudSyncWorkspaceState>;
	/** Turns Cloud Sync on for this workspace (R26/R27's opt-in half, R28). */
	enableCloudSync(
		workspacePath: string,
		options: EnableCloudSyncOptions,
	): Promise<CloudSyncWorkspaceState>;
	/** Turns Cloud Sync off for this workspace (R27) — never touches another workspace's config (R26). */
	/**
	 * Turns cloud sync off AND deletes this workspace's cloud copy (R36).
	 * `cloudCopyDeleted` is false when the delete could not be performed
	 * (offline, rotated password) -- the local switch is still off, but the
	 * copy is still in the cloud and a retry is pending, so the UI must not
	 * report it as removed.
	 */
	disableCloudSync(
		workspacePath: string,
	): Promise<{ cloudCopyDeleted: boolean }>;
	/**
	 * Replaces this workspace's never-synced exclusion list and restarts a
	 * running watcher so it takes effect at once. Bare names match at any
	 * depth; entries with a separator are anchored to the workspace root.
	 */
	setCloudSyncExcludedFolders(
		workspacePath: string,
		folders: string[],
	): Promise<CloudSyncWorkspaceState>;
	/** Settings → Files: this workspace's effective rules (legacy flag seeds a workspace with none). */
	getFilesScope(
		workspacePath: string,
		legacyShowIgnoredFiles: boolean,
	): Promise<WorkspaceFilesScopeState>;
	setFilesScope(workspacePath: string, scope: FilesScope): Promise<FilesScope>;
	saveFilesScopeDefaults(scope: FilesScope): Promise<FilesScope>;
	countFilesInScope(
		workspacePath: string,
		scope: FilesScope,
	): Promise<FilesScopeCounts>;
	/** Settings → Files: nested repos the workspace holds, for the "Sync docs" rows. */
	listNestedRepos(
		workspacePath: string,
		scope: FilesScope,
	): Promise<NestedRepoRow[]>;
	/** First-sync review preview — prepares (password, remote record, dormant config) then returns the SAME plan the real sync will execute. */
	getCloudSyncPreview(
		workspacePath: string,
		options: PrepareSyncPreviewOptions,
	): Promise<SyncPreview>;
	/** Settings → "Files hidden by .gitignore": gitignored top-level rows with Markdown counts. */
	getCloudSyncGitignored(
		workspacePath: string,
	): Promise<CloudSyncGitignoredState>;
	/** Saves the ticked gitignored folders ([] = Skip). */
	setCloudSyncGitignoredInclude(
		workspacePath: string,
		include: string[],
	): Promise<CloudSyncWorkspaceState>;
	/** Approves a pending folder: it syncs from now on. */
	approveCloudSyncPendingFolder(
		workspacePath: string,
		folderPath: string,
	): Promise<CloudSyncWorkspaceState>;
	/** Excludes a pending folder forever ("never ask again"). */
	excludeCloudSyncPendingFolder(
		workspacePath: string,
		folderPath: string,
	): Promise<CloudSyncWorkspaceState>;
	/** Live status updates for the D5 settings switch / status indicator (R29, R30), independent per workspace. Carries no counts — use onCloudSyncProgressChange for those. */
	onCloudSyncStatusChange(
		workspacePath: string,
		callback: (status: CloudSyncStatus, detail: string | null) => void,
	): Promise<Unsubscribe>;
	/** Live structured sync progress (indeterminate scan count-up, then a determinate bar). */
	onCloudSyncProgressChange(
		workspacePath: string,
		callback: (progress: SyncProgress) => void,
	): Promise<Unsubscribe>;
	readFileText(path: string): Promise<string>;
	writeFileText(
		path: string,
		content: string,
		options?: WriteFileTextOptions,
	): Promise<void>;
	/**
	 * Writes only if the file still holds exactly `expected` (strict UTF-8),
	 * atomically (temp file + rename). Never recreates a deleted file.
	 */
	writeFileTextIfUnchanged(
		path: string,
		expected: string,
		content: string,
		options?: WriteFileTextOptions,
	): Promise<
		{ ok: true } | { ok: false; reason: "missing" | "changed" | "not-utf8" }
	>;
	renameFile(fromPath: string, toPath: string): Promise<void>;
	renameSymlinkTarget(linkPath: string, nextName: string): Promise<void>;
	/** Read-only: never appends to the note's history log (R19). Returned oldest-first, in the log's own reconstructed `prev`-chain edit order — never re-sorted by `at` (R9); the UI reverses for its newest-first display (R8). */
	getRevisionHistory(path: string): Promise<HistoryRevision[]>;
	/** Read-only: never appends to the note's history log (R19). */
	readRevisionContent(
		path: string,
		revisionId: string,
	): Promise<ReadRevisionContentResult>;
	/** Read-only: never appends to the comment log. */
	listCommentThreads(path: string): Promise<CommentThreadListResult>;
	/** Inbox: every comment thread in a workspace (read-only, runs off the render path in main). */
	listCommentInbox(workspacePath: string): Promise<CommentInboxListResult>;
	/** Inbox incremental refresh: one note's threads; null when the path is outside every workspace. */
	getCommentInboxDocument(
		path: string,
		workspacePath?: string | null,
	): Promise<CommentInboxDocument | null>;
	openCommentThread(
		path: string,
		anchor: CommentTextAnchor,
		text: string,
	): Promise<void>;
	replyToCommentThread(
		path: string,
		threadId: string,
		text: string,
	): Promise<void>;
	resolveCommentThread(path: string, threadId: string): Promise<void>;
	reopenCommentThread(path: string, threadId: string): Promise<void>;
	deleteCommentThread(path: string, threadId: string): Promise<void>;
	/** Agent hook: the explicit "Send to agent" action (word diff vs what the agent last saw + new comments). */
	agentHookSendEdits(
		path: string,
		markdown: string,
	): Promise<AgentHookSendResult>;
	agentHookDecision(path: string, decision: AgentHookDecision): Promise<void>;
	agentHookRequestTool(
		path: string,
		request: AgentHookToolRequest,
	): Promise<void>;
	agentHookState(path: string): Promise<AgentHookState>;
	/** Folder/view watches in a workspace (MCP `watch_scope` + `mdly watch --folder/--view`). */
	agentScopeList(workspacePath: string): Promise<AgentScopeWatcher[]>;
	/** Stops an MCP scope watch; false when it is not one (a CLI watch stops in its pane). */
	agentScopeRemove(workspacePath: string, id: string): Promise<boolean>;
	/** View ids whose membership the renderer must publish. */
	agentScopeWatchedViews(workspacePath: string): Promise<string[]>;
	/** Every saved view's id + name; `paths` (absolute) only for watched views. */
	agentScopeSetViews(
		workspacePath: string,
		views: { id: string; name: string; paths?: string[] }[],
	): Promise<void>;
	/** Reports a note opening/closing in this window (for `mdly watch --open`). */
	agentHookDocOpen(path: string, open: boolean): Promise<void>;
	/** Writing tools ("the dot"): `.mdly/tools/*.md`, built-ins seeded when missing. */
	listWritingTools(path: string): Promise<WritingTool[]>;
	resetWritingTool(path: string, id: string): Promise<void>;
	runWritingTool(
		path: string,
		request: { toolId: string; text: string; requestId: string },
	): Promise<WritingToolRunResult>;
	/** Stops the running local-model tool (it resolves as `cancelled`). */
	cancelWritingTool(): Promise<void>;
	getWritingEngineStatus(): Promise<WritingEngineStatus>;
	/** Starts Apple's on-device model early (the editor opened). */
	prewarmWritingEngine(): Promise<WritingEngineStatus>;
	/** Slice 4: the agent tool table, defined once in the main process and republished by the WebMCP bridge. */
	listAgentTools(): Promise<AgentToolDescriptor[]>;
	callAgentTool(
		name: string,
		input: Record<string, unknown>,
	): Promise<AgentToolResult>;
	getAgentAccessState(): Promise<AgentAccessState>;
	setAgentAccessEnabled(enabled: boolean): Promise<AgentAccessState>;
	/** Plugins (theindie plugin spec): the host lives in the main process; consent is shared with File Views. */
	listPlugins(): Promise<PluginSummary[]>;
	setPluginEnabled(id: string, enabled: boolean): Promise<PluginSummary[]>;
	listPluginScreens(): Promise<PluginScreenEntry[]>;
	/** The last good rows of a screen level (no plugin run), or null: shown while `runPluginScreen` refreshes. */
	peekPluginScreen(
		pluginId: string,
		screenId: string,
		level: "list" | "open",
		rowId?: string,
	): Promise<PluginScreenData | null>;
	runPluginScreen(
		pluginId: string,
		screenId: string,
		level: "list" | "open",
		rowId?: string,
	): Promise<PluginScreenOutcome>;
	runPluginAction(request: PluginActionRequest): Promise<PluginActionOutcome>;
	/** Lets the editor pane read one markdown file a plugin row points at, for this session only. */
	grantPluginPreview(path: string): Promise<{ granted: boolean }>;
	openPluginPath(path: string): Promise<PluginOpenPathResult>;
	onPluginsChanged(callback: () => void): () => void;
	/** Tells the main process which note is open, so an agent tool can default its `path` to it and every read can report where the user's attention is. */
	setOpenDocumentPath(path: string | null): Promise<void>;
	/** Publishes what the human is looking at, for the `get_screen` agent tool. */
	setScreenSnapshot(snapshot: ScreenSnapshot): Promise<void>;
	pathExists(path: string): Promise<boolean>;
	persistPastedImage(
		input: PersistPastedImageInput,
	): Promise<PersistPastedImageOutput>;
	deleteFile(path: string, options?: { recursive?: boolean }): Promise<void>;
	readBinaryFile(path: string): Promise<number[]>;
	writeBinaryFile(path: string, bytes: number[]): Promise<void>;
	openFilePicker(options: {
		defaultPath?: string;
		filters?: { name: string; extensions: string[] }[];
	}): Promise<string | null>;
	openFolderPicker(): Promise<string | null>;
	createFolderPicker(): Promise<string | null>;
	saveMarkdownFilePicker(options: {
		defaultPath?: string;
	}): Promise<string | null>;
	watchPath(
		path: string,
		options: WatchOptions,
		callback: (paths: string[]) => void,
	): Promise<Unsubscribe>;
	openExternalUrl(url: string): Promise<void>;
	revealFile(path: string): Promise<void>;
	resolvePath(path: string): Promise<string>;
	realPath(path: string): Promise<string>;
	toAssetUrl(path: string): string;
	getLaunchFilePath(): Promise<string | null>;
	getLaunchWorkspacePath(): Promise<string | null>;
	/** Cold-start `mdly://open` link waiting for this renderer, if any. */
	takePendingDeepLink(): Promise<DeepLink | null>;
	onDeepLink(callback: (link: DeepLink) => void): Unsubscribe;
	/** A single-file window that just became a workspace window calls this so its saves record history again. */
	exitSingleFileMode(): Promise<void>;
	/**
	 * Read-only check: returns the innermost granted workspace root containing
	 * `path`, or `null` if the file sits outside every known workspace. Never
	 * touches disk or mints a `.mdly` sidecar.
	 */
	resolveWorkspaceRootForPath(path: string): Promise<string | null>;
	setMenuState(state: MenuState): Promise<void>;
	getUpdateState(): Promise<DesktopUpdateState>;
	getFullScreen(): Promise<boolean>;
	getNotionConnectionStatus(
		account?: string | null,
	): Promise<NotionConnectionStatus>;
	setNotionAccount(account: string): Promise<NotionConnectionStatus>;
	/**
	 * Sends the personal Editor/Heading font choices to the signed-in
	 * person's phone (never to teammates). Fire-and-forget: resolves with
	 * what happened, never rejects.
	 */
	syncPersonalFonts(choice: {
		editorFont: string;
		headingFont: string;
	}): Promise<string>;
	searchNotion(
		query: string,
		account?: string | null,
	): Promise<NotionSearchResult[]>;
	getNotionPageMarkdown(
		pageId: string,
		account?: string | null,
	): Promise<NotionPageMarkdown>;
	updateNotionPageMarkdown(
		pageId: string,
		markdown: string,
		account?: string | null,
		options?: NotionPageUpdateOptions,
	): Promise<NotionPageUpdate>;
	queryNotionDatabase(
		input: NotionDatabaseQueryInput,
	): Promise<NotionDatabaseQueryResult>;
	docImportConvert(filePath: string): Promise<DocImportResult>;
	docImportConvertUrl(url: string): Promise<DocImportResult>;
	docImportRetainSource(
		sourcePath: string,
		markdownFilePath: string,
		keep: boolean,
	): Promise<string | null>;
	docImportCheckConverter(): Promise<ConverterStatus>;
	checkForUpdates(): Promise<void>;
	installUpdate(): Promise<void>;
	openNewWindow(): Promise<void>;
	/** Closes the calling window (⌘W with no tab to close). */
	closeWindow?(): Promise<void>;
	/** This window opened a workspace (or a single file: null); returns its tabs. */
	tabsAttach?(workspace: string | null): Promise<TabsState>;
	/** Fire-and-forget: a tab action already applied to the renderer's mirror. */
	tabsDispatch?(action: TabAction, seq: number): void;
	/** Main's tab state for this window, after every action (see tabStore.ts). */
	onTabsState?(
		callback: (payload: {
			state: TabsState;
			ack: number | null;
			reveal: boolean;
		}) => void,
	): Unsubscribe;
	onMenuTab?(callback: (command: TabMenuCommand) => void): Unsubscribe;
	onOpenFile(callback: (path: string) => void): Unsubscribe;
	onUpdateStateChange(
		callback: (state: DesktopUpdateState) => void,
	): Unsubscribe;
	onMenuCreateMarkdownFile(callback: () => void): Unsubscribe;
	onMenuOpenFile(callback: () => void): Unsubscribe;
	onMenuOpenFolder(callback: () => void): Unsubscribe;
	onMenuOpenSettings(callback: () => void): Unsubscribe;
	onMenuImportDocument(callback: () => void): Unsubscribe;
	onMenuShowWorkspaceSwitcher(callback: () => void): Unsubscribe;
	onMenuSyncWorkspace(callback: () => void): Unsubscribe;
	onMenuGoBack(callback: () => void): Unsubscribe;
	onMenuGoForward(callback: () => void): Unsubscribe;
	onWindowFocus(callback: () => void): Unsubscribe;
	/** A sub-frame (iframe embed) failed to load, e.g. refused by X-Frame-Options. */
	onEmbedLoadFailed?(
		callback: (failure: {
			url: string;
			errorCode: number;
			errorDescription: string;
		}) => void,
	): Unsubscribe;
	onFullScreenChange(callback: (isFullScreen: boolean) => void): Unsubscribe;
	/** Slice 4: fires after an agent writes a comment, so the open editor refetches its threads live instead of on next load. */
	onCommentsChanged(callback: (path: string) => void): Unsubscribe;
	/** An agent proposed an edit on `path`. */
	onAgentHookChanged(callback: (path: string) => void): Unsubscribe;
	onAgentScopeChanged?(callback: () => void): Unsubscribe;
	/** An MCP tool changed `<workspace>/.hubble/views.json`; re-read that workspace's saved views. */
	onWorkspaceViewsChanged?(
		callback: (workspacePath: string) => void,
	): Unsubscribe;
	/**
	 * F3: an unexpected main-process fault was logged to crash-trace and the
	 * app kept running. The payload carries only a short line for the UI —
	 * the stack stays in the log.
	 */
	onWorkspaceThemeChanged?(
		callback: (state: WorkspaceThemeState) => void,
	): Unsubscribe;
	onMainProcessError(
		callback: (payload: MainProcessErrorNoticePayload) => void,
	): Unsubscribe;
};

export type AgentHookDecision = {
	/** Word changes of the suggestion the human accepted / rejected (some of each = partial). */
	accepted: number;
	rejected: number;
	proposalId?: string;
	source: "agent" | "tool";
	before?: string;
	after?: string;
	/** Why it was rejected without the human deciding (e.g. "ambiguous"). */
	reason?: string;
	message?: string;
};

export type AgentHookToolRequest = {
	requestId: string;
	tool: string;
	prompt: string;
	text: string;
};

export type AgentHookProposal = {
	proposalId: string;
	find: string;
	replace: string;
	occurrence?: number;
	note?: string;
	author?: string;
};

export type AgentHookState = {
	proposals: AgentHookProposal[];
	watchers: { id: string; name: string; machine: string }[];
	/** Who the bar names: the newest live watcher, else the last remembered agent covering the note. */
	agent?: AgentHookAgent | null;
	/** The human's comments/replies not yet sent to the agent. */
	pendingComments?: number;
};

export type AgentScopeWatcher = {
	id: string;
	name: string;
	machine: string;
	via: "mcp" | "cli";
	target: { kind: "folder"; path: string } | { kind: "view"; viewId: string };
};

export type AgentHookAgent = {
	id: string;
	name: string;
	machine: string;
	heartbeatAt: string;
	live: boolean;
};

export type AgentHookSendResult =
	| {
			status: "sent";
			changes: number;
			comments: number;
			webhook:
				| { status: "none" }
				| { status: "delivered"; httpStatus: number }
				| { status: "failed"; error: string };
			/** Who sees it now: watcher, the agent's pane, or nobody (see agentHookWiring `SendListener`). */
			listener?: "live" | "pane" | "none";
	  }
	| { status: "unchanged" };

export type WritingTool = {
	id: string;
	name: string;
	engine: "apple" | "agent";
	prompt: string;
	builtIn: boolean;
	filePath: string;
};

export type WritingEngineStatus = {
	state: "idle" | "loading" | "ready" | "unavailable" | "failed";
	/** Why the on-device model can't run (Apple Intelligence off, …). */
	reason?: string;
	error?: string;
};

export type WritingToolRunResult =
	| { status: "done"; text: string }
	/** `fallback`: a local tool went to the agent because the on-device model can't run (the reason). */
	| { status: "sent-to-agent"; fallback?: string }
	| { status: "cancelled" }
	| { status: "failed"; error: string; engine?: WritingEngineStatus };

/** Parsed `mdly://open?workspace=&path=&view=` (see electron/demoLaunch.ts). */
export type DeepLink = {
	workspace: string | null;
	path: string | null;
	view: string | null;
};

/** The validated workspace theme for one workspace (`src/lib/workspaceTheme.ts`). `css` is generated from validated values only. */
export interface WorkspaceThemeState {
	workspacePath: string;
	exists: boolean;
	css: string;
	applied: string[];
	adjusted: { key: string; from: string; to: string; reason: string }[];
	rejected: { key: string; reason: string }[];
}
