import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import hubbleRuntime from "@hubble.md/runtime/global.js?raw";
import htmlAppTheme from "@hubble.md/runtime/html-app-theme.css?raw";
import { listLiveSubscribers } from "@mdly/agent-hook";
import {
	addMyAliases,
	getMe,
	getMySettings,
	putMySettings,
} from "@mdly/cloudflare-client";
import {
	createMacKeychainCredentialStore,
	SHARED_CLOUD_SYNC_ACCOUNT,
} from "@mdly/cloudflare-client/keychain";
import {
	installFirstPartyPlugins,
	PluginHost,
	resolvePluginIcon,
} from "@mdly/plugin-host";
import { parseFilesScope } from "@mdly/workspace-kit/file-discovery";
import tailwindRuntime from "@tailwindcss/browser?raw";
import alpineRuntime from "alpinejs/dist/cdn.min.js?raw";
import chokidar, { type FSWatcher } from "chokidar";
import {
	app,
	BrowserWindow,
	dialog,
	ipcMain,
	Menu,
	nativeTheme,
	protocol,
	screen,
	session,
	shell,
	webContents,
} from "electron";
import ignore from "ignore";
import { z } from "zod/v4";
import {
	type ScreenSnapshot,
	sanitizeScreenSnapshot,
} from "../src/agent/screenSnapshot";
import type {
	DesktopUpdateState,
	DirectoryListing,
	FrontMatterPropertyScanOptions,
	WorkspaceConfig,
	WorkspaceThemeState,
} from "../src/desktopApi/types";
import {
	hasDocumentExtension,
	hasMarkdownExtension,
	markdownAssetFolderPath,
	withMarkdownExtension,
} from "../src/lib/filePath";
import { WINDOW_MIN_WIDTH, windowWidthWithFloor } from "../src/lib/navLayout";
import { themeToCss } from "../src/lib/workspaceTheme";
import { EMPTY_TABS, newTabId, tabUrl } from "../src/tabs/tabModel";
import { type AccountIdentity, createAccountIdentity } from "./accountIdentity";
import {
	readAgentAccessEnabled,
	readOrCreateAgentAccessToken,
	writeAgentAccessEnabled,
} from "./agentAccess";
import {
	agentForDoc,
	createOpenDocsTracker,
	emitDecision,
	emitHookEvent,
	listPendingProposals,
	type OpenDocsTracker,
	pendingComments,
	resolveHookTarget,
	sendEditsToAgent,
} from "./agentHookWiring";
import type { AgentTabsBridge, AgentTabWindow } from "./agentTabTools";
import { type AgentToolContext, toDescriptor } from "./agentToolContract";
import { AGENT_TOOLS } from "./agentTools";
import {
	approvePendingFolder,
	type CloudSyncWiringDeps,
	disableCloudSyncForWorkspace,
	enableCloudSyncForWorkspace,
	excludePendingFolder,
	onCloudSyncProgressChange,
	onCloudSyncStatusChange,
	prepareCloudSyncPreview,
	readCloudSyncGitignored,
	readCloudSyncWorkspaceState,
	readRawWorkspaceConfigFile,
	restartCloudSyncWatcher,
	resumeCloudSyncForGrantedRoots,
	retryPendingCloudSyncDeletions,
	setCloudSyncExcludedFolders,
	setCloudSyncGitignoredInclude,
	stopAllCloudSync,
} from "./cloudSyncWiring";
import { inboxDocumentForPath, listInboxDocuments } from "./commentInbox";
import {
	deleteCommentThreadForPath,
	listCommentThreadsForPath,
	openCommentThreadForPath,
	reopenCommentThreadForPath,
	replyToCommentThreadForPath,
	resolveCommentThreadForPath,
} from "./comments";
import { compareAndSwapWriteFile } from "./compareAndSwapWrite";
import { recordCrashTraceEvent, startCrashTrace } from "./crashTrace";
import {
	type DeepLink,
	firstDeepLinkArg,
	parseDeepLink,
	parseDemoLaunch,
} from "./demoLaunch";
import {
	createSelfWriteEchoTracker,
	getHistoryStoreForWorkspace,
	type InAppHistoryCause,
	loadOrCreateActorId,
	recordDeleteHistory,
	recordExternalWriteHistory,
	recordInAppWriteHistory,
	recordRenameHistory,
	resolveHistoryWorkspaceRoot,
	toWorkspaceRelativePath,
} from "./docHistoryWiring";
import {
	acquireDocSource,
	checkConverterStatus,
	convertDocFile,
} from "./docImport";
import { ensureLoginShellPathMerged } from "./externalCommand";
import { collectDocumentFiles } from "./fileDiscovery";
import {
	appListingOptions,
	countFilesInScope,
	listNestedReposInScope,
	loadFilesScopeDefaults,
	readWorkspaceFilesScope,
	saveFilesScopeDefaults,
	writeWorkspaceFilesScope,
} from "./filesScopeWiring";
import {
	createFlushBeforeClose,
	FLUSH_DONE_CHANNEL,
	FLUSH_REQUEST_CHANNEL,
} from "./flushBeforeClose";
import { scanFrontMatterProperties } from "./frontMatterProperties";
import { scanFrontMatterTags } from "./frontMatterTags";
import { installMainProcessErrorHandlers } from "./mainProcessErrors";
import {
	agentMcpConnectCommand,
	type RunningAgentMcpServer,
	startAgentMcpServer,
} from "./mcpServer";
import { installNavigationGuards } from "./navigationGuard";
import {
	getNotionConnectionStatus,
	getNotionPageMarkdown,
	queryNotionDatabase,
	searchNotion,
	setNotionAccount,
	updateNotionPageMarkdown,
} from "./notion";
import {
	createPersonalFontsSync,
	type PersonalFontsSync,
} from "./personalFontsSync";
import {
	createAgentToolSource,
	PLUGIN_APP_NAME,
	resolveFirstPartyPluginsDir,
} from "./pluginHostWiring";
import {
	isMarkdownPath,
	notifyPropertyChanges,
	readFieldSettingsFile,
} from "./propertyChangeWiring";
import { deliverPulledComments } from "./pulledComments";
import {
	createScopeWatchService,
	type DeliverResult,
	type ScopeWatchService,
} from "./scopeWatchWiring";
import { createTabHost } from "./tabHost";
import { detectLanguage } from "./textLanguage";
import { readPackageMetadata, resolveUpdateGate } from "./updateGate";
import {
	deleteThemeFile,
	readWorkspaceTheme,
	themeFilePath,
} from "./workspaceThemeFile";
import { createWorkspaceViewStore } from "./workspaceViewsFile";
import {
	createAppleEngine,
	createWritingEngineHost,
	helperPath,
	runChunked,
	unavailableMessage,
} from "./writingEngine";
import {
	buildToolPrompt,
	finishToolOutput,
	listWritingTools,
	resetWritingTool,
} from "./writingTools";
import {
	loadZoomFactor,
	resetWindowZoom,
	setTrafficLightInset,
	stepWindowZoom,
	trafficLightPositionForZoom,
	zoomStep,
} from "./zoom";

type HtmlAppFileEntry = {
	name: string;
	path: string;
	modified_at: number;
	size: number;
};

type MenuState = {
	hasWorkspace: boolean;
};

type IgnoreRule = {
	dir: string;
	matcher: ReturnType<typeof ignore>;
};

type HtmlAppAsset = {
	name: string;
	source: string;
};

type WindowState = {
	width: number;
	height: number;
	x?: number;
	y?: number;
	isMaximized?: boolean;
	isFullScreen?: boolean;
};

type WindowBounds = {
	x: number;
	y: number;
	width: number;
	height: number;
};

const isDev = !app.isPackaged || process.env.HUBBLE_DESKTOP_FORCE_DEV === "1";

// electron-updater is loaded lazily and only behind the updateGate switch
// (supportsAutoUpdates), so builds without the stamp never import it. It stays
// external to the main bundle (see electron.vite.config.ts) and is resolved from
// app.asar/node_modules, where electron-builder packs it as a production
// dependency; scripts/check-updater-bundle.mjs verifies that on release builds.
async function loadAutoUpdater(): Promise<
	import("electron-updater").AppUpdater
> {
	const electronUpdater = (await import("electron-updater")).default;
	return electronUpdater.autoUpdater;
}
const devAppName = isDev ? process.env.HUBBLE_DESKTOP_DEV_APP_NAME : undefined;
const appName = devAppName ?? "mdly";
const debugPort = process.env.HUBBLE_DESKTOP_DEBUG_PORT ?? "9222";

// Home URL of the packaged renderer. Served from the privileged `app://` scheme
// (registered above) so the page has a real tuple origin and a secure context,
// instead of file://'s opaque "null" origin.
const rendererAppUrl = "app://mdly/index.html";
// Directory the packaged renderer build is copied to inside the app bundle.
// __dirname is out/main at runtime, so the renderer lives one level up.
const rendererDir = path.join(__dirname, "../renderer");
const updateFeedUrl = process.env.HUBBLE_DESKTOP_UPDATE_URL;
// Updates run only in the Developer-ID signed DMG build (stamped at build time
// by scripts/release-dmg.sh); see updateGate.ts. Everything else stays off.
const updateGate = resolveUpdateGate({
	isPackaged: !isDev,
	isMas: process.mas === true,
	packageMetadata: readPackageMetadata(app.getAppPath()),
});
const supportsAutoUpdates = updateGate.supported;
const devHttpCacheSizeBytes = 10 * 1024 * 1024;
// Check every 4 hours after the initial packaged-app update check.
const updateCheckIntervalMs = 4 * 60 * 60 * 1000;

app.setName(appName);
// Demo recording launch options (marketing/demo/shoot.sh in the parent repo).
const demoLaunch = parseDemoLaunch(process.argv.slice(1), process.env);
if (devAppName) {
	app.setPath("userData", path.join(app.getPath("appData"), devAppName));
} else if (demoLaunch.demo) {
	// Isolated profile: no account, recent workspaces or grants from the
	// owner's real profile can appear in a recording. Set before the
	// single-instance lock, so a demo instance runs beside the daily app.
	app.setPath("userData", path.join(app.getPath("appData"), "mdly Demo"));
}

if (isDev && process.env.HUBBLE_DESKTOP_ENABLE_CDP === "1") {
	app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
	app.commandLine.appendSwitch("remote-debugging-port", debugPort);
}
if (isDev) {
	app.commandLine.appendSwitch(
		"disk-cache-size",
		String(devHttpCacheSizeBytes),
	);
}

let mainWindow: BrowserWindow | null = null;
/** Set once a quit starts, so a window closed after its R20 flush resumes the quit. */
let isQuitting = false;
let nextFlushRequestId = 0;

/** Asks one window's renderer to save pending edits; resolves on its answer. */
function requestRendererFlush(window: BrowserWindow): Promise<void> {
	if (window.isDestroyed() || window.webContents.isCrashed()) {
		return Promise.resolve();
	}
	const requestId = ++nextFlushRequestId;
	return new Promise<void>((resolve) => {
		const listener = (event: Electron.IpcMainEvent, replyId: unknown) => {
			if (event.sender !== window.webContents || replyId !== requestId) return;
			ipcMain.removeListener(FLUSH_DONE_CHANNEL, listener);
			resolve();
		};
		ipcMain.on(FLUSH_DONE_CHANNEL, listener);
		window.once("closed", () =>
			ipcMain.removeListener(FLUSH_DONE_CHANNEL, listener),
		);
		window.webContents.send(FLUSH_REQUEST_CHANNEL, requestId);
	});
}
let saveWindowStateTimer: ReturnType<typeof setTimeout> | null = null;
let pendingOpenPath: string | null = firstExistingFileArg(
	process.argv.slice(1),
);
// Per-window launch files: a window opened for a specific file pulls its own
// path via `desktop:get-launch-file-path`, so rapid double-opens never lose
// or cross files through the single global `pendingOpenPath` slot.
const windowLaunchPaths = new Map<number, string>();
// Windows born for a specific file (strict single-file mode). Their saves
// and external-edit sightings must never mint a `.mdly` sidecar next to the
// opened file, so history recording is skipped for these senders.
const singleFileWindowIds = new Set<number>();
const launchWorkspacePath =
	isDev && process.env.HUBBLE_DESKTOP_DEV_WORKSPACE
		? resolvePath(process.env.HUBBLE_DESKTOP_DEV_WORKSPACE)
		: null;
let menuState: MenuState = { hasWorkspace: false };
let updateState: DesktopUpdateState = {
	isSupported: supportsAutoUpdates,
	status: "idle",
	currentVersion: app.getVersion(),
	availableVersion: null,
	progressPercent: null,
	message: updateGate.message,
	lastCheckedAt: null,
};
const watchers = new Map<string, FSWatcher>();
const cloudSyncStatusUnsubscribers = new Map<string, () => void>();
const grantedFiles = new Set<string>();
/** Files a plugin screen previews in its editor pane: readable this session only, never persisted to grants.json. */
const previewGrantedFiles = new Set<string>();
const grantedRoots = new Set<string>();
let grantsLoaded = false;
const historyEchoTracker = createSelfWriteEchoTracker();
let actorIdPromise: Promise<string> | null = null;

// Cloud Sync (Stage 4, R19-R30): one shared Keychain-backed credential store
// (R20) for the app's whole lifetime, and a deps factory that always reuses
// THIS process's `grantedRoots`/`historyEchoTracker` singletons — never a
// second `SelfWriteEchoTracker` instance — so a cloud pull is recorded in the
// exact same tracker the active-file watcher already checks (R21).
const cloudSyncKeychain = createMacKeychainCredentialStore();
function cloudSyncDeps(): CloudSyncWiringDeps {
	return {
		echoTracker: historyEchoTracker,
		grantedRoots,
		keychain: cloudSyncKeychain,
		// Same existing channel the agent comment path already uses — the
		// document view listens on it, so no preload/renderer changes.
		notifyCommentsChanged: (absoluteFilePath: string) =>
			broadcastToRenderers("desktop:comments-changed", absoluteFilePath),
		// A teammate's review change from the phone/web wakes the agent the
		// same way an in-app board move does (attributed to that person).
		notifyPulledComments: (absolutePath, comments) =>
			deliverPulledComments(hookTarget(absolutePath), comments, {
				onActivity: (p, kind, actor) =>
					scopeWatches().onActivity(p, kind, actor),
			}),
		notifyPulledNoteChanged: ({ absolutePath, before, after, person }) =>
			notifyHumanPropertyChanges(absolutePath, before, after, person),
	};
}

const IN_APP_HISTORY_CAUSES = new Set<InAppHistoryCause>([
	"idle-session",
	"manual",
	"import",
	"restore",
]);

function isInAppHistoryCause(value: unknown): value is InAppHistoryCause {
	return (
		typeof value === "string" &&
		IN_APP_HISTORY_CAUSES.has(value as InAppHistoryCause)
	);
}

/** Loaded once per process and cached — persisted next to `grants.json`. */
function getActorId(): Promise<string> {
	if (!actorIdPromise) {
		actorIdPromise = loadOrCreateActorId(app.getPath("userData"));
	}
	return actorIdPromise;
}

let accountIdentity: AccountIdentity | null = null;
function getAccountIdentity(): AccountIdentity {
	accountIdentity ??= createAccountIdentity({
		userDataDir: app.getPath("userData"),
		getMe: (cred) =>
			getMe({
				baseUrl: cred.baseUrl,
				auth: { kind: "bearer", token: cred.token },
			}),
		addAliases: (cred, aliases) =>
			addMyAliases(
				{ baseUrl: cred.baseUrl, auth: { kind: "bearer", token: cred.token } },
				aliases,
			),
	});
	return accountIdentity;
}

/**
 * Author for new comments: the sync account when signed in (accountIdentity.ts),
 * else this machine's actor id labelled with the OS login name.
 */
async function getHumanAuthor() {
	return getAccountIdentity().author(
		await getActorId(),
		os.userInfo().username,
	);
}

/** "Is this mine" viewer for the Inbox: the author plus this device's id and the account's aliases. */
async function getCommentViewer() {
	return getAccountIdentity().viewer(
		await getActorId(),
		os.userInfo().username,
	);
}

/**
 * Re-reads the sync account (and registers this Mac's actor id as its alias)
 * from the first synced workspace among `roots`. No Keychain credential =
 * signed out. Offline keeps the cached account.
 */
