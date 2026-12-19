import { randomUUID } from "node:crypto";
import os from "node:os";
import { contextBridge, ipcRenderer } from "electron";
import type {
	CloudSyncStatus,
	DesktopApi,
	MainProcessErrorNoticePayload,
	SyncProgress,
	TabMenuCommand,
	WorkspaceThemeState,
} from "../src/desktopApi/types";

function subscribe<T extends unknown[]>(
	channel: string,
	callback: (...args: T) => void,
) {
	const listener = (_event: Electron.IpcRendererEvent, ...args: T) =>
		callback(...args);
	ipcRenderer.on(channel, listener);
	return () => ipcRenderer.removeListener(channel, listener);
}

let nextWatchId = 0;
let nextCloudSyncWatchId = 0;
// Each window runs its own preload context, so a bare incrementing counter
// restarts at 0 in every window — two windows' watchers would collide on
// the same id in the main process's shared watcher map. Scoping ids to this
// preload instance keeps them unique across all open windows.
const preloadInstanceId = randomUUID();

const desktopApi = {
	platform: process.platform,
	homeDir: os.homedir(),
	listDirectory: (path, options) =>
		ipcRenderer.invoke("desktop:list-directory", { path, options }),
	listHtmlAppFiles: (workspacePath, glob) =>
		ipcRenderer.invoke("desktop:html-app-list-files", { workspacePath, glob }),
	scanFrontMatterTags: (paths) =>
		ipcRenderer.invoke("desktop:scan-front-matter-tags", { paths }),
	scanFrontMatterProperties: (paths, options) =>
		ipcRenderer.invoke("desktop:scan-front-matter-properties", {
			paths,
			options,
		}),
	readWorkspaceConfig: (workspacePath) =>
		ipcRenderer.invoke("desktop:read-workspace-config", { workspacePath }),
	writeWorkspaceConfig: (workspacePath, config) =>
		ipcRenderer.invoke("desktop:write-workspace-config", {
			workspacePath,
			config,
		}),
	readFieldSettings: (workspacePath) =>
		ipcRenderer.invoke("desktop:field-settings-read", { workspacePath }),
	watchWorkspaceTheme: (workspacePath) =>
		ipcRenderer.invoke("desktop:workspace-theme-watch", { workspacePath }),
	resetWorkspaceTheme: (workspacePath) =>
		ipcRenderer.invoke("desktop:workspace-theme-reset", { workspacePath }),
	readWorkspaceViews: (workspacePath) =>
		ipcRenderer.invoke("desktop:views-read", { workspacePath }),
	writeWorkspaceViews: (workspacePath, file, expected) =>
		ipcRenderer.invoke("desktop:views-write", {
			workspacePath,
			file,
			expected,
		}),
	resetCorruptWorkspaceViews: (workspacePath, file) =>
		ipcRenderer.invoke("desktop:views-reset-corrupt", { workspacePath, file }),
	onFlushPendingSaves: (flush) =>
		subscribe("desktop:flush-pending-saves", (requestId: number) => {
			// Always answer, even on failure: main is holding the window open.
			void Promise.resolve()
				.then(flush)
				.catch(() => undefined)
				.then(() =>
					ipcRenderer.send("desktop:flush-pending-saves-done", requestId),
				);
		}),
	getCloudSyncState: (workspacePath) =>
		ipcRenderer.invoke("desktop:cloud-sync-get-state", { workspacePath }),
	enableCloudSync: (workspacePath, options) =>
		ipcRenderer.invoke("desktop:cloud-sync-enable", {
			workspacePath,
			...options,
		}),
	disableCloudSync: (workspacePath) =>
		ipcRenderer.invoke("desktop:cloud-sync-disable", { workspacePath }),
	getFilesScope: (workspacePath, legacyShowIgnoredFiles) =>
		ipcRenderer.invoke("desktop:files-scope-get", {
			workspacePath,
			legacyShowIgnoredFiles,
		}),
	setFilesScope: (workspacePath, scope) =>
		ipcRenderer.invoke("desktop:files-scope-set", { workspacePath, scope }),
	saveFilesScopeDefaults: (scope) =>
		ipcRenderer.invoke("desktop:files-scope-save-defaults", { scope }),
	countFilesInScope: (workspacePath, scope) =>
		ipcRenderer.invoke("desktop:files-scope-count", { workspacePath, scope }),
	listNestedRepos: (workspacePath, scope) =>
		ipcRenderer.invoke("desktop:files-scope-nested-repos", {
			workspacePath,
			scope,
		}),
	setCloudSyncExcludedFolders: (workspacePath, folders) =>
		ipcRenderer.invoke("desktop:cloud-sync-set-excluded-folders", {
			workspacePath,
			folders,
		}),
	getCloudSyncPreview: (workspacePath, options) =>
		ipcRenderer.invoke("desktop:cloud-sync-prepare-preview", {
			workspacePath,
			...options,
		}),
	getCloudSyncGitignored: (workspacePath) =>
		ipcRenderer.invoke("desktop:cloud-sync-gitignored", { workspacePath }),
	setCloudSyncGitignoredInclude: (workspacePath, include) =>
		ipcRenderer.invoke("desktop:cloud-sync-set-gitignored-include", {
			workspacePath,
			include,
		}),
	approveCloudSyncPendingFolder: (workspacePath, folderPath) =>
		ipcRenderer.invoke("desktop:cloud-sync-approve-pending", {
			workspacePath,
			folderPath,
		}),
	excludeCloudSyncPendingFolder: (workspacePath, folderPath) =>
		ipcRenderer.invoke("desktop:cloud-sync-exclude-pending", {
			workspacePath,
			folderPath,
		}),
	onCloudSyncStatusChange: async (workspacePath, callback) => {
		const watchId = `${preloadInstanceId}:${++nextCloudSyncWatchId}`;
		const unsubscribeEvents = subscribe(
			`desktop:cloud-sync-status:${watchId}`,
			(state: { status: CloudSyncStatus; detail: string | null }) =>
				callback(state.status, state.detail),
		);
		await ipcRenderer.invoke("desktop:cloud-sync-watch-status", {
			watchId,
			workspacePath,
		});
		return () => {
			unsubscribeEvents();
			void ipcRenderer.invoke("desktop:cloud-sync-unwatch-status", {
				watchId,
			});
		};
	},
	onCloudSyncProgressChange: async (workspacePath, callback) => {
		const watchId = `${preloadInstanceId}:${++nextCloudSyncWatchId}`;
		const unsubscribeEvents = subscribe(
			`desktop:cloud-sync-progress:${watchId}`,
			(progress: SyncProgress) => callback(progress),
		);
		await ipcRenderer.invoke("desktop:cloud-sync-watch-progress", {
			watchId,
			workspacePath,
		});
		return () => {
			unsubscribeEvents();
			void ipcRenderer.invoke("desktop:cloud-sync-unwatch-status", {
				watchId,
			});
		};
	},
	readFileText: (path) =>
		ipcRenderer.invoke("desktop:read-file-text", { path }),
	writeFileText: (path, content, options) =>
		ipcRenderer.invoke("desktop:write-file-text", {
			path,
			content,
			historyCause: options?.historyCause,
		}),
	writeFileTextIfUnchanged: (path, expected, content, options) =>
		ipcRenderer.invoke("desktop:write-file-text-if-unchanged", {
			path,
			expected,
			content,
			historyCause: options?.historyCause,
		}),
	renameFile: (fromPath, toPath) =>
		ipcRenderer.invoke("desktop:rename-file", { fromPath, toPath }),
	getRevisionHistory: (path) =>
		ipcRenderer.invoke("desktop:get-revision-history", { path }),
	readRevisionContent: (path, revisionId) =>
		ipcRenderer.invoke("desktop:read-revision-content", { path, revisionId }),
	listCommentThreads: (path) =>
		ipcRenderer.invoke("desktop:comment-list-threads", { path }),
	listCommentInbox: (workspacePath) =>
		ipcRenderer.invoke("desktop:comment-inbox-list", { workspacePath }),
	getCommentInboxDocument: (path, workspacePath) =>
		ipcRenderer.invoke("desktop:comment-inbox-document", {
			path,
			workspacePath,
		}),
	openCommentThread: (path, anchor, text) =>
		ipcRenderer.invoke("desktop:comment-open-thread", { path, anchor, text }),
	replyToCommentThread: (path, threadId, text) =>
		ipcRenderer.invoke("desktop:comment-reply", { path, threadId, text }),
	resolveCommentThread: (path, threadId) =>
		ipcRenderer.invoke("desktop:comment-resolve", { path, threadId }),
	reopenCommentThread: (path, threadId) =>
		ipcRenderer.invoke("desktop:comment-reopen", { path, threadId }),
	agentHookSendEdits: (path, markdown) =>
		ipcRenderer.invoke("desktop:agent-hook-send-edits", { path, markdown }),
	agentHookDecision: (path, decision) =>
		ipcRenderer.invoke("desktop:agent-hook-decision", { path, ...decision }),
	agentHookRequestTool: (path, request) =>
		ipcRenderer.invoke("desktop:agent-hook-request-tool", { path, ...request }),
	listWritingTools: (path) =>
		ipcRenderer.invoke("desktop:writing-tools-list", { path }),
	resetWritingTool: (path, id) =>
		ipcRenderer.invoke("desktop:writing-tools-reset", { path, id }),
	runWritingTool: (path, request) =>
		ipcRenderer.invoke("desktop:writing-tools-run", { path, ...request }),
	cancelWritingTool: () => ipcRenderer.invoke("desktop:writing-tools-cancel"),
	getWritingEngineStatus: () =>
		ipcRenderer.invoke("desktop:writing-engine-status"),
	prewarmWritingEngine: () =>
		ipcRenderer.invoke("desktop:writing-engine-prewarm"),
	agentHookDocOpen: (path, open) =>
		ipcRenderer.invoke("desktop:agent-hook-doc-open", { path, open }),
	agentHookState: (path) =>
		ipcRenderer.invoke("desktop:agent-hook-state", { path }),
	agentScopeList: (workspacePath) =>
		ipcRenderer.invoke("desktop:agent-scope-list", { workspacePath }),
	agentScopeRemove: (workspacePath, id) =>
		ipcRenderer.invoke("desktop:agent-scope-remove", { workspacePath, id }),
	agentScopeWatchedViews: (workspacePath) =>
		ipcRenderer.invoke("desktop:agent-scope-watched-views", { workspacePath }),
	agentScopeSetViews: (workspacePath, views) =>
		ipcRenderer.invoke("desktop:agent-scope-set-views", {
			workspacePath,
			views,
		}),
	deleteCommentThread: (path, threadId) =>
		ipcRenderer.invoke("desktop:comment-delete-thread", { path, threadId }),
	listAgentTools: () => ipcRenderer.invoke("desktop:agent-list-tools"),
	callAgentTool: (name, input) =>
		ipcRenderer.invoke("desktop:agent-call-tool", { name, input }),
	getAgentAccessState: () =>
		ipcRenderer.invoke("desktop:agent-get-access-state"),
	setAgentAccessEnabled: (enabled) =>
		ipcRenderer.invoke("desktop:agent-set-access-enabled", { enabled }),
	listPlugins: () => ipcRenderer.invoke("desktop:plugins-list"),
	setPluginEnabled: (id, enabled) =>
		ipcRenderer.invoke("desktop:plugins-set-enabled", { id, enabled }),
	listPluginScreens: () => ipcRenderer.invoke("desktop:plugin-screens"),
	peekPluginScreen: (pluginId, screenId, level, rowId) =>
		ipcRenderer.invoke("desktop:plugin-screen-peek", {
			pluginId,
			screenId,
			level,
			rowId,
		}),
	runPluginScreen: (pluginId, screenId, level, rowId) =>
		ipcRenderer.invoke("desktop:plugin-screen-run", {
			pluginId,
			screenId,
			level,
			rowId,
		}),
	runPluginAction: (request) =>
		ipcRenderer.invoke("desktop:plugin-action-run", request),
	grantPluginPreview: (path) =>
		ipcRenderer.invoke("desktop:plugin-grant-preview", { path }),
	openPluginPath: (path) =>
		ipcRenderer.invoke("desktop:plugin-open-path", { path }),
	onPluginsChanged: (callback) =>
		subscribe("desktop:plugins-changed", () => callback()),
	setOpenDocumentPath: (path) =>
		ipcRenderer.invoke("desktop:set-open-document", { path }),
	setScreenSnapshot: (snapshot) =>
		ipcRenderer.invoke("desktop:set-screen-snapshot", snapshot),
	renameSymlinkTarget: (linkPath, nextName) =>
		ipcRenderer.invoke("desktop:rename-symlink-target", {
			linkPath,
			nextName,
		}),
	pathExists: (path) => ipcRenderer.invoke("desktop:path-exists", { path }),
	persistPastedImage: (input) =>
		ipcRenderer.invoke("desktop:persist-pasted-image", input),
	deleteFile: (path, options) =>
		ipcRenderer.invoke("desktop:delete-file", { path, options }),
	readBinaryFile: (path) =>
		ipcRenderer.invoke("desktop:read-binary-file", { path }),
	writeBinaryFile: (path, bytes) =>
		ipcRenderer.invoke("desktop:write-binary-file", { path, bytes }),
	openFilePicker: (options) =>
		ipcRenderer.invoke("desktop:open-file-picker", options),
	openFolderPicker: () => ipcRenderer.invoke("desktop:open-folder-picker"),
	createFolderPicker: () => ipcRenderer.invoke("desktop:create-folder-picker"),
	saveMarkdownFilePicker: (options) =>
		ipcRenderer.invoke("desktop:save-markdown-file-picker", options),
	watchPath: async (path, options, callback) => {
		const watchId = `${preloadInstanceId}:${++nextWatchId}`;
		const unsubscribeEvents = subscribe(
			`desktop:watch-path:${watchId}`,
			(paths: string[]) => callback(paths),
		);
		await ipcRenderer.invoke("desktop:watch-path", { watchId, path, options });
		return () => {
			unsubscribeEvents();
			void ipcRenderer.invoke("desktop:unwatch-path", { watchId });
		};
	},
	openExternalUrl: (url) =>
		ipcRenderer.invoke("desktop:open-external-url", { url }),
	revealFile: (path) => ipcRenderer.invoke("desktop:reveal-file", { path }),
	resolvePath: (path) => ipcRenderer.invoke("desktop:resolve-path", { path }),
	realPath: (path) => ipcRenderer.invoke("desktop:real-path", { path }),
	toAssetUrl: (path) =>
		`hubble-asset://local/?path=${encodeURIComponent(path)}`,
	getLaunchFilePath: () => ipcRenderer.invoke("desktop:get-launch-file-path"),
	getLaunchWorkspacePath: () =>
		ipcRenderer.invoke("desktop:get-launch-workspace-path"),
	takePendingDeepLink: () =>
		ipcRenderer.invoke("desktop:take-pending-deep-link"),
	onDeepLink: (callback) => subscribe("desktop:deep-link", callback),
	exitSingleFileMode: () => ipcRenderer.invoke("desktop:exit-single-file-mode"),
	resolveWorkspaceRootForPath: (path) =>
		ipcRenderer.invoke("desktop:resolve-workspace-root-for-path", { path }),
	setMenuState: (state) => ipcRenderer.invoke("desktop:set-menu-state", state),
	getUpdateState: () => ipcRenderer.invoke("desktop:get-update-state"),
	getFullScreen: () => ipcRenderer.invoke("desktop:get-fullscreen"),
	getNotionConnectionStatus: (account) =>
		ipcRenderer.invoke("desktop:notion-connection-status", { account }),
	syncPersonalFonts: (choice) =>
		ipcRenderer.invoke("desktop:sync-personal-fonts", choice),
	setNotionAccount: (account) =>
		ipcRenderer.invoke("desktop:notion-set-account", { account }),
	searchNotion: (query, account) =>
		ipcRenderer.invoke("desktop:notion-search", { query, account }),
	getNotionPageMarkdown: (pageId, account) =>
		ipcRenderer.invoke("desktop:notion-page-markdown", { pageId, account }),
	updateNotionPageMarkdown: (pageId, markdown, account, options) =>
		ipcRenderer.invoke("desktop:notion-update-page-markdown", {
			pageId,
			markdown,
			account,
			options,
		}),
	queryNotionDatabase: (input) =>
		ipcRenderer.invoke("desktop:notion-query-database", input),
	docImportConvert: (filePath) =>
		ipcRenderer.invoke("desktop:doc-import-convert", { filePath }),
	docImportConvertUrl: (url) =>
		ipcRenderer.invoke("desktop:doc-import-convert-url", { url }),
	docImportRetainSource: (sourcePath, markdownFilePath, keep) =>
		ipcRenderer.invoke("desktop:doc-import-retain-source", {
			sourcePath,
			markdownFilePath,
			keep,
		}),
	docImportCheckConverter: () =>
		ipcRenderer.invoke("desktop:doc-import-check-converter"),
	checkForUpdates: () => ipcRenderer.invoke("desktop:check-for-updates"),
	installUpdate: () => ipcRenderer.invoke("desktop:install-update"),
	openNewWindow: () => ipcRenderer.invoke("desktop:new-window"),
	closeWindow: () => ipcRenderer.invoke("desktop:close-window"),
	tabsAttach: (workspace) =>
		ipcRenderer.invoke("desktop:tabs-attach", { workspace }),
	tabsDispatch: (action, seq) =>
		ipcRenderer.send("desktop:tabs-dispatch", { action, seq }),
	onTabsState: (callback) => subscribe("desktop:tabs-state", callback),
	onMenuTab: (callback) =>
		subscribe("desktop:menu-tab", (command: TabMenuCommand) =>
			callback(command),
		),
	onOpenFile: (callback) =>
		subscribe("desktop:open-file", (path: string) => callback(path)),
	onUpdateStateChange: (callback) =>
		subscribe("desktop:update-state", callback),
	onMenuCreateMarkdownFile: (callback) =>
		subscribe("desktop:menu-create-markdown-file", callback),
	onMenuOpenFile: (callback) => subscribe("desktop:menu-open-file", callback),
	onMenuOpenFolder: (callback) =>
		subscribe("desktop:menu-open-folder", callback),
	onMenuOpenSettings: (callback) =>
		subscribe("desktop:menu-open-settings", callback),
	onMenuImportDocument: (callback) =>
		subscribe("desktop:menu-import-document", callback),
	onMenuShowWorkspaceSwitcher: (callback) =>
		subscribe("desktop:menu-show-workspace-switcher", callback),
	onMenuSyncWorkspace: (callback) =>
		subscribe("desktop:menu-sync-workspace", callback),
	onMenuGoBack: (callback) => subscribe("desktop:menu-go-back", callback),
	onMenuGoForward: (callback) => subscribe("desktop:menu-go-forward", callback),
	onWindowFocus: (callback) => subscribe("desktop:window-focus", callback),
	onEmbedLoadFailed: (callback) =>
		subscribe("desktop:embed-load-failed", callback),
	onFullScreenChange: (callback) =>
		subscribe("desktop:fullscreen-change", (isFullScreen: boolean) =>
			callback(isFullScreen),
		),
	onCommentsChanged: (callback) =>
		subscribe("desktop:comments-changed", (path: string) => callback(path)),
	onAgentHookChanged: (callback) =>
		subscribe("desktop:agent-hook-changed", (path: string) => callback(path)),
	onAgentScopeChanged: (callback) =>
		subscribe("desktop:agent-scope-changed", () => callback()),
	onWorkspaceViewsChanged: (callback) =>
		subscribe("desktop:workspace-views-changed", (workspacePath: string) =>
			callback(workspacePath),
		),
	onWorkspaceThemeChanged: (callback) =>
		subscribe(
			"desktop:workspace-theme-changed",
			(payload: WorkspaceThemeState) => callback(payload),
		),
	onMainProcessError: (callback) =>
		subscribe(
			"desktop:main-process-error",
			(payload: MainProcessErrorNoticePayload) => callback(payload),
		),
} satisfies DesktopApi;

contextBridge.exposeInMainWorld("desktopApi", desktopApi);

// Diagnostic-only bridge for the renderer storm detector (background OOM crash
// investigation). Gated by the same kill switch as the crash tracer: when
// disabled, the bridge is absent and the renderer detector no-ops entirely.
if (process.env.HUBBLE_DESKTOP_DISABLE_CRASH_TRACE !== "1") {
	contextBridge.exposeInMainWorld("hubbleDiagnostics", {
		reportStorm: (payload: Record<string, unknown>) =>
			ipcRenderer.send("desktop:renderer-storm", payload),
	});
}