async function refreshAccountIdentity(roots: Iterable<string>): Promise<void> {
	try {
		const token = await cloudSyncKeychain.getPassword(
			SHARED_CLOUD_SYNC_ACCOUNT,
		);
		let baseUrl: string | null = null;
		for (const root of roots) {
			const state = await readCloudSyncWorkspaceState(root);
			if (state.backgroundSync && state.deploymentUrl) {
				baseUrl = state.deploymentUrl;
				break;
			}
		}
		if (!token) {
			await getAccountIdentity().refresh(null, await getActorId());
			return;
		}
		if (!baseUrl) return;
		await getAccountIdentity().refresh({ baseUrl, token }, await getActorId());
	} catch (error) {
		console.error("[account-identity] refresh failed:", error);
	}
}

let personalFontsSync: PersonalFontsSync | null = null;
/**
 * Pushes this Mac's personal Editor/Heading font choices to the signed-in
 * person's settings (personalFontsSync.ts). Same credential source as the
 * account identity: the Keychain token + the first synced workspace's server.
 */
function getPersonalFontsSync(): PersonalFontsSync {
	personalFontsSync ??= createPersonalFontsSync({
		userDataDir: app.getPath("userData"),
		now: () => Date.now(),
		async getCredential() {
			const token = await cloudSyncKeychain.getPassword(
				SHARED_CLOUD_SYNC_ACCOUNT,
			);
			if (!token) return null;
			for (const root of grantedRoots) {
				const state = await readCloudSyncWorkspaceState(root);
				if (state.backgroundSync && state.deploymentUrl)
					return { baseUrl: state.deploymentUrl, token };
			}
			return null;
		},
		async getSettings(cred) {
			return getMySettings({
				baseUrl: cred.baseUrl,
				auth: { kind: "bearer", token: cred.token },
			});
		},
		async putSettings(cred, fonts) {
			await putMySettings(
				{ baseUrl: cred.baseUrl, auth: { kind: "bearer", token: cred.token } },
				fonts,
			);
		},
	});
	return personalFontsSync;
}

const ignoreConfigFiles = [".gitignore", ".ignore"];
const ignoredWorkspaceDirs = new Set([
	".dev-electron",
	".git",
	"dist",
	"node_modules",
]);
const workspaceConfigVersion = 1;
const workspaceConfigDir = ".hubble";
const workspaceConfigFile = "config.json";
const workspaceConfigSchema = z.object({
	version: z.literal(workspaceConfigVersion),
	pinnedNotes: z.array(
		z
			.string()
			.min(1)
			// Pin refs live inside the workspace config; reject absolute paths and
			// traversal so config edits cannot point pin state outside the workspace.
			.refine(
				(note) => !path.isAbsolute(note) && !note.split("/").includes(".."),
			),
	),
});
const defaultWindowState: WindowState = { width: 920, height: 720 };
// A window opened via "New Window" (Cmd+Shift+N) must not land exactly on
// top of an existing one — window position/size is persisted to a single
// shared file, so re-reading it for a second window would place it at the
// same spot as the first. Offset it from the window it was spawned from
// instead, like every desktop app's cascading-windows behavior.
const windowCascadeOffset = 32;
const windowStateSchema = z.object({
	// A11 deliberately does NOT raise this floor. A width below `WINDOW_MIN_WIDTH`
	// is a legal saved state from before the floor existed; failing the parse here
	// would discard the whole record — position and height with it — and reopen at
	// the default. `loadWindowState` raises only the width instead.
	width: z.number().int().min(640).max(4096),
	height: z.number().int().min(480).max(4096),
	x: z.number().int().optional(),
	y: z.number().int().optional(),
	isMaximized: z.boolean().optional(),
	isFullScreen: z.boolean().optional(),
});
const htmlAppHeadStyles = [
	{ name: "hubble-theme", source: htmlAppTheme },
] as const;
const htmlAppHeadScripts = [
	{ name: "hubble-runtime", source: hubbleRuntime },
	{ name: "tailwind-browser", source: tailwindRuntime },
] as const;
// Alpine's CDN build auto-starts immediately; inline scripts cannot use defer.
const htmlAppBodyEndScripts = [
	{ name: "alpine", source: alpineRuntime },
] as const;

function grantsPath(): string {
	return path.join(app.getPath("userData"), "grants.json");
}

function windowStatePath(): string {
	return path.join(app.getPath("userData"), "window-size.json");
}

function workspaceConfigPath(workspacePath: string): string {
	const root = assertGrantedRoot(workspacePath);
	return path.join(root, workspaceConfigDir, workspaceConfigFile);
}

function emptyWorkspaceConfig(): WorkspaceConfig {
	return { version: workspaceConfigVersion, pinnedNotes: [] };
}

function parseWorkspaceConfig(raw: string): WorkspaceConfig {
	try {
		return workspaceConfigSchema.parse(JSON.parse(raw));
	} catch {
		return emptyWorkspaceConfig();
	}
}

function normalizeWorkspaceConfig(input: WorkspaceConfig): WorkspaceConfig {
	const config = workspaceConfigSchema.safeParse(input);
	if (!config.success) return emptyWorkspaceConfig();
	return {
		version: workspaceConfigVersion,
		pinnedNotes: [...new Set(config.data.pinnedNotes)],
	};
}

async function loadGrants() {
	try {
		const raw = await fs.readFile(grantsPath(), "utf8");
		const parsed = JSON.parse(raw) as { files?: unknown; roots?: unknown };
		if (Array.isArray(parsed.files)) {
			for (const filePath of parsed.files) {
				if (typeof filePath === "string")
					grantedFiles.add(resolvePath(filePath));
			}
		}
		if (Array.isArray(parsed.roots)) {
			for (const rootPath of parsed.roots) {
				if (typeof rootPath === "string")
					grantedRoots.add(resolvePath(rootPath));
			}
		}
	} catch {
		// Missing or malformed grants just means the user must pick paths again.
	} finally {
		grantsLoaded = true;
	}
}

async function saveGrants() {
	if (!grantsLoaded) return;
	await fs.mkdir(path.dirname(grantsPath()), { recursive: true });
	await fs.writeFile(
		grantsPath(),
		JSON.stringify(
			{
				files: [...grantedFiles],
				roots: [...grantedRoots],
			},
			null,
			2,
		),
	);
}

async function loadWindowState(): Promise<WindowState> {
	try {
		const raw = await fs.readFile(windowStatePath(), "utf8");
		const parsed = windowStateSchema.safeParse(JSON.parse(raw));
		// A11: raise a pre-floor width to the floor and keep everything else. The
		// window is never painted too narrow, and nobody loses the position and
		// height they had. (EC-98)
		if (parsed.success)
			return resolveWindowState(withWindowWidthFloor(parsed.data));
	} catch {
		// Missing or malformed window state should not block launch.
	}
	return defaultWindowState;
}

function withWindowWidthFloor(state: WindowState): WindowState {
	const width = windowWidthWithFloor(state.width);
	return width === state.width ? state : { ...state, width };
}

function resolveWindowState(state: WindowState): WindowState {
	if (
		state.x === undefined ||
		state.y === undefined ||
		!isVisibleWindowBounds({
			x: state.x,
			y: state.y,
			width: state.width,
			height: state.height,
		})
	) {
		return {
			...clampWindowSize(state, screen.getPrimaryDisplay().workArea),
			isMaximized: state.isMaximized,
			isFullScreen: state.isFullScreen,
		};
	}
	const bounds = {
		x: state.x,
		y: state.y,
		width: state.width,
		height: state.height,
	};
	return {
		...state,
		...clampWindowBounds(bounds, screen.getDisplayMatching(bounds).workArea),
	};
}

function cascadeWindowState(from: BrowserWindow): WindowState {
	// getNormalBounds() reports the un-maximized/un-fullscreened bounds even
	// while the window is currently maximized or fullscreen, so a cascaded
	// window is always a normal, offset window rather than inheriting either
	// state from the window it was spawned from.
	const bounds = from.getNormalBounds();
	const offsetBounds: WindowBounds = {
		x: bounds.x + windowCascadeOffset,
		y: bounds.y + windowCascadeOffset,
		width: bounds.width,
		height: bounds.height,
	};
	return clampWindowBounds(
		offsetBounds,
		screen.getDisplayMatching(offsetBounds).workArea,
	);
}

function clampWindowSize(
	{ width, height }: Pick<WindowState, "width" | "height">,
	workArea: { width: number; height: number },
) {
	return {
		width: Math.min(width, workArea.width),
		height: Math.min(height, workArea.height),
	};
}

function clampWindowBounds(bounds: WindowBounds, workArea: WindowBounds) {
	const size = clampWindowSize(bounds, workArea);
	return {
		...size,
		x: Math.min(
			Math.max(bounds.x, workArea.x),
			workArea.x + workArea.width - size.width,
		),
		y: Math.min(
			Math.max(bounds.y, workArea.y),
			workArea.y + workArea.height - size.height,
		),
	};
}

function isVisibleWindowBounds(bounds: WindowBounds) {
	return screen.getAllDisplays().some(({ workArea }) => {
		const visibleWidth =
			Math.min(bounds.x + bounds.width, workArea.x + workArea.width) -
			Math.max(bounds.x, workArea.x);
		const visibleHeight =
			Math.min(bounds.y + bounds.height, workArea.y + workArea.height) -
			Math.max(bounds.y, workArea.y);
		return (
			visibleWidth >= Math.min(160, bounds.width) &&
			visibleHeight >= Math.min(120, bounds.height)
		);
	});
}

function saveWindowState(window: BrowserWindow) {
	// A forced demo size must never overwrite the remembered window size.
	if (demoLaunch.windowSize) return;
	if (window.isDestroyed() || window.isMinimized()) return;
	const bounds = window.getNormalBounds();
	const parsed = windowStateSchema.safeParse({
		...bounds,
		isMaximized: window.isMaximized(),
		isFullScreen: window.isFullScreen(),
	});
	if (!parsed.success) return;
	try {
		fsSync.mkdirSync(path.dirname(windowStatePath()), { recursive: true });
		fsSync.writeFileSync(
			windowStatePath(),
			JSON.stringify(parsed.data, null, 2),
		);
	} catch {
		// Best-effort window state should not interrupt resize or app shutdown.
	}
}

function queueSaveWindowState(window: BrowserWindow) {
	if (saveWindowStateTimer) clearTimeout(saveWindowStateTimer);
	saveWindowStateTimer = setTimeout(() => {
		saveWindowStateTimer = null;
		saveWindowState(window);
	}, 300);
}

function resolvePath(input: string): string {
	if (typeof input !== "string" || input.trim().length === 0) {
		throw new Error("Path is required");
	}
	if (input === "~") return app.getPath("home");
	if (input.startsWith("~/") || input.startsWith("~\\")) {
		return path.resolve(app.getPath("home"), input.slice(2));
	}
	return path.resolve(input);
}

function grantFile(filePath: string) {
	grantedFiles.add(resolvePath(filePath));
	void saveGrants();
}

function grantRoot(rootPath: string) {
	grantedRoots.add(resolvePath(rootPath));
	void saveGrants();
}

function grantFileWithParent(filePath: string) {
	const resolved = resolvePath(filePath);
	grantFile(resolved);
	grantRoot(path.dirname(resolved));
}

function isWithin(rootPath: string, candidatePath: string): boolean {
	const relative = path.relative(rootPath, candidatePath);
	return (
		relative === "" ||
		(!relative.startsWith("..") && !path.isAbsolute(relative))
	);
}

/**
 * Covers always-ignored workspace dirs in case Git ignores do not catch them.
 * Only segments below the workspace root count — if the workspace itself is
 * nested inside a folder like `.dev-electron`, that ancestor segment must not
 * cause every file in the workspace to be ignored.
 */
function isIgnoredWorkspacePath(candidatePath: string, root: string): boolean {
	const relative = path.relative(root, candidatePath);
	if (
		relative === "" ||
		relative.startsWith("..") ||
		path.isAbsolute(relative)
	) {
		return false;
	}
	return relative
		.split(/[\\/]+/)
		.some((segment) => ignoredWorkspaceDirs.has(segment));
}

function toIgnorePath(input: string): string {
	return input.split(path.sep).join("/");
}

function isIgnoredByRules(
	candidatePath: string,
	rules: IgnoreRule[],
	root: string,
) {
	if (isIgnoredWorkspacePath(candidatePath, root)) return true;

	let ignored = false;
	for (const { dir, matcher } of rules) {
		const relative = path.relative(dir, candidatePath);
		if (
			relative === "" ||
			relative.startsWith("..") ||
			path.isAbsolute(relative)
		)
			continue;
		const ignorePath = toIgnorePath(relative);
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

async function rulesForDir(dir: string, inherited: IgnoreRule[]) {
	const matcher = ignore();
	let hasRules = false;

	for (const fileName of ignoreConfigFiles) {
		try {
			matcher.add(await fs.readFile(path.join(dir, fileName), "utf8"));
			hasRules = true;
		} catch (error) {
			if (isMissingPathError(error)) continue;
			throw error;
		}
	}

	return hasRules ? [...inherited, { dir, matcher }] : inherited;
}

function assertGranted(input: string): string {
	const resolved = resolvePath(input);
	if (grantedFiles.has(resolved) || previewGrantedFiles.has(resolved))
		return resolved;
	for (const root of grantedRoots) {
		if (isWithin(root, resolved)) return resolved;
	}
	// Other spelling of a granted path (`/tmp/x` vs `/private/tmp/x`): compare
	// real paths; a path that doesn't exist yet is checked via its parent.
	const real = (p: string) => {
		try {
			return fsSync.realpathSync(p);
		} catch {
			try {
				return path.join(
					fsSync.realpathSync(path.dirname(p)),
					path.basename(p),
				);
			} catch {
				return p;
			}
		}
	};
	const realResolved = real(resolved);
	for (const file of grantedFiles) {
		if (real(file) === realResolved) return resolved;
	}
	for (const root of grantedRoots) {
		if (isWithin(real(root), realResolved)) return resolved;
	}
	throw new Error(`Path is outside granted scope: ${input}`);
}

function assertGrantedRoot(input: string): string {
	const resolved = assertGranted(input);
	grantRoot(resolved);
	return resolved;
}

async function pathExistsAsFile(input: string): Promise<boolean> {
	try {
		return (await fs.stat(input)).isFile();
	} catch {
		return false;
	}
}

async function pathExists(input: string): Promise<boolean> {
	try {
		await fs.stat(input);
		return true;
	} catch {
		return false;
	}
}

function firstExistingFileArg(args: string[]): string | null {
	for (const arg of args) {
		if (arg.startsWith("-")) continue;
		const resolved = path.resolve(arg);
		try {
			if (fsSync.statSync(resolved).isFile()) {
				grantFileWithParent(resolved);
				return resolved;
			}
		} catch {
			// Keep scanning.
		}
	}
	return null;
}

function sendToRenderer(channel: string, ...args: unknown[]) {
	mainWindow?.webContents.send(channel, ...args);
}

// Unlike sendToRenderer (targets one window, correct for menu actions the
// user just triggered in a specific window), app-wide notices have no single
// correct recipient once multiple windows exist — every open window needs to
// see an update banner, a crash notice, or a comment change.
/** A deep link not yet applied by a renderer (cold start), pulled on init. */
let pendingDeepLink: DeepLink | null = null;

/**
 * Applies `mdly://open?...`. A workspace must already be granted (the user
 * opened it once) unless this is an isolated demo profile — a link from a web
 * page must never grant itself access to an arbitrary folder.
 */
function handleDeepLink(raw: string) {
	const link = parseDeepLink(raw);
	if (!link) return;
	if (link.workspace) {
		const granted = [...grantedRoots].some((root) => root === link.workspace);
		if (!granted && !demoLaunch.demo) return;
		if (!granted) grantRoot(link.workspace);
	}
	const window = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
	if (!app.isReady() || !window || window.webContents.isLoading()) {
		pendingDeepLink = link;
		return;
	}
	window.webContents.send("desktop:deep-link", link);
	window.show();
	window.focus();
}

function broadcastToRenderers(channel: string, ...args: unknown[]) {
	for (const window of BrowserWindow.getAllWindows()) {
		window.webContents.send(channel, ...args);
	}
}

// --- Slice 4: agent access to document comments -------------------------
// Two transports publish the SAME tool table (`agentTools.ts`): the loopback
// MCP server below, and the renderer's WebMCP bridge via the
// `desktop:agent-*` channels. Everything they need from the running app is
// funnelled through one `AgentToolContext` so neither transport reaches into
// main-process state directly.

/** The note the human currently has open, pushed by the renderer. Lets a tool default its `path` to what the user is looking at, and lets every read tell the agent where the user's attention is. */
let agentOpenDocumentPath: string | null = null;
/** Every window's document tabs (`tabHost.ts`); the renderer mirrors its own. */
const tabHost = createTabHost({
	file: path.join(app.getPath("userData"), "tabs.json"),
	onChange: () => scheduleAppleScriptSnapshot(),
	send: (webContentsId, payload) => {
		const contents = webContents.fromId(webContentsId);
		if (contents && !contents.isDestroyed())
			contents.send("desktop:tabs-state", payload);
	},
});
/** Window ids, most recently focused first: AppleScript's `window 1` / `front window`. */
let windowFocusOrder: number[] = [];
function windowsFrontToBack(): BrowserWindow[] {
	const all = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
	const rank = (w: BrowserWindow) => {
		const at = windowFocusOrder.indexOf(w.id);
		return at < 0 ? Number.MAX_SAFE_INTEGER : at;
	};
	return all.sort((a, b) => rank(a) - rank(b));
}
/** Every window's tabs, front-most window first (agent `list_tabs`, AppleScript). */
function tabWindowsSnapshot(): AgentTabWindow[] {
	return windowsFrontToBack().map((window, at) => {
		const contentsId = window.webContents.id;
		const state = tabHost.get(contentsId) ?? EMPTY_TABS;
		const workspace = tabHost.workspaceOf(contentsId);
		const activeAt = state.tabs.findIndex((t) => t.id === state.activeId);
		return {
			index: at + 1,
			windowId: window.id,
			workspace,
			activeTabIndex: activeAt < 0 ? null : activeAt + 1,
			tabs: state.tabs.map((t, i) => ({
				index: i + 1,
				id: t.id,
				title: t.title,
				path: t.path,
				url: tabUrl(workspace, t.path),
				active: t.id === state.activeId,
				deleted: t.deleted === true,
			})),
		};
	});
}

// --- AppleScript (native/applescript-bridge) ---------------------------
// Optional: a missing/broken module only means no AppleScript, never a crash.

type AppleScriptBridge = {
	start(onCommand: (json: string) => void): void;
	setSnapshot(json: string): void;
};
let appleScriptBridge: AppleScriptBridge | null = null;
let appleScriptSnapshotQueued = false;

function scheduleAppleScriptSnapshot() {
	if (!appleScriptBridge || appleScriptSnapshotQueued) return;
	appleScriptSnapshotQueued = true;
	setImmediate(() => {
		appleScriptSnapshotQueued = false;
		pushAppleScriptSnapshot();
	});
}

function pushAppleScriptSnapshot() {
	if (!appleScriptBridge) return;
	const tabWindows = tabWindowsSnapshot();
	const windows = windowsFrontToBack().map((window) => {
		const info = tabWindows.find((w) => w.windowId === window.id);
		const b = window.getBounds();
		return {
			id: window.id,
			name: window.getTitle(),
			workspace: info?.workspace ?? "",
			bounds: [b.x, b.y, b.width, b.height],
			activeTabIndex: info?.activeTabIndex ?? 0,
			tabs: (info?.tabs ?? []).map((t) => ({
				id: t.id,
				title: t.title,
				url: t.url,
				path: t.path,
				deleted: t.deleted,
			})),
		};
	});
	try {
		appleScriptBridge.setSnapshot(
			JSON.stringify({ appName, version: app.getVersion(), windows }),
		);
	} catch (error) {
		console.error("AppleScript snapshot failed", error);
	}
}

function bringWindowFront(window: BrowserWindow) {
	if (window.isMinimized()) window.restore();
	window.show();
	window.focus();
	app.focus({ steal: true });
}

function handleAppleScriptCommand(json: string) {
	let command: Record<string, unknown>;
	try {
		command = JSON.parse(json);
	} catch {
		return;
	}
	const window =
		typeof command.windowId === "number"
			? BrowserWindow.fromId(command.windowId)
			: null;
	if (!window || window.isDestroyed()) return;
	const contentsId = window.webContents.id;
	if (command.type === "focusWindow") {
		bringWindowFront(window);
	} else if (
		command.type === "activateTab" &&
		typeof command.tabId === "string"
	) {
		tabHost.dispatch(contentsId, { type: "activate", id: command.tabId });
		bringWindowFront(window);
	} else if (command.type === "closeTab" && typeof command.tabId === "string") {
		tabHost.dispatch(contentsId, { type: "close", id: command.tabId });
	}
	scheduleAppleScriptSnapshot();
}

function startAppleScriptBridge() {
	if (process.platform !== "darwin") return;
	// Packaged: Contents/Resources. Dev (the .dev-electron wrapper counts as
	// "packaged" to Electron, so test both): the build output in the repo.
	const candidates = [
		path.join(process.resourcesPath, "applescript-bridge.node"),
		path.join(__dirname, "../../native/build/applescript_bridge.node"),
	];
	const file = candidates.find((candidate) => fsSync.existsSync(candidate));
	if (!file) {
		console.warn("AppleScript bridge not built; scripting is off");
		return;
	}
	try {
		const loaded = createRequire(__filename)(file) as AppleScriptBridge;
		loaded.start(handleAppleScriptCommand);
		appleScriptBridge = loaded;
		pushAppleScriptSnapshot();
	} catch (error) {
		appleScriptBridge = null;
		console.error("AppleScript bridge failed to load; scripting is off", error);
	}
}

const agentTabsBridge: AgentTabsBridge = {
	list: tabWindowsSnapshot,
	open(filePath, workspaceRoot, focus) {
		const windows = windowsFrontToBack();
		const at = windows.findIndex(
			(w) => tabHost.workspaceOf(w.webContents.id) === workspaceRoot,
		);
		if (at < 0) return null;
		const window = windows[at];
		const state = tabHost.dispatch(window.webContents.id, {
			type: "open",
			path: filePath,
			id: newTabId(),
			focus,
		});
		if (!state) return null;
		if (focus) {
			window.show();
			window.focus();
		}
		return {
			windowIndex: at + 1,
			tabIndex: state.tabs.findIndex((t) => t.path === filePath) + 1,
		};
	},
};

/** Latest "what the human sees" report from the renderer, for `get_screen`. */
let agentScreenSnapshot: ScreenSnapshot | null = null;
let agentMcpServer: RunningAgentMcpServer | null = null;

/** Workspace-theme watchers, one per window (webContents id). */
const themeWatches = new Map<number, FSWatcher>();
const themeWatchCleanup = new Set<number>();
async function stopThemeWatch(senderId: number) {
	const watcher = themeWatches.get(senderId);
	themeWatches.delete(senderId);
	await watcher?.close();
}
async function workspaceThemeState(root: string): Promise<WorkspaceThemeState> {
	const report = await readWorkspaceTheme(root);
	const exists = await fs
		.stat(themeFilePath(root))
		.then(() => true)
		.catch(() => false);
	return {
		workspacePath: root,
		exists,
		css: themeToCss(report.theme),
		applied: report.applied,
		adjusted: report.adjusted,
		rejected: report.rejected,
	};
}
/** The theindie plugin host: plugins' tools join the one tool table below, their screens show in the sidebar. */
const pluginHost = new PluginHost({
	app: PLUGIN_APP_NAME,
	// Last good screen rows survive a relaunch, so a plugin screen opens instantly.
	screenCacheDir: path.join(app.getPath("userData"), "plugin-screen-cache"),
});
/** Built-in tools plus the enabled plugins' tools, re-read per request (consent can change any time). */
const getAgentTools = createAgentToolSource(pluginHost, AGENT_TOOLS);
let agentAccessTokenPromise: Promise<string> | null = null;
/**
 * Resolved once at startup so `agentToolContext()` can stay synchronous —
 * `startAgentMcpServer` calls it per tool invocation and must not await.
 */
let agentActorId = "";

function getAgentAccessToken(): Promise<string> {
	if (!agentAccessTokenPromise) {
		agentAccessTokenPromise = readOrCreateAgentAccessToken(
			app.getPath("userData"),
		);
	}
	return agentAccessTokenPromise;
}

/**
 * Built fresh per invocation, never snapshotted: `grantedRoots` and the open
 * document both change while the server is running, and a stale context would
 * let a tool write outside the user's current grants.
 */
function agentToolContext(): AgentToolContext {
	return {
		grantedRoots,
		actorId: agentActorId,
		openDocumentPath: agentOpenDocumentPath,
		screen: agentScreenSnapshot,
		// This is what makes an agent's comment appear in the open panel live
		// rather than on the next incidental reload.
		notifyCommentsChanged: (absoluteFilePath: string) =>
			broadcastToRenderers("desktop:comments-changed", absoluteFilePath),
		// An agent-made saved view appears in the open app at once.
		notifyViewsChanged: (workspaceRoot: string) =>
			broadcastToRenderers("desktop:workspace-views-changed", workspaceRoot),
		notifySuggestionsChanged: (absoluteFilePath: string) =>
			broadcastToRenderers("desktop:agent-hook-changed", absoluteFilePath),
		appDataDir: app.getPath("userData"),
		tabs: agentTabsBridge,
		scopeWatches: scopeWatches(),
	};
}

// --- Agent hook ---------------------------------------------------------

/** A doc's event stream: its `.mdly` workspace, else the standalone store in app data. */
/** `herdr pane get <id>` succeeds only while that pane is open (herdr in ~/.local/bin). */
function herdrPaneExists(pane: string): Promise<boolean> {
	const bin = path.join(os.homedir(), ".local", "bin", "herdr");
	return new Promise((resolve) => {
		execFile(bin, ["pane", "get", pane], { timeout: 3_000 }, (error) =>
			resolve(!error),
		);
	});
}

function hookTarget(resolved: string) {
	return resolveHookTarget(resolved, grantedRoots, app.getPath("userData"));
}

/**
 * Types one line into an agent's herdr pane: local herdr, or `ssh <host>
 * herdr` (BatchMode, argv only, each remote arg single-quoted) when the pane
 * is on another machine. "gone" when the pane no longer exists.
 */
function typeIntoPane(
	agent: { herdrPaneId: string; sshHost?: string },
	line: string,
): Promise<DeliverResult> {
	const shq = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;
	const run = (args: string[]) =>
		new Promise<{ code: number | null }>((resolve) => {
			const done = (error: (Error & { code?: unknown }) | null) =>
				resolve({
					code: error ? (typeof error.code === "number" ? error.code : -1) : 0,
				});
			if (agent.sshHost)
				execFile(
					"ssh",
					[
						"-o",
						"BatchMode=yes",
						"-o",
						"ConnectTimeout=8",
						agent.sshHost,
						['"$HOME"/.local/bin/herdr', ...args.map(shq)].join(" "),
					],
					{ timeout: 15_000 },
					done,
				);
			else
				execFile(
					path.join(os.homedir(), ".local", "bin", "herdr"),
					args,
					{ timeout: 5_000 },
					done,
				);
		});
	return (async () => {
		const probe = await run(["pane", "get", agent.herdrPaneId]);
		// ssh exits 255 on a network failure: keep the watch, try next time.
		if (probe.code === 255 || probe.code === -1) return "failed";
		if (probe.code !== 0) return "gone";
		const sent = await run(["pane", "run", agent.herdrPaneId, line]);
		return sent.code === 0 ? "ok" : "failed";
	})();
}

let scopeWatchService: ScopeWatchService | null = null;
/** Folder/view watches; created on first use, ticks every second. */
function scopeWatches(): ScopeWatchService {
	if (scopeWatchService) return scopeWatchService;
	const service = createScopeWatchService({
		appDataDir: app.getPath("userData"),
		workspaces: () => grantedRoots,
		deliver: typeIntoPane,
		emitDocChanged: async (absolutePath, actor) => {
			await emitHookEvent(hookTarget(absolutePath), "doc.changed", "user", {
				by: actor?.kind ?? "human",
				...(actor ? { actorId: actor.id } : {}),
			});
		},
		changed: () => broadcastToRenderers("desktop:agent-scope-changed", null),
	});
	scopeWatchService = service;
	setInterval(() => {
		void service
			.tick()
			.catch((error) => console.error("[agent-hook] scope tick", error));
	}, 1_000).unref();
	return service;
}

/**
 * A human write changed a note: notify the agent of changes to notify-flagged
 * properties. Runs after the write, never blocks or fails it. Callers: the
 * renderer's write handlers (save / board move) and cloud sync pulling a note
 * the server attributed to a signed-in teammate (`person`). Agent tools write
 * files directly and never reach here.
 */
function notifyHumanPropertyChanges(
	resolved: string,
	before: string | null,
	after: string,
	person?: { id: string; name: string },
) {
	if (before !== after)
		void scopeWatches()
			.onActivity(resolved, "edit", {
				kind: "human",
				id: person?.id ?? "me",
			})
			.catch((error) => console.error("[agent-hook] scope edit", error));
	void notifyPropertyChanges({
		before,
		after,
		person,
		workspaceRoot: resolveHistoryWorkspaceRoot(resolved, grantedRoots),
		origin: "human",
		target: () => hookTarget(resolved),
		options: {
			appDataDir: app.getPath("userData"),
			openDocs: openDocsTracker().list(),
		},
	});
}

let openDocs: OpenDocsTracker | null = null;
const openDocOwners = new Set<number>();
function openDocsTracker(): OpenDocsTracker {
	openDocs ??= createOpenDocsTracker(app.getPath("userData"));
	return openDocs;
}

// --- Writing tools ("the dot") ------------------------------------------
// The one owner of the local engine (Apple's on-device model via the Swift
// helper): engine, run queue, cancel. Runs are serialized so a second click
// can't race the first.
const writingEngineHost = createWritingEngineHost({
	createEngine: () =>
		createAppleEngine({
			helperPath: helperPath(
				app.isPackaged ? process.resourcesPath : undefined,
				app.getAppPath(),
			),
		}),
});

/** What Settings > Plugins shows: every installed plugin with its consent state and last run. */
async function listPluginSummaries() {
	const [plugins, runs] = await Promise.all([
		pluginHost.list(),
		pluginHost.lastRuns(),
	]);
	const icons = await Promise.all(plugins.map((p) => resolvePluginIcon(p)));
	return plugins.map((plugin, index) => {
		const last = runs[plugin.id];
		return {
			icon: icons[index],
			id: plugin.id,
			name: plugin.manifest?.name ?? plugin.id,
			description: plugin.manifest?.description ?? null,
			permissions: plugin.manifest?.permissions ?? [],
			enabled: plugin.enabled,
			manifestChanged: plugin.manifestChanged,
			error: plugin.error ?? null,
			toolCount: plugin.manifest?.contributes?.tools?.length ?? 0,
			screenTitles: (plugin.manifest?.contributes?.sidebar ?? []).map(
				(screen) => screen.title,
			),
			lastRun: last
				? {
						at: last.at,
						status: last.status,
						event: last.event,
						durationMs: last.durationMs,
						error: last.error ?? null,
					}
				: null,
		};
	});
}

/** Launch: install/refresh the first-party plugins (same rules as File Views). Never blocks or fails startup. */
async function installFirstPartyPluginsAtLaunch(): Promise<void> {
	try {
		const dir = resolveFirstPartyPluginsDir({
			packaged: app.isPackaged,
			resourcesPath: process.resourcesPath,
			appPath: app.getAppPath(),
			env: process.env,
		});
		if (!dir) return;
		const report = await installFirstPartyPlugins(pluginHost, dir);
		for (const failure of report.failed) {
			console.error(`[plugins] ${failure.id}: ${failure.error}`);
		}
		if (report.changed.length > 0) {
			broadcastToRenderers("desktop:plugins-changed");
		}
	} catch (error) {
		console.error("[plugins] first-party install failed", error);
	}
}

async function isAgentAccessEnabled(): Promise<boolean> {
	return readAgentAccessEnabled(app.getPath("userData"));
}

/** Idempotent: safe to call on launch and again whenever the setting is turned back on. */
async function startAgentMcpServerIfEnabled(): Promise<void> {
	if (agentMcpServer) return;
	if (!(await isAgentAccessEnabled())) return;
	try {
		agentMcpServer = await startAgentMcpServer({
			tools: getAgentTools,
			getContext: agentToolContext,
			token: await getAgentAccessToken(),
			appVersion: app.getVersion(),
		});
		console.log(`[agent-mcp] listening on ${agentMcpServer.url}`);
		// `mdly mcp` (the stdio bridge used over ssh) reads the bound url here,
		// so a fallback port still works without opening anything new.
		await fs
			.writeFile(
				path.join(app.getPath("userData"), "agent-mcp-endpoint.json"),
				JSON.stringify({ url: agentMcpServer.url }),
			)
			.catch((error) => console.error("[agent-mcp] endpoint file", error));
	} catch (error) {
		// A busy port or a bad bind must never take the app down with it —
		// comments still work fully without the agent surface.
		console.error("[agent-mcp] failed to start", error);
		agentMcpServer = null;
	}
}

async function stopAgentMcpServer(): Promise<void> {
	const server = agentMcpServer;
	agentMcpServer = null;
	await server?.stop();
}

async function readAgentAccessState() {
	const enabled = await isAgentAccessEnabled();
	const mcpUrl = agentMcpServer?.url ?? null;
	if (!enabled || !mcpUrl) {
		return { enabled, mcpUrl: null, connectCommand: null };
	}
	const token = await getAgentAccessToken();
	return {
		enabled,
		mcpUrl,
		connectCommand: agentMcpConnectCommand(mcpUrl, token),
	};
}

function assetPathFromUrl(url: URL): string {
	const queryPath = url.searchParams.get("path");
	if (queryPath) return queryPath;
	const encodedPath = url.pathname.startsWith("/")
		? url.pathname.slice(1)
		: url.pathname;
	return decodeURIComponent(encodedPath);
}

function assetContentType(filePath: string): string {
	switch (path.extname(filePath).toLowerCase()) {
		case ".css":
			return "text/css; charset=utf-8";
		case ".html":
			return "text/html; charset=utf-8";
		case ".js":
		case ".mjs":
			return "text/javascript; charset=utf-8";
		case ".json":
			return "application/json; charset=utf-8";
		case ".svg":
			return "image/svg+xml";
		case ".jpg":
		case ".jpeg":
			return "image/jpeg";
		case ".png":
			return "image/png";
		case ".webp":
			return "image/webp";
		case ".woff":
			return "font/woff";
		case ".woff2":
			return "font/woff2";
		case ".ttf":
			return "font/ttf";
		case ".mp4":
			return "video/mp4";
		case ".ico":
			return "image/x-icon";
		case ".map":
			return "application/json; charset=utf-8";
		default:
			return "application/octet-stream";
	}
}

function scriptTag({ name, source }: HtmlAppAsset) {
	return `<script data-hubble-injected="${name}">\n${source}\n</script>`;
}

function styleTag({ name, source }: HtmlAppAsset) {
	return `<style data-hubble-injected="${name}" type="text/tailwindcss">\n${source}\n</style>`;
}

function insertBeforeCloseTag(html: string, tagName: string, content: string) {
	const closeIndex = html.search(new RegExp(`</${tagName}\\s*>`, "i"));
	if (closeIndex === -1) return `${html}${content}`;
	return `${html.slice(0, closeIndex)}${content}${html.slice(closeIndex)}`;
}

// Alpine directives appear as HTML attributes: x-*, @event="…", or :binding="…".
// The event/binding forms require `=` so CSS at-rules (@media, @font-face) and
// namespaced attributes inside inline <style>/<svg> don't trigger a false match.
const alpineDirectivePattern = /\sx-[a-z]|\s@[a-z-]+=|\s:[a-z-]+=/i;

function htmlUsesAlpine(html: string): boolean {
	return alpineDirectivePattern.test(html);
}

// The Tailwind browser compiler is only needed to compile utility classes or an
// inline `text/tailwindcss` block. Alpine can add classes at runtime, so keep
// the compiler whenever Alpine directives are present. Purely static HTML with
// no classes skips both heavy runtimes.
function htmlUsesTailwind(html: string): boolean {
	return (
		/type=["']text\/tailwindcss["']/i.test(html) ||
		/\sclass(?:Name)?=/i.test(html) ||
		htmlUsesAlpine(html)
	);
}

function injectHtmlAppRuntime(html: string): string {
	const wantsTailwind = htmlUsesTailwind(html);
	const wantsAlpine = htmlUsesAlpine(html);
	const headScriptAssets = htmlAppHeadScripts.filter(
		(asset) => asset.name !== "tailwind-browser" || wantsTailwind,
	);
	const bodyScriptAssets = htmlAppBodyEndScripts.filter(
		(asset) => asset.name !== "alpine" || wantsAlpine,
	);
	const headStyles = htmlAppHeadStyles.map(styleTag).join("\n");
	const headScripts = headScriptAssets.map(scriptTag).join("\n");
	const bodyEndScripts = bodyScriptAssets.map(scriptTag).join("\n");
	const headInjection = `\n${headStyles}\n${headScripts}\n`;
	const bodyEndInjection = bodyEndScripts ? `\n${bodyEndScripts}\n` : "";
	const withHead =
		html.search(/<\/head\s*>/i) === -1
			? `${headInjection}${html}`
			: insertBeforeCloseTag(html, "head", headInjection);
	return insertBeforeCloseTag(withHead, "body", bodyEndInjection);
}

function responseForAsset(filePath: string) {
	const contentType = assetContentType(filePath);
	const body = contentType.startsWith("text/html")
		? injectHtmlAppRuntime(fsSync.readFileSync(filePath, "utf8"))
		: fsSync.readFileSync(filePath);

	return new Response(body, {
		headers: {
			"cache-control": "no-store",
			"content-type": contentType,
		},
	});
}

function buildMenu() {
	const template: Electron.MenuItemConstructorOptions[] = [
		{
			label: "File",
			submenu: [
				{
					id: "new-window",
					label: "New Window",
					accelerator: "CmdOrCtrl+Shift+N",
					click: () => void createWindow(),
				},
				{
					id: "new-markdown-file",
					label: "New File",
					accelerator: "CmdOrCtrl+N",
					click: () => sendToRenderer("desktop:menu-create-markdown-file"),
				},
				{
					id: "new-workspace",
					label: "Add Folder...",
					accelerator: "CmdOrCtrl+Shift+A",
					click: () => sendToRenderer("desktop:menu-open-folder"),
				},
				{ type: "separator" },
				{
					id: "open",
					label: "Open...",
					accelerator: "CmdOrCtrl+O",
					click: () => sendToRenderer("desktop:menu-open-file"),
				},
				{
					id: "import-document",
					label: "Import Document...",
					enabled: menuState.hasWorkspace,
					click: () => sendToRenderer("desktop:menu-import-document"),
				},
				{
					id: "open-workspace",
					label: "Open Folder...",
					accelerator: "CmdOrCtrl+Shift+O",
					enabled: menuState.hasWorkspace,
					click: () => sendToRenderer("desktop:menu-show-workspace-switcher"),
				},
				{ type: "separator" },
				{
					id: "sync-workspace",
					label: "Sync Workspace",
					enabled: menuState.hasWorkspace,
					click: () => sendToRenderer("desktop:menu-sync-workspace"),
				},
				{ type: "separator" },
				{
					id: "new-tab",
					label: "New Tab...",
					accelerator: "CmdOrCtrl+T",
					enabled: menuState.hasWorkspace,
					click: () => sendToRenderer("desktop:menu-tab", "new"),
				},
				{
					id: "close-tab",
					label: "Close Tab",
					accelerator: "CmdOrCtrl+W",
					// The renderer closes the current tab, or the window when
					// there is none (list showing, single-file window).
					click: () => sendToRenderer("desktop:menu-tab", "close"),
				},
				{
					id: "reopen-closed-tab",
					label: "Reopen Closed Tab",
					accelerator: "CmdOrCtrl+Shift+T",
					click: () => sendToRenderer("desktop:menu-tab", "reopen"),
				},
				{ role: "close", accelerator: "CmdOrCtrl+Shift+W" },
			],
		},
		{
			label: "Edit",
			submenu: [
				{ role: "undo" },
				{ role: "redo" },
				{ type: "separator" },
				{ role: "cut" },
				{ role: "copy" },
				{ role: "paste" },
				{ role: "selectAll" },
				{ type: "separator" },
				{
					// The renderer owns ⌥⌘M (so it can skip other text fields);
					// the menu only shows it. Never ⌘M -- that is Minimize.
					id: "add-comment",
					label: "Add Comment",
					accelerator: "CmdOrCtrl+Alt+M",
					registerAccelerator: false,
					click: (_item, win) =>
						(win instanceof BrowserWindow ? win : mainWindow)?.webContents
							.executeJavaScript(
								'window.dispatchEvent(new CustomEvent("mdly:add-comment"))',
							)
							.catch(() => {}),
				},
			],
		},
		{
			label: "View",
			submenu: [
				{
					id: "zoom-in",
					label: "Zoom In",
					accelerator: "CmdOrCtrl+=",
					click: () => stepWindowZoom(mainWindow, zoomStep),
				},
				{
					id: "zoom-out",
					label: "Zoom Out",
					accelerator: "CmdOrCtrl+-",
					click: () => stepWindowZoom(mainWindow, -zoomStep),
				},
				{
					id: "reset-zoom",
					label: "Reset Zoom",
					accelerator: "CmdOrCtrl+0",
					click: () => resetWindowZoom(mainWindow),
				},
				...(isDev
					? ([
							{ type: "separator" },
							{ role: "reload" },
							{ role: "forceReload" },
							{ type: "separator" },
							{ role: "toggleDevTools" },
						] satisfies Electron.MenuItemConstructorOptions[])
					: []),
			],
		},
		{
			label: "Go",
			submenu: [
				{
					id: "go-back",
					label: "Back",
					accelerator: "CmdOrCtrl+[",
					click: () => sendToRenderer("desktop:menu-go-back"),
				},
				{
					id: "go-forward",
					label: "Forward",
					accelerator: "CmdOrCtrl+]",
					click: () => sendToRenderer("desktop:menu-go-forward"),
				},
				{ type: "separator" },
				{
					id: "next-tab",
					label: "Next Tab",
					accelerator: "Ctrl+Tab",
					click: () => sendToRenderer("desktop:menu-tab", "next"),
				},
				{
					id: "previous-tab",
					label: "Previous Tab",
					accelerator: "Ctrl+Shift+Tab",
					click: () => sendToRenderer("desktop:menu-tab", "previous"),
				},
			],
		},
	];

	if (process.platform === "darwin") {
		template.unshift({
			label: app.name,
			submenu: [
				{
					id: "settings",
					label: "Settings...",
					accelerator: "CmdOrCtrl+,",
					click: () => sendToRenderer("desktop:menu-open-settings"),
				},
				{ type: "separator" },
				{
					id: "check-for-updates",
					label: "Check for Updates...",
					click: () => sendToRenderer("desktop:menu-open-settings"),
				},
				{ type: "separator" },
				{ role: "services" },
				{ type: "separator" },
				{ role: "hide" },
				{ role: "hideOthers" },
				{ role: "unhide" },
				{ type: "separator" },
				{ role: "quit" },
			],
		});
	}

	Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function syncUpdateState(nextState: DesktopUpdateState) {
	updateState = nextState;
	buildMenu();
	broadcastToRenderers("desktop:update-state", updateState);
}

function patchUpdateState(patch: Partial<DesktopUpdateState>) {
	syncUpdateState({
		...updateState,
		...patch,
	});
}

async function checkForUpdates() {
	if (!supportsAutoUpdates) {
		patchUpdateState({
			status: "idle",
			message: updateGate.message,
		});
		return;
	}
	if (
		updateState.status === "checking" ||
		updateState.status === "downloading" ||
		updateState.status === "ready"
	) {
		return;
	}
	patchUpdateState({
		status: "checking",
		progressPercent: null,
		message: null,
	});
	try {
		const autoUpdater = await loadAutoUpdater();
		await autoUpdater.checkForUpdates();
	} catch (error) {
		patchUpdateState({
			status: "error",
			message: error instanceof Error ? error.message : String(error),
			lastCheckedAt: Date.now(),
		});
	}
}

async function configureAutoUpdates() {
	if (!supportsAutoUpdates) return;
	const autoUpdater = await loadAutoUpdater();
	if (updateFeedUrl) {
		autoUpdater.setFeedURL({
			provider: "generic",
			url: updateFeedUrl,
		});
	}
	// Only normal GitHub releases (never prereleases) on the default "latest"
	// channel; the install happens on quit or when the user clicks Restart,
	// never on its own.
	autoUpdater.autoDownload = true;
	autoUpdater.autoInstallOnAppQuit = true;
	autoUpdater.allowPrerelease = false;
	autoUpdater.allowDowngrade = false;
	console.info(
		`[updater] enabled, version ${app.getVersion()}, feed ${updateFeedUrl ?? "github tektrg/mdly (releases)"}`,
	);
	autoUpdater.on("checking-for-update", () => {
		console.info("[updater] checking for update");
	});
	autoUpdater.on("update-available", (info) => {
		console.info(`[updater] update available: ${info.version}`);
		patchUpdateState({
			status: "downloading",
			availableVersion: info.version ?? null,
			progressPercent: 0,
			message: "Downloading update...",
			lastCheckedAt: Date.now(),
		});
	});
	autoUpdater.on("update-not-available", () => {
		console.info("[updater] no update available");
		patchUpdateState({
			status: "up-to-date",
			availableVersion: null,
			progressPercent: null,
			message: "mdly is up to date.",
			lastCheckedAt: Date.now(),
		});
	});
	autoUpdater.on("download-progress", (progress) => {
		patchUpdateState({
			status: "downloading",
			progressPercent: progress.percent,
			message: "Downloading update...",
		});
	});
	autoUpdater.on("update-downloaded", (info) => {
		console.info(`[updater] update downloaded: ${info.version}`);
		patchUpdateState({
			status: "ready",
			availableVersion: info.version ?? updateState.availableVersion,
			progressPercent: 100,
			message: "Restart mdly to install the update.",
			lastCheckedAt: Date.now(),
		});
	});
	autoUpdater.on("error", (error) => {
		console.error("Auto-update error", error);
		patchUpdateState({
			status: "error",
			message: error.message,
			lastCheckedAt: Date.now(),
		});
	});

	void checkForUpdates();
	setInterval(() => {
		void checkForUpdates();
	}, updateCheckIntervalMs);
}

async function clearDevHttpCache() {
	if (!isDev) return;
	try {
		await session.defaultSession.clearCache();
	} catch (error) {
		console.warn("Failed to clear development HTTP cache", error);
	}
}

function extensionFromImage(
	bytes: Uint8Array,
	mimeType: string | null,
): string {
	const mime = mimeType?.trim().toLowerCase() ?? "";
	if (mime.includes("png")) return "png";
	if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
	if (mime.includes("webp")) return "webp";
	if (mime.includes("gif")) return "gif";
	if (mime.includes("bmp")) return "bmp";
	if (mime.includes("svg")) return "svg";

	if (
		bytes[0] === 0x89 &&
		bytes[1] === 0x50 &&
		bytes[2] === 0x4e &&
		bytes[3] === 0x47
	) {
		return "png";
	}
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return "jpg";
	}
	if (Buffer.from(bytes.subarray(0, 6)).toString() === "GIF87a") return "gif";
	if (Buffer.from(bytes.subarray(0, 6)).toString() === "GIF89a") return "gif";
	if (
		bytes.length >= 12 &&
		Buffer.from(bytes.subarray(0, 4)).toString() === "RIFF" &&
		Buffer.from(bytes.subarray(8, 12)).toString() === "WEBP"
	) {
		return "webp";
	}
	if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "bmp";
	return "png";
}

function fileAssetsDir(filePath: string): string {
	const assetsDir = markdownAssetFolderPath(filePath);
	if (!assetsDir) throw new Error(`Unable to resolve file name: ${filePath}`);
	return assetsDir;
}

async function collectWorkspaceFiles(
	root: string,
	dir: string,
	glob: string,
	out: HtmlAppFileEntry[],
	inheritedRules: IgnoreRule[] = [],
) {
	const rules = await rulesForDir(dir, inheritedRules);
	const entries = await fs.readdir(dir, { withFileTypes: true });
	for (const entry of entries) {
		const entryPath = path.join(dir, entry.name);
		if (isIgnoredByRules(entryPath, rules, root)) continue;
		const relativePath = path
			.relative(root, entryPath)
			.split(path.sep)
			.join("/");
		if (relativePath === ".hubble" || relativePath.startsWith(".hubble/"))
			continue;
		if (entry.isDirectory()) {
			await collectWorkspaceFiles(root, entryPath, glob, out, rules);
			continue;
		}
		if (!matchesGlob(relativePath, glob)) continue;
		const stat = await fs.stat(entryPath);
		out.push({
			name: entry.name,
			path: relativePath,
			modified_at: Math.floor(stat.mtimeMs / 1000),
			size: stat.size,
		});
	}
}

function matchesGlob(relativePath: string, glob: string): boolean {
	if (glob === "" || glob === "**" || glob === "**/*") return true;
	let source = "";
	for (let index = 0; index < glob.length; index += 1) {
		const char = glob[index];
		const next = glob[index + 1];
		const afterNext = glob[index + 2];
		if (char === "*" && next === "*" && afterNext === "/") {
			source += "(?:.*/)?";
			index += 2;
		} else if (char === "*" && next === "*") {
			source += ".*";
			index += 1;
		} else if (char === "*") {
			source += "[^/]*";
		} else {
			source += char.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
		}
	}
	return new RegExp(`^${source}$`).test(relativePath);
}

async function createWindow(openFilePath?: string) {
	const existingWindows = BrowserWindow.getAllWindows();
	const cascadeSource =
		existingWindows.length === 0
			? null
			: mainWindow && !mainWindow.isDestroyed()
				? mainWindow
				: existingWindows[existingWindows.length - 1];
	const windowState = cascadeSource
		? cascadeWindowState(cascadeSource)
		: await loadWindowState();
	const zoomFactor = loadZoomFactor();
	const window = new BrowserWindow({
		title: appName,
		...(windowState.x !== undefined && windowState.y !== undefined
			? { x: windowState.x, y: windowState.y }
			: {}),
		width: demoLaunch.windowSize?.width ?? windowState.width,
		height: demoLaunch.windowSize?.height ?? windowState.height,
		// A11: peek's 600px document floor (R13) can never be violated by
		// dragging the window narrower, because the window cannot get there.
		minWidth: WINDOW_MIN_WIDTH,
		show: false,
		titleBarStyle: "hidden",
		trafficLightPosition: trafficLightPositionForZoom(zoomFactor),
		webPreferences: {
			contextIsolation: true,
			nodeIntegration: false,
			preload: path.join(__dirname, "../preload/preload.js"),
			sandbox: false,
		},
	});
	const launchContentsId = window.webContents.id;
	if (openFilePath) windowLaunchPaths.set(launchContentsId, openFilePath);
	// Only claim the routing pointer if no window currently holds it (the
	// very first window, or all previous windows closed). A window opened
	// alongside an already-focused one must not steal menu/dialog routing
	// away from that window until it actually gains focus itself (below).
	if (!mainWindow) mainWindow = window;
	// Trace memory/crash telemetry to userData/logs so a background OOM leaves
	// a diagnosable record on disk (see crashTrace.ts).
	startCrashTrace(window);
	// macOS hides Writing Tools/AutoFill/Services from Electron's context menu
	// unless a menu is popped up with the originating frame attached.
	if (process.platform === "darwin") {
		const editMenu = Menu.buildFromTemplate([{ role: "editMenu" }]);
		window.webContents.on("context-menu", (_event, params) => {
			if (params.isEditable) {
				editMenu.popup({ window, frame: params.frame });
			}
		});
	}
	if (windowState.isFullScreen) {
		window.setFullScreen(true);
	} else if (windowState.isMaximized) {
		window.maximize();
	}
	// Apply persisted zoom while hidden so the first visible paint is already scaled.
	window.webContents.once("did-finish-load", async () => {
		window.webContents.setZoomFactor(zoomFactor);
		await setTrafficLightInset(window, zoomFactor);
		if (window.isDestroyed()) return;
		window.show();
	});
	window.webContents.on(
		"did-fail-load",
		(_event, errorCode, errorDescription, validatedUrl) => {
			console.error("Renderer failed to load", {
				errorCode,
				errorDescription,
				validatedUrl,
			});
		},
	);
	// Recover from renderer crashes (e.g. V8 SIGTRAP) by reloading instead of
	// leaving a permanently blank window. Back off if the renderer crash-loops.
	let consecutiveRendererCrashes = 0;
	let lastRendererCrashAt = 0;
	const rendererCrashWindowMs = 5000;
	const maxConsecutiveRendererCrashes = 3;
	window.webContents.on("render-process-gone", (_event, details) => {
		console.error("Renderer process gone", details);
		if (details.reason === "clean-exit" || window.isDestroyed()) return;
		const now = Date.now();
		consecutiveRendererCrashes =
			now - lastRendererCrashAt < rendererCrashWindowMs
				? consecutiveRendererCrashes + 1
				: 1;
		lastRendererCrashAt = now;
		if (consecutiveRendererCrashes > maxConsecutiveRendererCrashes) {
			console.error("Renderer crashed repeatedly; leaving window as-is", {
				consecutiveRendererCrashes,
			});
			return;
		}
		console.error("Reloading renderer after crash", {
			attempt: consecutiveRendererCrashes,
		});
		window.webContents.reload();
	});
	installNavigationGuards(window.webContents, (url) => shell.openExternal(url));
	window.webContents.on("unresponsive", () => {
		console.error("Renderer became unresponsive");
	});
	window.webContents.on(
		"console-message",
		(_event, level, message, line, sourceId) => {
			if (level < 2) return;
			console.error("Renderer console message", {
				level,
				message,
				line,
				sourceId,
			});
		},
	);

	window.on("focus", () => {
		// Multiple windows can be open at once (Cmd+Shift+N); menu clicks and
		// dialogs target whichever window was focused most recently, so keep
		// this pointer current instead of it staying pinned to whichever
		// window happened to be created last.
		mainWindow = window;
		windowFocusOrder = [
			window.id,
			...windowFocusOrder.filter((id) => id !== window.id),
		];
		scheduleAppleScriptSnapshot();
		window.webContents.send("desktop:window-focus");
	});
	// Sent straight to this window's own webContents (not via sendToRenderer,
	// which targets whichever window is currently focused) — a window's
	// fullscreen state is its own, not necessarily the frontmost window's.
	window.on("enter-full-screen", () =>
		window.webContents.send("desktop:fullscreen-change", true),
	);
	window.on("leave-full-screen", () =>
		window.webContents.send("desktop:fullscreen-change", false),
	);
	window.on("resize", () => queueSaveWindowState(window));
	window.on("move", () => queueSaveWindowState(window));
	window.on("page-title-updated", () => scheduleAppleScriptSnapshot());
	window.on("moved", () => scheduleAppleScriptSnapshot());
	window.on("resized", () => scheduleAppleScriptSnapshot());
	window.on("close", () => {
		if (saveWindowStateTimer) {
			clearTimeout(saveWindowStateTimer);
			saveWindowStateTimer = null;
		}
		saveWindowState(window);
	});
	// Saved views R20: hold the close until the renderer has written any
	// pending saved-views edit (to the workspace it was made in).
	window.on(
		"close",
		createFlushBeforeClose({
			requestFlush: () => requestRendererFlush(window),
			timeoutMs: 2000,
			close: () => {
				if (!window.isDestroyed()) window.close();
				if (isQuitting) app.quit();
			},
		}),
	);
	const windowId = window.id;
	window.on("closed", () => {
		tabHost.detach(launchContentsId);
		windowFocusOrder = windowFocusOrder.filter((id) => id !== windowId);
		windowLaunchPaths.delete(launchContentsId);
		singleFileWindowIds.delete(launchContentsId);
		if (mainWindow !== window) return;
		// Don't leave the routing pointer null while other windows remain
		// open — that would send the next menu click/dialog nowhere until
		// some window happens to receive a fresh focus event.
		const remaining = BrowserWindow.getAllWindows();
		mainWindow = remaining[remaining.length - 1] ?? null;
	});

	if (isDev && process.env.ELECTRON_RENDERER_URL) {
		await window.loadURL(process.env.ELECTRON_RENDERER_URL);
	} else {
		await window.loadURL(rendererAppUrl);
	}
}

function registerIpc() {
	ipcMain.handle("desktop:new-window", () => {
		void createWindow();
	});

	ipcMain.handle("desktop:tabs-attach", (event, payload) => {
		const workspace =
			typeof payload?.workspace === "string" && payload.workspace.length > 0
				? payload.workspace
				: null;
		return tabHost.attach(event.sender.id, workspace);
	});
	ipcMain.on("desktop:tabs-dispatch", (event, payload) => {
		const action = payload?.action;
		const seq = payload?.seq;
		if (!action || typeof action.type !== "string") return;
		if (typeof seq !== "number") return;
		tabHost.dispatch(event.sender.id, action, seq);
	});
	ipcMain.handle("desktop:close-window", (event) => {
		BrowserWindow.fromWebContents(event.sender)?.close();
	});

	// Diagnostic-only: renderer storm detector forwards abnormal file-list
	// store-write bursts (with the offending stack) into the crash-trace log.
	// Fire-and-forget so it never blocks the renderer mid-storm; recording
	// respects the crash-trace kill switch inside recordCrashTraceEvent.
	ipcMain.on("desktop:renderer-storm", (_event, payload: unknown) => {
		recordCrashTraceEvent(
			"renderer-storm",
			payload && typeof payload === "object"
				? (payload as Record<string, unknown>)
				: { payload },
		);
	});

	ipcMain.handle(
		"desktop:list-directory",
		async (
			_event,
			{ path: dirPath, options }: { path: string; options?: unknown },
		) => {
			const root = assertGrantedRoot(dirPath);
			const stat = await fs.stat(root);
			if (!stat.isDirectory()) throw new Error(`Not a directory: ${dirPath}`);
			const listing: DirectoryListing = { files: [], folders: [] };
			// The renderer's legacy "Show ignored files" flag only seeds
			// workspaces that have no Files settings yet (its migration).
			const legacyShowIgnoredFiles =
				typeof options === "object" &&
				options !== null &&
				"includeIgnoredWorkspaceFiles" in options &&
				options.includeIgnoredWorkspaceFiles === true;
			const { scope } = await readWorkspaceFilesScope(
				root,
				legacyShowIgnoredFiles,
			);
			await collectDocumentFiles(root, listing, appListingOptions(scope));
			return listing;
		},
	);

	// Same access boundary as reading a file directly -- a head scan can only
	// touch paths the renderer was already granted.
	const grantedScanPaths = (paths: unknown): string[] =>
		(Array.isArray(paths) ? paths : [])
			.map((candidate) => {
				try {
					return assertGranted(String(candidate));
				} catch {
					return null;
				}
			})
			.filter((path): path is string => path !== null);

	ipcMain.handle(
		"desktop:scan-front-matter-tags",
		async (_event, { paths }: { paths: string[] }) =>
			await scanFrontMatterTags(grantedScanPaths(paths)),
	);

	ipcMain.handle(
		"desktop:scan-front-matter-properties",
		async (
			_event,
			{
				paths,
				options,
			}: { paths: string[]; options?: FrontMatterPropertyScanOptions },
		) =>
			await scanFrontMatterProperties(grantedScanPaths(paths), {
				includeStats: options?.includeStats === true,
			}),
	);

	ipcMain.handle(
		"desktop:html-app-list-files",
		async (_event, { workspacePath, glob }) => {
			const root = assertGrantedRoot(workspacePath);
			const stat = await fs.stat(root);
			if (!stat.isDirectory())
				throw new Error(`Not a directory: ${workspacePath}`);
			const files: HtmlAppFileEntry[] = [];
			await collectWorkspaceFiles(root, root, String(glob ?? "**/*"), files);
			return files.sort((a, b) => a.path.localeCompare(b.path));
		},
	);

	ipcMain.handle(
		"desktop:read-workspace-config",
		async (_event, { workspacePath }) => {
			try {
				return parseWorkspaceConfig(
					await fs.readFile(workspaceConfigPath(workspacePath), "utf8"),
				);
			} catch (err) {
				if (
					err &&
					typeof err === "object" &&
					"code" in err &&
					err.code === "ENOENT"
				) {
					return emptyWorkspaceConfig();
				}
				throw err;
			}
		},
	);

	ipcMain.handle(
		"desktop:write-workspace-config",
		async (_event, { workspacePath, config }) => {
			const configPath = workspaceConfigPath(workspacePath);
			await fs.mkdir(path.dirname(configPath), { recursive: true });
			// Stage 4 finding: `.hubble/config.json` is shared with
			// `@hubble.md/sync`'s `cloudSync` field, but `normalizeWorkspaceConfig`
			// only knows about `version`/`pinnedNotes` and rebuilds the file from
			// scratch. Left alone, any pin/unpin write from the renderer would
			// silently erase Cloud Sync's config out from under it (breaking
			// R27's "survives quitting and relaunching"). Re-merge whatever
			// `cloudSync` value is already on disk before writing.
			const raw = await readRawWorkspaceConfigFile(workspacePath);
			const normalized = normalizeWorkspaceConfig(config);
			const merged = {
				...normalized,
				...(raw.cloudSync !== undefined ? { cloudSync: raw.cloudSync } : {}),
				...(raw.scope !== undefined ? { scope: raw.scope } : {}),
			};
			await fs.writeFile(configPath, `${JSON.stringify(merged, null, 2)}\n`);
			grantFile(configPath);
		},
	);

	// Workspace theme (`.hubble/theme.json`): one watch per window, on the
	// window's active workspace. Any add/change/unlink re-reads, validates and
	// pushes the generated CSS; agents (set_theme) or editors writing the file
	// restyle the app live.
	ipcMain.handle(
		"desktop:workspace-theme-watch",
		async (event, { workspacePath }) => {
			const root = assertGrantedRoot(workspacePath);
			const sender = event.sender;
			await stopThemeWatch(sender.id);
			const watcher = chokidar.watch(themeFilePath(root), {
				ignoreInitial: true,
				depth: 0,
			});
			let timer: ReturnType<typeof setTimeout> | null = null;
			const push = () => {
				if (timer) clearTimeout(timer);
				timer = setTimeout(() => {
					void workspaceThemeState(root).then(
						(state) => {
							if (!sender.isDestroyed()) {
								sender.send("desktop:workspace-theme-changed", state);
							}
						},
						(error) => console.error("Theme read failed:", error),
					);
				}, 120);
			};
			watcher.on("add", push);
			watcher.on("change", push);
			watcher.on("unlink", push);
			watcher.on("error", (error) =>
				console.error("Theme watcher failed:", error),
			);
			themeWatches.set(sender.id, watcher);
			if (!themeWatchCleanup.has(sender.id)) {
				themeWatchCleanup.add(sender.id);
				sender.once("destroyed", () => {
					themeWatchCleanup.delete(sender.id);
					void stopThemeWatch(sender.id);
				});
			}
			return workspaceThemeState(root);
		},
	);
	ipcMain.handle(
		"desktop:workspace-theme-reset",
		async (_event, { workspacePath }) =>
			deleteThemeFile(assertGrantedRoot(workspacePath)),
	);

	// Saved views (R11/R13/R18/R21): `<workspace>/.hubble/views.json` through
	// the ViewStore adapter. Same root check as the files-scope handlers.
	ipcMain.handle("desktop:views-read", async (_event, { workspacePath }) =>
		createWorkspaceViewStore(assertGrantedRoot(workspacePath)).read(),
	);
	// Field settings (`.hubble/schema.json`, fieldSettings.ts): raw text or null.
	ipcMain.handle(
		"desktop:field-settings-read",
		async (_event, { workspacePath }) =>
			readFieldSettingsFile(assertGrantedRoot(workspacePath)),
	);
	ipcMain.handle(
		"desktop:views-write",
		async (_event, { workspacePath, file, expected }) =>
			createWorkspaceViewStore(assertGrantedRoot(workspacePath)).write(
				file,
				expected ?? null,
			),
	);
	ipcMain.handle(
		"desktop:views-reset-corrupt",
		async (_event, { workspacePath, file }) =>
			createWorkspaceViewStore(assertGrantedRoot(workspacePath)).resetCorrupt(
				file,
			),
	);

	ipcMain.handle(
		"desktop:files-scope-get",
		async (_event, { workspacePath, legacyShowIgnoredFiles }) =>
			readWorkspaceFilesScope(
				assertGrantedRoot(workspacePath),
				legacyShowIgnoredFiles === true,
			),
	);

	ipcMain.handle(
		"desktop:files-scope-set",
		async (_event, { workspacePath, scope }) => {
			const root = assertGrantedRoot(workspacePath);
			const saved = await writeWorkspaceFilesScope(root, scope);
			// Same restart path as every other exclusion change, so the live
			// watcher prunes exactly what the config now says.
			await restartCloudSyncWatcher(root, cloudSyncDeps());
			return saved;
		},
	);

	ipcMain.handle(
		"desktop:files-scope-save-defaults",
		async (_event, { scope }) => saveFilesScopeDefaults(scope),
	);

	ipcMain.handle(
		"desktop:files-scope-count",
		async (_event, { workspacePath, scope }) => {
			const root = assertGrantedRoot(workspacePath);
			const parsed = parseFilesScope(scope);
			if (!parsed) throw new Error("Invalid Files settings.");
			const { pendingFolders } = await readCloudSyncWorkspaceState(root);
			return countFilesInScope(
				root,
				parsed,
				pendingFolders.map((folder) => folder.path),
			);
		},
	);

	ipcMain.handle(
		"desktop:files-scope-nested-repos",
		async (_event, { workspacePath, scope }) => {
			const root = assertGrantedRoot(workspacePath);
			const parsed = parseFilesScope(scope);
			if (!parsed) throw new Error("Invalid Files settings.");
			return listNestedReposInScope(root, parsed);
		},
	);

	ipcMain.handle(
		"desktop:cloud-sync-get-state",
		async (_event, { workspacePath }) =>
			readCloudSyncWorkspaceState(resolvePath(workspacePath)),
	);

	ipcMain.handle(
		"desktop:cloud-sync-enable",
		async (
			_event,
			{
				workspacePath,
				workspaceName,
				deploymentUrl,
				password,
				excludedFolders,
			},
		) => {
			const result = await enableCloudSyncForWorkspace(
				{
					workspaceRoot: resolvePath(workspacePath),
					workspaceName,
					deploymentUrl,
					password,
					excludedFolders,
				},
				cloudSyncDeps(),
			);
			void refreshAccountIdentity([resolvePath(workspacePath)]);
			return result;
		},
	);

	ipcMain.handle(
		"desktop:cloud-sync-disable",
		async (_event, { workspacePath }) =>
			disableCloudSyncForWorkspace(resolvePath(workspacePath), cloudSyncDeps()),
	);

	ipcMain.handle(
		"desktop:cloud-sync-set-excluded-folders",
		async (_event, { workspacePath, folders }) =>
			setCloudSyncExcludedFolders(
				resolvePath(workspacePath),
				folders,
				cloudSyncDeps(),
			),
	);

	ipcMain.handle(
		"desktop:cloud-sync-prepare-preview",
		async (
			_event,
			{ workspacePath, workspaceName, deploymentUrl, password },
		) => {
			const { plan, folders } = await prepareCloudSyncPreview(
				{
					workspaceRoot: resolvePath(workspacePath),
					workspaceName,
					deploymentUrl,
					password,
				},
				cloudSyncDeps(),
			);
			return {
				folders,
				totalOps: plan.totalOps,
				toPush: plan.toPush.length,
				toPull: plan.toPull.length,
				conflicts: plan.conflicts.length,
			};
		},
	);

	ipcMain.handle(
		"desktop:cloud-sync-gitignored",
		async (_event, { workspacePath }) =>
			readCloudSyncGitignored(resolvePath(workspacePath)),
	);

	ipcMain.handle(
		"desktop:cloud-sync-set-gitignored-include",
		async (_event, { workspacePath, include }) =>
			setCloudSyncGitignoredInclude(
				resolvePath(workspacePath),
				Array.isArray(include) ? include : [],
				cloudSyncDeps(),
			),
	);

	ipcMain.handle(
		"desktop:cloud-sync-approve-pending",
		async (_event, { workspacePath, folderPath }) =>
			approvePendingFolder(
				resolvePath(workspacePath),
				folderPath,
				cloudSyncDeps(),
			),
	);

	ipcMain.handle(
		"desktop:cloud-sync-exclude-pending",
		async (_event, { workspacePath, folderPath }) =>
			excludePendingFolder(
				resolvePath(workspacePath),
				folderPath,
				cloudSyncDeps(),
			),
	);

	ipcMain.handle(
		"desktop:cloud-sync-watch-status",
		(event, { watchId, workspacePath }) => {
			const resolved = resolvePath(workspacePath);
			// Sent straight to the requesting window's webContents — this
			// watch belongs to whichever window registered it, not whichever
			// window is currently focused (sendToRenderer's target).
			const sender = event.sender;
			// Status carries no counts — progress has its own channel below
			// (one wire, not two).
			const unsubscribe = onCloudSyncStatusChange(
				resolved,
				(status, detail) => {
					if (sender.isDestroyed()) return;
					sender.send(`desktop:cloud-sync-status:${watchId}`, {
						status,
						detail,
					});
				},
			);
			cloudSyncStatusUnsubscribers.set(String(watchId), unsubscribe);
		},
	);

	ipcMain.handle(
		"desktop:cloud-sync-watch-progress",
		(event, { watchId, workspacePath }) => {
			const resolved = resolvePath(workspacePath);
			const sender = event.sender;
			const unsubscribe = onCloudSyncProgressChange(resolved, (progress) => {
				if (sender.isDestroyed()) return;
				sender.send(`desktop:cloud-sync-progress:${watchId}`, progress);
			});
			cloudSyncStatusUnsubscribers.set(String(watchId), unsubscribe);
		},
	);

	ipcMain.handle("desktop:cloud-sync-unwatch-status", (_event, { watchId }) => {
		cloudSyncStatusUnsubscribers.get(String(watchId))?.();
		cloudSyncStatusUnsubscribers.delete(String(watchId));
	});

	ipcMain.handle(
		"desktop:read-file-text",
		async (_event, { path: filePath }) => {
			const resolved = assertGranted(filePath);
			return await fs.readFile(resolved, "utf8");
		},
	);

	ipcMain.handle(
		"desktop:write-file-text",
		async (event, { path: filePath, content, historyCause }) => {
			const resolved = assertGranted(filePath);
			await fs.mkdir(path.dirname(resolved), { recursive: true });
			const text = String(content);
			const before = isMarkdownPath(resolved)
				? await fs.readFile(resolved, "utf8").catch(() => null)
				: undefined;
			await fs.writeFile(resolved, text);
			if (before !== undefined)
				notifyHumanPropertyChanges(resolved, before, text);
			// Never affects the write above (R29) — recordInAppWriteHistory
			// swallows its own errors. Single-file windows skip recording for
			// loose files so saving never mints a `.mdly` sidecar next to them,
			// but still record when the file already lives inside a granted
			// workspace (so comments and revision history stay in sync).
			if (
				isInAppHistoryCause(historyCause) &&
				(!singleFileWindowIds.has(event.sender.id) ||
					resolveHistoryWorkspaceRoot(resolved, grantedRoots) !== null)
			) {
				await recordInAppWriteHistory({
					absoluteFilePath: resolved,
					content: text,
					grantedRoots,
					actorId: await getActorId(),
					historyCause,
					echoTracker: historyEchoTracker,
				});
			}
		},
	);

	// Compare-and-swap write for view edits (board/calendar drops): the check
	// and the write happen here, next to the file, not across IPC round trips.
	ipcMain.handle(
		"desktop:write-file-text-if-unchanged",
		async (_event, { path: filePath, expected, content, historyCause }) => {
			const resolved = assertGranted(filePath);
			// The version being replaced may be an external edit history never
			// saw (only the open note is watched): keep it restorable. Dedupes
			// against the head revision and skips our own echoes; never throws.
			await recordExternalWriteHistory({
				absoluteFilePath: resolved,
				grantedRoots,
				echoTracker: historyEchoTracker,
			});
			const text = String(content);
			const result = await compareAndSwapWriteFile(
				resolved,
				String(expected),
				text,
			);
			if (result.ok && isMarkdownPath(resolved))
				notifyHumanPropertyChanges(resolved, String(expected), text);
			if (result.ok && isInAppHistoryCause(historyCause)) {
				await recordInAppWriteHistory({
					absoluteFilePath: resolved,
					content: text,
					grantedRoots,
					actorId: await getActorId(),
					historyCause,
					echoTracker: historyEchoTracker,
				});
			}
			return result;
		},
	);

	// Read-only history lookups (R19): thin wrappers over already-tested
	// `@mdly/doc-history` functions. Never call a write path (recordRevision /
	// appendLogEntry) from here.
	ipcMain.handle(
		"desktop:get-revision-history",
		async (_event, { path: filePath }) => {
			const resolved = assertGranted(filePath);
			const workspaceRoot = resolveHistoryWorkspaceRoot(resolved, grantedRoots);
			if (!workspaceRoot) return [];
			const relativePath = toWorkspaceRelativePath(workspaceRoot, resolved);
			return await getHistoryStoreForWorkspace(
				workspaceRoot,
			).getRevisionHistory(relativePath);
		},
	);

	ipcMain.handle(
		"desktop:read-revision-content",
		async (_event, { path: filePath, revisionId }) => {
			const resolved = assertGranted(filePath);
			const workspaceRoot = resolveHistoryWorkspaceRoot(resolved, grantedRoots);
			if (!workspaceRoot) return { status: "not-found" as const };
			const relativePath = toWorkspaceRelativePath(workspaceRoot, resolved);
			const result = await getHistoryStoreForWorkspace(
				workspaceRoot,
			).readRevisionContent(relativePath, String(revisionId));
			if (result.status !== "ok") return result;
			return {
				status: "ok" as const,
				content: new TextDecoder().decode(result.bytes),
			};
		},
	);

	// Local document comments (desktop wiring for @mdly/doc-comments, Slice 3).
	// The main process has no live-editor-draft concept, so anchor resolution
	// happens client-side in the kit -- these handlers only persist/read the
	// append-only comment event log. `desktop:comment-list-threads` folds both
	// `docId` resolution and the current user's author identity into its
	// response rather than adding two more channels -- `CommentOptions.docId`/
	// `.currentAuthor` are both needed synchronously by the renderer before it
	// can render `<EditorView commentOptions>` at all.
	ipcMain.handle(
		"desktop:comment-list-threads",
		async (_event, { path: filePath }) => {
			const resolved = assertGranted(filePath);
			const { docId, threads } = await listCommentThreadsForPath(
				resolved,
				grantedRoots,
			);
			return {
				docId,
				threads,
				currentAuthor: await getHumanAuthor(),
			};
		},
	);

	// Inbox: every comment thread in a workspace (read-only). The per-path
	// channel is the incremental refresh after `desktop:comments-changed`.
	ipcMain.handle(
		"desktop:comment-inbox-list",
		async (_event, { workspacePath }) => {
			const root = assertGranted(workspacePath);
			return {
				currentAuthor: await getCommentViewer(),
				documents: await listInboxDocuments(root, grantedRoots),
			};
		},
	);
	ipcMain.handle(
		"desktop:comment-inbox-document",
		async (_event, { path: filePath, workspacePath }) =>
			inboxDocumentForPath(
				assertGranted(filePath),
				grantedRoots,
				typeof workspacePath === "string" ? resolvePath(workspacePath) : null,
			),
	);

	ipcMain.handle(
		"desktop:comment-open-thread",
		async (_event, { path: filePath, anchor, text }) => {
			const resolved = assertGranted(filePath);
			await openCommentThreadForPath({
				absoluteFilePath: resolved,
				grantedRoots,
				author: await getHumanAuthor(),
				anchor,
				text: String(text),
			});
			broadcastToRenderers("desktop:comments-changed", resolved);
			await emitHookEvent(hookTarget(resolved), "comment.added", "user", {
				quote: typeof anchor?.quote === "string" ? anchor.quote : undefined,
				text: String(text),
			}).catch((error) => console.error("[agent-hook] comment.added", error));
			void scopeWatches()
				.onActivity(resolved, "comment", { kind: "human", id: "me" })
				.catch(() => undefined);
		},
	);

	ipcMain.handle(
		"desktop:comment-reply",
		async (_event, { path: filePath, threadId, text }) => {
			const resolved = assertGranted(filePath);
			await replyToCommentThreadForPath({
				absoluteFilePath: resolved,
				grantedRoots,
				author: await getHumanAuthor(),
				threadId: String(threadId),
				text: String(text),
			});
			broadcastToRenderers("desktop:comments-changed", resolved);
			await emitHookEvent(hookTarget(resolved), "comment.replied", "user", {
				threadId: String(threadId),
				text: String(text),
			}).catch((error) => console.error("[agent-hook] comment.replied", error));
			void scopeWatches()
				.onActivity(resolved, "reply", { kind: "human", id: "me" })
				.catch(() => undefined);
		},
	);

	// Agent hook (writing tools slice A): the renderer's explicit actions become
	// events on the doc's stream that `mdly watch` tails.
	ipcMain.handle(
		"desktop:agent-hook-send-edits",
		async (_event, { path: filePath, markdown }) => {
			const resolved = assertGranted(filePath);
			const result = await sendEditsToAgent(
				hookTarget(resolved),
				String(markdown),
				{
					appDataDir: app.getPath("userData"),
					openDocs: openDocsTracker().list(),
					paneExists: herdrPaneExists,
				},
			);
			// No file-level listener: a folder/view watcher covering the doc gets it.
			if (
				result.status === "sent" &&
				result.listener === "none" &&
				(await scopeWatches().routeSend(resolved))
			)
				return { ...result, listener: "pane" as const };
			return result;
		},
	);
	ipcMain.handle(
		"desktop:agent-hook-decision",
		async (_event, { path: filePath, ...decision }) => {
			const resolved = assertGranted(filePath);
			const optionalString = (value: unknown) =>
				typeof value === "string" ? value : undefined;
			const count = (value: unknown) =>
				typeof value === "number" && Number.isFinite(value) && value > 0
					? Math.floor(value)
					: 0;
			await emitDecision(hookTarget(resolved), {
				proposalId: optionalString(decision.proposalId),
				source: String(decision.source ?? "tool"),
				accepted: count(decision.accepted),
				rejected: count(decision.rejected),
				before: optionalString(decision.before),
				after: optionalString(decision.after),
				reason: optionalString(decision.reason),
				message: optionalString(decision.message),
			});
		},
	);
	ipcMain.handle(
		"desktop:agent-hook-request-tool",
		async (_event, { path: filePath, requestId, tool, prompt, text }) => {
			const resolved = assertGranted(filePath);
			await emitHookEvent(hookTarget(resolved), "tool.requested", "user", {
				requestId: String(requestId),
				tool: String(tool),
				prompt: String(prompt),
				text: String(text),
				language: detectLanguage(String(text))?.name ?? "same as the text",
				reply:
					"Answer with the propose_edit MCP tool (find = the given text), in the same language as the text. Do not translate.",
			});
		},
	);
	ipcMain.handle(
		"desktop:writing-tools-list",
		async (_event, { path: filePath }) => {
			const resolved = assertGranted(filePath);
			return listWritingTools(
				resolveHookTarget(resolved, grantedRoots).workspaceRoot,
			);
		},
	);
	ipcMain.handle(
		"desktop:writing-tools-reset",
		async (_event, { path: filePath, id }) => {
			const resolved = assertGranted(filePath);
			await resetWritingTool(
				resolveHookTarget(resolved, grantedRoots).workspaceRoot,
				String(id),
			);
		},
	);
	ipcMain.handle(
		"desktop:writing-tools-run",
		async (_event, { path: filePath, toolId, text, requestId }) => {
			const resolved = assertGranted(filePath);
			const toolsRoot = resolveHookTarget(resolved, grantedRoots).workspaceRoot;
			const tool = (await listWritingTools(toolsRoot)).find(
				(candidate) => candidate.id === toolId,
			);
			if (!tool)
				return { status: "failed", error: `Unknown tool: ${String(toolId)}` };
			if (tool.engine === "agent") {
				await emitHookEvent(hookTarget(resolved), "tool.requested", "user", {
					requestId: String(requestId),
					tool: tool.name,
					prompt: tool.prompt,
					text: String(text),
					language: detectLanguage(String(text))?.name ?? "same as the text",
					reply:
						"Answer with the propose_edit MCP tool (find = the given text), in the same language as the text. Do not translate.",
				});
				return { status: "sent-to-agent" };
			}
			const signal = writingEngineHost.signal();
			// Unsupported languages come back `unavailable` and go to the agent below.
			const locale = detectLanguage(String(text))?.code;
			const result = await runChunked(String(text), (chunk) =>
				writingEngineHost.runWith(
					buildToolPrompt(tool.prompt, chunk),
					signal,
					locale,
				),
			);
			if (result.status === "unavailable") {
				// The on-device model can't run here: the agent does it instead.
				await emitHookEvent(hookTarget(resolved), "tool.requested", "user", {
					requestId: String(requestId),
					tool: tool.name,
					prompt: tool.prompt,
					text: String(text),
					language: detectLanguage(String(text))?.name ?? "same as the text",
					reply:
						"Answer with the propose_edit MCP tool (find = the given text), in the same language as the text. Do not translate.",
				});
				return {
					status: "sent-to-agent",
					fallback: unavailableMessage(result.reason),
				};
			}
			if (result.status !== "done") return result;
			return finishToolOutput(String(text), result.text);
		},
	);
	ipcMain.handle("desktop:writing-tools-cancel", () => {
		writingEngineHost.cancel();
	});
	ipcMain.handle("desktop:writing-engine-status", () =>
		writingEngineHost.getStatus(),
	);
	ipcMain.handle("desktop:writing-engine-prewarm", async () => {
		await writingEngineHost.prewarm();
		return writingEngineHost.getStatus();
	});
	// What is open, for `mdly watch --open` and the open-scope badge.
	ipcMain.handle(
		"desktop:agent-hook-doc-open",
		async (event, { path: filePath, open }) => {
			const resolved = assertGranted(filePath);
			const { sender } = event;
			const ownerId = sender.id;
			if (!openDocOwners.has(ownerId)) {
				openDocOwners.add(ownerId);
				sender.once("destroyed", () => {
					openDocOwners.delete(ownerId);
					void openDocsTracker().closeOwner(ownerId);
				});
			}
			await (open
				? openDocsTracker().open(ownerId, resolved)
				: openDocsTracker().close(ownerId, resolved));
		},
	);
	// Scope watches (folder / saved view): the renderer publishes view
	// membership and shows "Watching agents" with a remove action.
	ipcMain.handle(
		"desktop:agent-scope-list",
		async (_event, { workspacePath }) => {
			const root = assertGranted(workspacePath);
			const watches = (await scopeWatches().list()).filter(
				(w) => w.workspaceRoot === root,
			);
			const cli = (await listLiveSubscribers(app.getPath("userData"))).filter(
				(s) =>
					(s.scope.kind === "view" && s.scope.workspace === root) ||
					(s.scope.kind === "folder" &&
						(s.scope.root === root || s.scope.root.startsWith(`${root}/`))),
			);
			return [
				...watches.map((w) => ({
					id: w.id,
					name: w.agent.name,
					machine: w.agent.machine ?? "MCP",
					via: "mcp" as const,
					target:
						w.target.kind === "folder"
							? { kind: "folder" as const, path: w.target.path }
							: { kind: "view" as const, viewId: w.target.viewId },
				})),
				...cli.map((s) => ({
					id: s.id,
					name: s.name,
					machine: s.machine,
					via: "cli" as const,
					target:
						s.scope.kind === "folder"
							? { kind: "folder" as const, path: s.scope.root }
							: {
									kind: "view" as const,
									viewId: s.scope.kind === "view" ? s.scope.viewId : "",
								},
				})),
			];
		},
	);
	ipcMain.handle(
		"desktop:agent-scope-remove",
		async (_event, { workspacePath, id }) =>
			scopeWatches().remove(assertGranted(workspacePath), String(id)),
	);
	ipcMain.handle(
		"desktop:agent-scope-watched-views",
		async (_event, { workspacePath }) =>
			scopeWatches().watchedViewIds(assertGranted(workspacePath)),
	);
	ipcMain.handle(
		"desktop:agent-scope-set-views",
		async (_event, { workspacePath, views }) => {
			const root = assertGranted(workspacePath);
			const clean = (Array.isArray(views) ? views : [])
				.filter(
					(v): v is { id: string; name: string; paths?: unknown } =>
						typeof v?.id === "string" && typeof v?.name === "string",
				)
				.map((v) => ({
					id: v.id,
					name: v.name,
					...(Array.isArray(v.paths)
						? {
								paths: v.paths.filter(
									(p): p is string => typeof p === "string",
								),
							}
						: {}),
				}));
			await scopeWatches().setViews(root, clean);
		},
	);
	ipcMain.handle(
		"desktop:agent-hook-state",
		async (_event, { path: filePath }) => {
			const resolved = assertGranted(filePath);
			const target = hookTarget(resolved);
			const [proposals, { watchers, agent }, unsent] = await Promise.all([
				listPendingProposals(target),
				agentForDoc(target, app.getPath("userData"), openDocsTracker().list()),
				pendingComments(target).catch(() => []),
			]);
			const scopeAgent = agent
				? null
				: await scopeWatches()
						.agentFor(resolved)
						.catch(() => null);
			return {
				proposals,
				watchers: watchers.map(({ id, name, machine }) => ({
					id,
					name,
					machine,
				})),
				agent: agent
					? {
							id: agent.subscriber.id,
							name: agent.subscriber.name,
							machine: agent.subscriber.machine,
							heartbeatAt: agent.subscriber.heartbeatAt,
							live: agent.live,
						}
					: scopeAgent
						? {
								id: scopeAgent.id,
								name: scopeAgent.agent.name,
								machine: scopeAgent.agent.machine ?? "MCP",
								heartbeatAt: scopeAgent.createdAt,
								live: true,
							}
						: null,
				pendingComments: unsent.length,
			};
		},
	);

	ipcMain.handle(
		"desktop:comment-resolve",
		async (_event, { path: filePath, threadId }) => {
			const resolved = assertGranted(filePath);
			await resolveCommentThreadForPath({
				absoluteFilePath: resolved,
				grantedRoots,
				author: await getHumanAuthor(),
				threadId: String(threadId),
			});
			broadcastToRenderers("desktop:comments-changed", resolved);
		},
	);

	ipcMain.handle(
		"desktop:comment-reopen",
		async (_event, { path: filePath, threadId }) => {
			const resolved = assertGranted(filePath);
			await reopenCommentThreadForPath({
				absoluteFilePath: resolved,
				grantedRoots,
				author: await getHumanAuthor(),
				threadId: String(threadId),
			});
			broadcastToRenderers("desktop:comments-changed", resolved);
		},
	);

	ipcMain.handle(
		"desktop:comment-delete-thread",
		async (_event, { path: filePath, threadId }) => {
			const resolved = assertGranted(filePath);
			await deleteCommentThreadForPath({
				absoluteFilePath: resolved,
				grantedRoots,
				author: await getHumanAuthor(),
				threadId: String(threadId),
			});
			broadcastToRenderers("desktop:comments-changed", resolved);
		},
	);

	// Slice 4: agent access. The renderer's WebMCP bridge reaches the tools
	// through these two channels; the loopback MCP server calls the very same
	// `AGENT_TOOLS` array directly. One tool table, two transports.
	ipcMain.handle("desktop:agent-list-tools", async () => {
		if (!(await isAgentAccessEnabled())) return [];
		return (await getAgentTools()).map(toDescriptor);
	});

	ipcMain.handle("desktop:agent-call-tool", async (_event, { name, input }) => {
		// Re-checked per call, not just at registration time: turning the
		// setting off must stop tools working immediately, even if a stale
		// registration is still live in the page.
		if (!(await isAgentAccessEnabled())) {
			return {
				content: [
					{
						type: "text",
						text: "Agent access is turned off in mdly settings.",
					},
				],
				isError: true,
			};
		}
		const tool = (await getAgentTools()).find(
			(candidate) => candidate.name === name,
		);
		if (!tool) {
			return {
				content: [{ type: "text", text: `Unknown tool: ${String(name)}` }],
				isError: true,
			};
		}
		return tool.execute(
			(input ?? {}) as Record<string, unknown>,
			agentToolContext(),
		);
	});

	// --- Plugins (theindie plugin spec) -------------------------------------
	// Settings > Plugins and the generic plugin screens. The host re-reads
	// manifests and consent from disk on every call: File Views shares the same
	// consent file, so what the renderer sees is never a stale copy.
	ipcMain.handle("desktop:plugins-list", async () => listPluginSummaries());

	ipcMain.handle(
		"desktop:plugins-set-enabled",
		async (_event, { id, enabled }) => {
			await pluginHost.setEnabled(String(id), Boolean(enabled));
			broadcastToRenderers("desktop:plugins-changed");
			return listPluginSummaries();
		},
	);

	ipcMain.handle("desktop:plugin-screens", async () => pluginHost.screens());

	ipcMain.handle(
		"desktop:plugin-screen-peek",
		async (_event, { pluginId, screenId, level, rowId }) =>
			pluginHost.peekScreen(
				String(pluginId),
				String(screenId),
				level === "open" ? "open" : "list",
				rowId === undefined ? undefined : String(rowId),
			),
	);

	ipcMain.handle(
		"desktop:plugin-screen-run",
		async (_event, { pluginId, screenId, level, rowId }) =>
			pluginHost.runScreen(
				String(pluginId),
				String(screenId),
				level === "open" ? "open" : "list",
				rowId === undefined ? undefined : String(rowId),
			),
	);

	ipcMain.handle(
		"desktop:plugin-action-run",
		async (_event, { pluginId, screenId, level, actionId, ids, openId }) =>
			pluginHost.runAction(
				String(pluginId),
				String(screenId),
				level === "open" ? "open" : "list",
				String(actionId),
				Array.isArray(ids) ? ids.map(String) : [],
				openId === undefined ? undefined : String(openId),
			),
	);

	// A row's `path` (spec "Row links"): Markdown opens in mdly's editor, anything else
	// in its default app. Only an existing absolute file, and only because the person
	// clicked: the single file is granted, never its folder.
	ipcMain.handle(
		"desktop:plugin-grant-preview",
		async (_event, { path: p }) => {
			const target = String(p ?? "");
			if (!path.isAbsolute(target) || !/\.(md|markdown|mdown)$/i.test(target)) {
				return { granted: false };
			}
			try {
				if (!fsSync.statSync(target).isFile()) return { granted: false };
			} catch {
				return { granted: false };
			}
			previewGrantedFiles.add(resolvePath(target));
			return { granted: true };
		},
	);

	ipcMain.handle("desktop:plugin-open-path", async (_event, { path: p }) => {
		const target = String(p ?? "");
		if (!path.isAbsolute(target)) return { opened: "none" as const };
		let stat: fsSync.Stats;
		try {
			stat = fsSync.statSync(target);
		} catch {
			return { opened: "none" as const };
		}
		if (!stat.isFile()) return { opened: "none" as const };
		if (/\.(md|markdown|mdown)$/i.test(target)) {
			// Same grant as opening a file from Finder: comments and history keep
			// their sidecar log in the file's folder, so a file-only grant made
			// "Failed to load comment threads" for plugin-opened notes.
			grantFileWithParent(target);
			return { opened: "editor" as const, path: resolvePath(target) };
		}
		await shell.openPath(target);
		return { opened: "app" as const };
	});

	ipcMain.handle("desktop:agent-get-access-state", () =>
		readAgentAccessState(),
	);

	ipcMain.handle(
		"desktop:agent-set-access-enabled",
		async (_event, { enabled }) => {
			await writeAgentAccessEnabled(app.getPath("userData"), Boolean(enabled));
			// The toggle must take effect without an app restart, so the
			// listener starts/stops here rather than only at launch.
			if (enabled) await startAgentMcpServerIfEnabled();
			else await stopAgentMcpServer();
			return readAgentAccessState();
		},
	);

	ipcMain.handle("desktop:set-open-document", (_event, { path: filePath }) => {
		// Not grant-checked on purpose: this only records which note the user is
		// looking at so tools can default to it. Every tool re-validates the
		// path it ends up using against `grantedRoots` before touching disk.
		agentOpenDocumentPath =
			typeof filePath === "string" && filePath.length > 0 ? filePath : null;
	});

	ipcMain.handle("desktop:set-screen-snapshot", async (_event, raw) => {
		// Like set-open-document: a record of attention, not a grant. Plugin
		// screens arrive as ids; the human-facing title is filled in here.
		const snapshot = sanitizeScreenSnapshot(raw);
		if (snapshot?.kind === "plugin") {
			const entry = (await pluginHost.screens().catch(() => [])).find(
				(screen) =>
					screen.pluginId === snapshot.pluginId &&
					screen.screen.id === snapshot.screenId,
			);
			if (entry) snapshot.title = `${entry.pluginName}: ${entry.screen.title}`;
		}
		agentScreenSnapshot = snapshot;
	});

	ipcMain.handle(
		"desktop:rename-file",
		async (_event, { fromPath, toPath }) => {
			const from = assertGranted(fromPath);
			const to = resolvePath(toPath);
			assertGranted(path.dirname(to));
			await fs.mkdir(path.dirname(to), { recursive: true });
			await fs.rename(from, to);
			grantFileWithParent(to);
			// Never affects the rename above (R31) — recordRenameHistory
			// swallows its own errors.
			await recordRenameHistory({
				fromAbsolutePath: from,
				toAbsolutePath: to,
				grantedRoots,
			});
		},
	);

	ipcMain.handle(
		"desktop:rename-symlink-target",
		async (_event, { linkPath, nextName }) => {
			const link = assertGranted(linkPath);
			const linkStat = await fs.lstat(link);
			if (!linkStat.isSymbolicLink())
				throw new Error(`Not a symbolic link: ${linkPath}`);
			const rawTarget = await fs.readlink(link);
			const target = await fs.realpath(link);
			const targetDir = path.dirname(target);
			const normalizedName = path.normalize(String(nextName));
			if (
				path.isAbsolute(normalizedName) ||
				normalizedName === ".." ||
				normalizedName.startsWith(`..${path.sep}`)
			) {
				throw new Error(`Unsafe symlink target rename: ${nextName}`);
			}
			const nextTarget = path.join(targetDir, normalizedName);
			if (path.resolve(nextTarget) === path.resolve(target)) return;
			if (await pathExists(nextTarget))
				throw new Error(`Target already exists: ${nextTarget}`);
			await fs.mkdir(path.dirname(nextTarget), { recursive: true });
			await fs.rename(target, nextTarget);
			const nextRawTarget = path.isAbsolute(rawTarget)
				? nextTarget
				: path.relative(path.dirname(link), nextTarget);
			await fs.unlink(link);
			await fs.symlink(nextRawTarget, link);
		},
	);

	ipcMain.handle("desktop:path-exists", async (_event, { path: filePath }) =>
		pathExists(assertGranted(filePath)),
	);

	ipcMain.handle(
		"desktop:persist-pasted-image",
		async (_event, { filePath, bytes, mimeType }) => {
			const resolvedFilePath = assertGranted(filePath);
			if (!Array.isArray(bytes) || bytes.length === 0) {
				throw new Error("Clipboard image bytes are empty");
			}
			const imageBytes = Uint8Array.from(bytes);
			const assetsDir = fileAssetsDir(resolvedFilePath);
			await fs.mkdir(assetsDir, { recursive: true });
			grantRoot(assetsDir);

			const hash = createHash("sha256").update(imageBytes).digest("hex");
			const shortHash = hash.slice(0, 12);
			const ext = extensionFromImage(imageBytes, mimeType);
			let imagePath = path.join(assetsDir, `${shortHash}.${ext}`);
			let deduped = false;

			if (await pathExistsAsFile(imagePath)) {
				const existing = await fs.readFile(imagePath);
				if (Buffer.compare(existing, imageBytes) === 0) {
					deduped = true;
				} else {
					imagePath = path.join(assetsDir, `${hash}.${ext}`);
					if (await pathExistsAsFile(imagePath)) {
						const existingFull = await fs.readFile(imagePath);
						if (Buffer.compare(existingFull, imageBytes) === 0) {
							deduped = true;
						} else {
							throw new Error(
								`Hash collision while saving image at ${imagePath}`,
							);
						}
					}
				}
			}

			if (!deduped && !(await pathExistsAsFile(imagePath))) {
				await fs.writeFile(imagePath, imageBytes);
			}

			grantFile(imagePath);
			return {
				relativeMarkdownPath: path
					.relative(path.dirname(resolvedFilePath), imagePath)
					.split(path.sep)
					.join("/"),
				deduped,
			};
		},
	);

	ipcMain.handle(
		"desktop:delete-file",
		async (_event, { path: filePath, options }) => {
			const resolved = assertGranted(filePath);
			await fs.rm(resolved, {
				recursive: options?.recursive === true,
			});
			// Never affects the delete above (R33) — recordDeleteHistory swallows
			// its own errors. Breaks the deleted path's document-id binding so a
			// later unrelated file written to this same path doesn't silently
			// continue the deleted document's revision log.
			await recordDeleteHistory({
				absoluteFilePath: resolved,
				grantedRoots,
			});
		},
	);

	ipcMain.handle(
		"desktop:read-binary-file",
		async (_event, { path: filePath }) =>
			Array.from(await fs.readFile(assertGranted(filePath))),
	);

	ipcMain.handle(
		"desktop:write-binary-file",
		async (_event, { path: filePath, bytes }) => {
			if (!Array.isArray(bytes)) throw new Error("Bytes must be an array");
			await fs.writeFile(assertGranted(filePath), Uint8Array.from(bytes));
		},
	);

	ipcMain.handle("desktop:open-file-picker", async (_event, options = {}) => {
		const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
			properties: ["openFile"],
			defaultPath:
				typeof options.defaultPath === "string"
					? options.defaultPath
					: undefined,
			title: "Open Markdown file",
			filters: Array.isArray(options.filters)
				? options.filters
				: [
						{
							name: "Documents",
							extensions: ["md", "markdown", "mdown", "html"],
						},
						{ name: "Text", extensions: ["txt", "text"] },
					],
		});
		const selected = result.filePaths[0] ?? null;
		if (selected) grantFileWithParent(selected);
		return selected;
	});

	ipcMain.handle("desktop:open-folder-picker", async () => {
		const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
			properties: ["openDirectory"],
			title: "Open Folder",
		});
		const selected = result.filePaths[0] ?? null;
		if (selected) {
			grantRoot(selected);
			// A folder opened at runtime (as opposed to at launch, already
			// covered above) may already carry a `cloudSync` config — e.g. a
			// workspace another device already opted in — so resume for it here
			// too (R27, R29).
			void resumeCloudSyncForGrantedRoots(
				[resolvePath(selected)],
				cloudSyncDeps(),
			);
		}
		return selected;
	});

	ipcMain.handle("desktop:create-folder-picker", async () => {
		const result = await dialog.showSaveDialog(mainWindow ?? undefined, {
			title: "New Folder",
			nameFieldLabel: "Folder name:",
			buttonLabel: "Create",
			properties: ["createDirectory"],
		});
		if (result.canceled || !result.filePath) return null;
		const folderPath = result.filePath;
		await fs.mkdir(folderPath, { recursive: true });
		grantRoot(folderPath);
		return folderPath;
	});

	ipcMain.handle(
		"desktop:save-markdown-file-picker",
		async (_event, options = {}) => {
			const result = await dialog.showSaveDialog(mainWindow ?? undefined, {
				defaultPath:
					typeof options.defaultPath === "string"
						? options.defaultPath
						: undefined,
				title: "New Markdown file",
				filters: [{ name: "Markdown", extensions: ["md"] }],
			});
			if (result.canceled || !result.filePath) return null;
			const selected = withMarkdownExtension(result.filePath);
			grantFileWithParent(selected);
			return selected;
		},
	);

	ipcMain.handle(
		"desktop:watch-path",
		async (event, { watchId, path: watchPath }) => {
			const id = String(watchId);
			const resolved = assertGranted(watchPath);
			// Sent straight to the requesting window's webContents, not via
			// sendToRenderer (which targets whichever window is currently
			// focused) — this watch, and its file-change events, belong to
			// whichever window registered it.
			const sender = event.sender;
			// Captured at watch time: a watch registered by a single-file window
			// for its document must never record external-write history (that is
			// what would mint a `.mdly` sidecar next to the file). Watches
			// registered after the window leaves the mode record normally.
			const watchIsSingleFile = singleFileWindowIds.has(sender.id);
			const emit = (changedPath: string) => {
				if (sender.isDestroyed()) return;
				sender.send(`desktop:watch-path:${watchId}`, [
					path.resolve(changedPath),
				]);
			};

			const createWatcher = async () => {
				const watcher = chokidar.watch(resolved, {
					ignoreInitial: true,
					// Only the active file uses this watcher. The sidebar refreshes from
					// snapshots so large workspaces do not create one watcher per folder.
					depth: 0,
				});
				const emitFile = (changedPath: string) => {
					if (hasDocumentExtension(changedPath)) {
						emit(changedPath);
					}
				};
				// Markdown adds/changes additionally cut external-write history
				// (R13). `emit()` (the existing UI-refresh signal) always runs
				// first and is never delayed/duplicated/swallowed by this (R30) —
				// history recording is fire-and-forget and swallows its own
				// errors. `unlink` intentionally stays on the plain `emitFile`:
				// an outside tool's atomic temp-file-then-rename save reports as
				// unlink immediately followed by add, and recording history off
				// the transient unlink would read a momentarily-missing file and
				// could misfire (R35) — recordExternalWriteHistory itself also
				// no-ops when the read fails, as defense in depth.
				const emitFileAndRecordHistory = (changedPath: string) => {
					emitFile(changedPath);
					const resolvedChanged = path.resolve(changedPath);
					if (
						hasMarkdownExtension(changedPath) &&
						(!watchIsSingleFile ||
							resolveHistoryWorkspaceRoot(resolvedChanged, grantedRoots) !==
								null)
					) {
						void recordExternalWriteHistory({
							absoluteFilePath: resolvedChanged,
							grantedRoots,
							echoTracker: historyEchoTracker,
						});
					}
				};
				watcher.on("add", emitFileAndRecordHistory);
				watcher.on("change", emitFileAndRecordHistory);
				watcher.on("unlink", emitFile);
				watcher.on("addDir", emit);
				watcher.on("unlinkDir", emit);
				watcher.on("error", (error) => {
					console.error("File watcher failed:", error);
				});
				return watcher;
			};

			watchers.set(id, await createWatcher());
		},
	);

	ipcMain.handle("desktop:unwatch-path", async (_event, { watchId }) => {
		const watcher = watchers.get(String(watchId));
		if (watcher) {
			watchers.delete(String(watchId));
			await watcher.close();
		}
	});

	ipcMain.handle("desktop:open-external-url", async (_event, { url }) => {
		if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
			throw new Error("Only http(s) external URLs are allowed");
		}
		await shell.openExternal(url);
	});

	ipcMain.handle("desktop:reveal-file", (_event, { path: filePath }) => {
		shell.showItemInFolder(assertGranted(filePath));
	});

	ipcMain.handle("desktop:resolve-path", (_event, { path }) =>
		resolvePath(path),
	);

	ipcMain.handle("desktop:real-path", async (_event, { path: filePath }) =>
		fs.realpath(assertGranted(filePath)),
	);

	ipcMain.handle("desktop:get-launch-file-path", (event) => {
		// Per-window path first: a window opened for a file consumes its own
		// routing; otherwise fall back to the cold-start global slot. Any
		// window that pulls a file path is a strict single-file window from
		// here on (until it opens a workspace and exits the mode below).
		const windowPath = windowLaunchPaths.get(event.sender.id);
		if (windowPath !== undefined) {
			windowLaunchPaths.delete(event.sender.id);
			singleFileWindowIds.add(event.sender.id);
			return windowPath;
		}
		const pathToOpen = pendingOpenPath;
		pendingOpenPath = null;
		if (pathToOpen) singleFileWindowIds.add(event.sender.id);
		return pathToOpen;
	});

	ipcMain.handle("desktop:exit-single-file-mode", (event) => {
		singleFileWindowIds.delete(event.sender.id);
	});

	ipcMain.handle(
		"desktop:resolve-workspace-root-for-path",
		async (_event, { path: filePath }) => {
			const resolved = assertGranted(filePath);
			return resolveHistoryWorkspaceRoot(resolved, grantedRoots);
		},
	);

	ipcMain.handle(
		"desktop:get-launch-workspace-path",
		() => launchWorkspacePath,
	);

	ipcMain.handle("desktop:take-pending-deep-link", () => {
		const link = pendingDeepLink;
		pendingDeepLink = null;
		return link;
	});

	ipcMain.handle("desktop:get-update-state", () => updateState);

	ipcMain.handle(
		"desktop:get-fullscreen",
		(event) =>
			BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false,
	);

	ipcMain.handle(
		"desktop:notion-connection-status",
		(_event, { account } = {}) => getNotionConnectionStatus(account),
	);

	ipcMain.handle(
		"desktop:sync-personal-fonts",
		(_event, { editorFont, headingFont }) =>
			getPersonalFontsSync().push({ editorFont, headingFont }),
	);

	ipcMain.handle("desktop:notion-set-account", (_event, { account }) =>
		setNotionAccount(account),
	);

	ipcMain.handle("desktop:notion-search", (_event, { query, account }) =>
		searchNotion(query, account),
	);

	ipcMain.handle(
		"desktop:notion-page-markdown",
		(_event, { pageId, account }) => getNotionPageMarkdown(pageId, account),
	);

	ipcMain.handle(
		"desktop:notion-update-page-markdown",
		(_event, { pageId, markdown, account, options }) =>
			updateNotionPageMarkdown(pageId, markdown, account, options),
	);

	ipcMain.handle("desktop:notion-query-database", (_event, input) =>
		queryNotionDatabase(input),
	);

	ipcMain.handle("desktop:doc-import-convert", (_event, { filePath }) =>
		convertDocFile(filePath),
	);

	ipcMain.handle("desktop:doc-import-convert-url", async (_event, { url }) => {
		const acquired = await acquireDocSource(url);
		grantFileWithParent(acquired.path);
		const result = await convertDocFile(acquired.path, {
			title: acquired.title,
		});
		return { ...result, origin: "url", url, path: acquired.path };
	});

	ipcMain.handle(
		"desktop:doc-import-retain-source",
		async (_event, { sourcePath, markdownFilePath, keep }) => {
			if (keep) {
				const assetsDir = markdownAssetFolderPath(
					assertGranted(markdownFilePath),
				);
				if (!assetsDir) throw new Error("Unable to resolve asset folder");
				await fs.mkdir(assetsDir, { recursive: true });
				const sourceName = path.basename(sourcePath);
				const target = path.join(assetsDir, sourceName);
				await fs.copyFile(assertGranted(sourcePath), target);
				grantFile(target);
				return target;
			}
			return null;
		},
	);

	ipcMain.handle("desktop:doc-import-check-converter", () =>
		checkConverterStatus(),
	);

	ipcMain.handle("desktop:check-for-updates", async () => {
		await checkForUpdates();
	});

	ipcMain.handle("desktop:install-update", async () => {
		if (updateState.status !== "ready") {
			throw new Error("No downloaded update is ready to install.");
		}
		const autoUpdater = await loadAutoUpdater();
		autoUpdater.quitAndInstall(false, true);
	});

	ipcMain.handle("desktop:set-menu-state", (_event, state: MenuState) => {
		menuState = { hasWorkspace: state.hasWorkspace === true };
		buildMenu();
	});
}

protocol.registerSchemesAsPrivileged([
	{
		scheme: "hubble-asset",
		privileges: {
			secure: true,
			supportFetchAPI: true,
			corsEnabled: true,
			standard: true,
		},
	},
	// The renderer's home origin. Packaged mdly serves the UI from this
	// privileged scheme instead of file:// so the page gets a real tuple origin
	// (app://mdly) and a secure context — file:// reports an opaque "null"
	// origin, which the WebMCP relay rejects (see docs/plans/local-doc-comments.md,
	// slice 3).
	{
		scheme: "app",
		privileges: {
			secure: true,
			supportFetchAPI: true,
			corsEnabled: true,
			standard: true,
		},
	},
]);

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
	app.quit();
} else {
	// F3 safety net, primary instance only: log unexpected main-process
	// faults to crash-trace, keep running, and show a dismissible in-app
	// notice — instead of Electron's default modal dialog, which freezes the
	// app. Installed before anything else here so early startup faults are
	// covered too. Never exits; never throws (see mainProcessErrors.ts).
	installMainProcessErrorHandlers({
		recordEvent: (event, data) => recordCrashTraceEvent(event, data),
		notifyRenderer: (payload) =>
			broadcastToRenderers("desktop:main-process-error", payload),
	});
	app.on("second-instance", (_event, argv) => {
		const deepLinkArg = firstDeepLinkArg(argv.slice(1));
		if (deepLinkArg) {
			handleDeepLink(deepLinkArg);
			return;
		}
		const openPath = firstExistingFileArg(argv.slice(1));
		if (!openPath) return;
		// Warm opens land in a NEW window with their own launch path — never
		// hijack the focused workspace window. Not-ready-yet keeps the
		// pull-model via `pendingOpenPath` for the first window to consume.
		if (!app.isReady()) {
			pendingOpenPath = openPath;
			return;
		}
		void createWindow(openPath);
	});

	app.on("open-url", (event, url) => {
		event.preventDefault();
		handleDeepLink(url);
	});

	app.on("open-file", (event, filePath) => {
		event.preventDefault();
		const resolved = resolvePath(filePath);
		// Same rule as argv opens (firstExistingFileArg): only regular files
		// open in a single-file window. A folder handed over by Finder/`open -a`
		// would otherwise be read as a document and fail with EISDIR.
		try {
			if (!fsSync.statSync(resolved).isFile()) return;
		} catch {
			return;
		}
		grantFileWithParent(resolved);
		if (!app.isReady()) {
			pendingOpenPath = resolved;
			return;
		}
		void createWindow(resolved);
	});

	app.whenReady().then(async () => {
		// Fire-and-forget: warms the login-shell PATH (nvm/rvm/homebrew dirs a
		// GUI-launched app doesn't inherit) before the user opens an import
		// dialog. Slow (~1-8s on a heavy shell profile), so never awaited here;
		// anydoc/ntn-acct callers await the same cached promise for correctness.
		void ensureLoginShellPathMerged();
		await clearDevHttpCache();
		// Before any listing: workspaces without Files settings seed from these.
		await loadFilesScopeDefaults(app.getPath("userData"));
		await loadGrants();
		if (launchWorkspacePath) grantRoot(launchWorkspacePath);
		await saveGrants();
		if (demoLaunch.theme) nativeTheme.themeSource = demoLaunch.theme;
		// Packaged builds only: an unpackaged run would register the bare
		// Electron binary as the mdly:// handler.
		if (!isDev) app.setAsDefaultProtocolClient("mdly");
		const launchDeepLink = firstDeepLinkArg(process.argv.slice(1));
		if (launchDeepLink) handleDeepLink(launchDeepLink);
		// R27: opt-in survives quitting and relaunching. `grantedRoots` also
		// holds incidental directories (asset folders, a picked file's parent)
		// alongside real workspace roots, but resuming is safe and correct
		// against all of them — a root with no `cloudSync.backgroundSync: true`
		// in its `.hubble/config.json` is simply a no-op (see
		// `startCloudSyncWatcherIfEnabled`).
		// Slice 4: resolve the device id once so the agent tool context can stay
		// synchronous, then bring the loopback MCP server up if the user has
		// agent access on. Both are fire-and-forget: a failure here must never
		// block the window from opening.
		void installFirstPartyPluginsAtLaunch();
		void getActorId().then((actorId) => {
			agentActorId = actorId;
			void startAgentMcpServerIfEnabled();
		});
		void resumeCloudSyncForGrantedRoots(grantedRoots, cloudSyncDeps());
		void refreshAccountIdentity(grantedRoots);
		// R36 honesty contract: a workspace whose off-switch could not reach
		// the Worker last time (offline, rotated password) is retried here on
		// every launch until its cloud copy is actually gone.
		void retryPendingCloudSyncDeletions(grantedRoots, cloudSyncDeps());
		protocol.handle("hubble-asset", (request) => {
			const url = new URL(request.url);
			const filePath = assertGranted(assetPathFromUrl(url));
			// HTML apps use this protocol as their base URL, so relative
			// scripts, stylesheets, images, and fetches resolve to granted files.
			// Disable caching because these files are edited directly in workspaces.
			return responseForAsset(filePath);
		});
		// The renderer's own scheme. Unlike hubble-asset, this serves fixed app
		// files from the packaged renderer dir — no grant check, but never outside
		// that dir. Content-hashed assets are immutable, so they cache long;
		// index.html and anything else revalidates on every load.
		protocol.handle("app", (request) => {
			const url = new URL(request.url);
			const relativePath = decodeURIComponent(
				url.pathname === "/" ? "/index.html" : url.pathname,
			).replace(/^\/+/, "");
			const filePath = path.join(rendererDir, relativePath);
			if (
				!filePath.startsWith(`${rendererDir}${path.sep}`) &&
				filePath !== rendererDir
			) {
				return new Response("Not found", { status: 404 });
			}
			try {
				const body = fsSync.readFileSync(filePath);
				const isHashedAsset =
					/\/assets\/.+\.(?:js|css|ttf|woff2?|png|svg|mp4)$/.test(url.pathname);
				return new Response(body, {
					headers: {
						"content-type": assetContentType(filePath),
						"cache-control": isHashedAsset
							? "public, max-age=31536000, immutable"
							: "no-cache",
					},
				});
			} catch {
				return new Response("Not found", { status: 404 });
			}
		});
		registerIpc();
		startAppleScriptBridge();
		buildMenu();
		void configureAutoUpdates();
		await createWindow();
	});

	app.on("window-all-closed", () => {
		if (process.platform !== "darwin") app.quit();
	});

	app.on("activate", () => {
		if (BrowserWindow.getAllWindows().length === 0) {
			void createWindow();
		}
	});

	// R25 (narrowed): runtime teardown must close watchers so nothing leaks
	// across start/stop cycles within one process lifetime. Process exit is
	// the exception — a dying process leaks nothing; the kernel reclaims
	// FSEvent handles for free.
	app.on("before-quit", () => {
		void tabHost.flush();
		// A quit held by a window's R20 flush re-fires before-quit when it
		// resumes; tear down once.
		if (isQuitting) return;
		isQuitting = true;
		// The app is exiting; the kernel reclaims FSEvent handles for free. Closing
		// chokidar's per-directory handles here blocks the AppKit main thread for
		// minutes on large workspaces (see the Cmd+Q freeze note in project memory).
		void stopAllCloudSync({ closeWatchers: false });
		// Release the loopback port so the next launch gets the fixed default
		// back instead of silently falling through to a random one.
		void stopAgentMcpServer();
		// Cancel any in-flight run and kill the Swift helper so quitting never
		// leaves it generating a request in the background.
		void writingEngineHost.dispose();
	});
}
