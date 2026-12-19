#!/usr/bin/env node
/**
 * `mdly` — the agent-hook command. Both subcommands speak only stdin/stdout,
 * so they work unchanged over plain `ssh` from another Mac (no TTY, no new
 * network port):
 *
 *   mdly watch <doc.md> | --open | --workspace <folder>
 *              [--name Claude] [--machine Air] [--meta key=value]...
 *              [--from-start] [--app-data <dir>]
 *     One JSON line per event (comments, "send edits to agent", suggestion
 *     accepted/partially accepted/rejected, tool requests); each line names its
 *     doc (`doc`, plus the absolute `path`). Scope: one file (in a workspace or
 *     standalone), every doc in a workspace folder, or whatever is open in
 *     mdly (following opens and closes). Registers a "watching" subscriber the
 *     app shows as a badge on every doc in scope. Exits when its ssh session dies.
 *     `--meta` (repeatable) attaches opaque pointers to the agent (herdr pane,
 *     ssh host, ...) that the "send edits" webhook passes on; HERDR_PANE_ID,
 *     HERDR_TAB_ID and HERDR_WORKSPACE_ID are captured from the env too.
 *
 *   mdly watch --folder <path> | --view <name|id> [--in <workspace>]
 *     Scope watches: every doc below a folder (recursive), or the docs a saved
 *     view's filter matches right now (the app publishes view membership, so
 *     --view needs mdly running with that workspace open). Also reports EDITS
 *     made by people (in-app saves, teammates via cloud sync; never agent
 *     writes). Output is batched: at most one `scope.batch` JSON line per ~5 s
 *     listing the docs and counts. A deleted/renamed view or folder ends the
 *     watch with a `scope.ended` line.
 *
 *   mdly mcp [--app-data <dir>]
 *     A stdio MCP server that relays to the app's loopback MCP endpoint.
 *     `claude mcp add mdly -- ssh <host> /Applications/mdly.app/Contents/Resources/cli/mdly mcp`
 *   (the app bundles this CLI; see packages/cli/README.md)
 */
import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
	type ActivityKind,
	addActivity,
	createBatchState,
	defaultMachineLabel,
	ensureWorkspace,
	formatScopeBatch,
	HEARTBEAT_MS,
	heartbeatSubscriber,
	readPublishedView,
	readSeen,
	readViewIndexes,
	registerSubscriber,
	resolveDocStore,
	resolveViewRef,
	SCOPE_BATCH_WINDOW_MS,
	takeDueBatches,
	unregisterSubscriber,
	type WatchScope,
	watchScope,
	writeSeen,
} from "@mdly/agent-hook";

export const MDLY_USAGE = [
	"Usage:",
	"  mdly watch <doc.md> | --open | --workspace <folder> | --folder <folder> | --view <name|id> [--in <workspace>]",
	"             [--name <who>] [--machine <where>] [--meta key=value]...",
	"             [--from-start] [--app-data <dir>]",
	"  mdly mcp [--app-data <dir>]",
];

function flag(args: string[], name: string): string | undefined {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
}

const VALUE_FLAGS = new Set([
	"--name",
	"--machine",
	"--workspace",
	"--folder",
	"--view",
	"--in",
	"--app-data",
	"--meta",
]);

const ENV_META: Record<string, string> = {
	HERDR_PANE_ID: "herdrPaneId",
	HERDR_TAB_ID: "herdrTabId",
	HERDR_WORKSPACE_ID: "herdrWorkspaceId",
};

/**
 * Subscriber meta: herdr ids from the env, then every `--meta key=value`
 * (explicit wins). Over ssh the env is usually absent, so remote agents pass
 * `--meta` themselves. Returns an error message for a malformed pair.
 */
export function parseWatchMeta(
	args: string[],
	env: NodeJS.ProcessEnv = process.env,
): Record<string, string> | string {
	const meta: Record<string, string> = {};
	for (const [envName, key] of Object.entries(ENV_META)) {
		const value = env[envName];
		if (value) meta[key] = value;
	}
	for (let i = 0; i < args.length; i++) {
		if (args[i] !== "--meta") continue;
		const pair = args[i + 1] ?? "";
		const eq = pair.indexOf("=");
		if (eq <= 0) return `--meta expects key=value, got "${pair}".`;
		meta[pair.slice(0, eq)] = pair.slice(eq + 1);
	}
	return meta;
}

function expandHome(p: string): string {
	return path.resolve(p.replace(/^~(?=\/|$)/, os.homedir()));
}

/** `--view` before it is resolved against what the app published. */
export type ViewRefScope = { kind: "view-ref"; ref: string; in?: string };

/** The one scope a `watch` asks for, or an error message. */
export function parseWatchScope(
	args: string[],
): WatchScope | ViewRefScope | string {
	const positional = args.filter(
		(a, i) => !a.startsWith("--") && !VALUE_FLAGS.has(args[i - 1] ?? ""),
	);
	const workspace = flag(args, "--workspace");
	const folder = flag(args, "--folder");
	const view = flag(args, "--view");
	const inWorkspace = flag(args, "--in");
	const scopes: (WatchScope | ViewRefScope)[] = [];
	if (folder) scopes.push({ kind: "folder", root: expandHome(folder) });
	if (view)
		scopes.push({
			kind: "view-ref",
			ref: view,
			...(inWorkspace ? { in: expandHome(inWorkspace) } : {}),
		});
	if (positional[0])
		scopes.push({ kind: "file", path: expandHome(positional[0]) });
	if (workspace)
		scopes.push({ kind: "workspace", root: expandHome(workspace) });
	if (args.includes("--open")) scopes.push({ kind: "open" });
	if (scopes.length === 1 && positional.length <= 1) return scopes[0];
	return scopes.length === 0
		? "Pick a scope: a doc path, --open, --workspace, --folder or --view."
		: "Pick ONE scope: a doc path, --open, --workspace, --folder or --view.";
}

/** Resolves `--view <name|id>` against the views the running app published. */
export async function resolveCliScope(
	scope: WatchScope | ViewRefScope,
	appDataDir: string,
): Promise<WatchScope | string> {
	if (scope.kind !== "view-ref") return scope;
	const index = (await readViewIndexes(appDataDir)).flatMap((i) =>
		i.views.map((v) => ({ workspace: i.workspace, id: v.id, name: v.name })),
	);
	if (index.length === 0)
		return "No saved views published: is mdly running with the workspace open?";
	const found = resolveViewRef(index, scope.ref, scope.in);
	if (typeof found === "string") return found;
	return {
		kind: "view",
		workspace: found.workspace,
		viewId: found.id,
		name: found.name,
	};
}

const ACTIVITY: Record<string, ActivityKind> = {
	"doc.changed": "edit",
	"comment.added": "comment",
	"comment.replied": "reply",
	"doc.edited": "sent",
};

/** One `scope.batch` JSON line for the events of one window. */
export function scopeBatchLine(
	label: string,
	events: readonly { type: string; path: string; id: string }[],
): string {
	let state = createBatchState();
	for (const e of events)
		state = addActivity(state, "cli", label, {
			path: e.path,
			kind: ACTIVITY[e.type] ?? "sent",
			at: 0,
		});
	const [batch] = takeDueBatches(state, Number.POSITIVE_INFINITY, 0).due;
	return JSON.stringify({
		type: "scope.batch",
		scope: label,
		docs: batch?.docs ?? [],
		eventIds: events.map((e) => e.id),
		message: batch ? formatScopeBatch(batch) : "",
	});
}

function describeScope(scope: WatchScope): string {
	if (scope.kind === "file") return scope.path;
	if (scope.kind === "folder") return `folder ${scope.root}`;
	if (scope.kind === "view") return `view "${scope.name}"`;
	if (scope.kind === "workspace") return `every doc in ${scope.root}`;
	return "the docs open in mdly";
}

async function runWatch(args: string[]): Promise<number> {
	const parsed = parseWatchScope(args);
	if (typeof parsed === "string") {
		console.error(`${parsed}\n${MDLY_USAGE.join("\n")}`);
		return 2;
	}
	const appDataDir = flag(args, "--app-data") ?? defaultAppDataDir();
	const scope = await resolveCliScope(parsed, appDataDir);
	if (typeof scope === "string") {
		console.error(scope);
		return 2;
	}
	const meta = parseWatchMeta(args);
	if (typeof meta === "string") {
		console.error(`${meta}\n${MDLY_USAGE.join("\n")}`);
		return 2;
	}
	if (scope.kind === "workspace" || scope.kind === "folder")
		await ensureWorkspace(scope.root);
	if (scope.kind === "file") {
		// The agent is assumed to have read the doc as it is now; "send edits" diffs against this.
		const store = resolveDocStore(scope.path, appDataDir);
		if ((await readSeen(store.workspaceRoot, store.doc)) === null) {
			try {
				await writeSeen(
					store.workspaceRoot,
					store.doc,
					await fs.readFile(scope.path, "utf8"),
				);
			} catch {
				// doc missing: diffs start from empty
			}
		}
	}
	const sub = await registerSubscriber(appDataDir, {
		scope,
		name: flag(args, "--name") ?? "Agent",
		machine: flag(args, "--machine") ?? defaultMachineLabel(),
		meta,
	});
	const controller = new AbortController();
	const stop = () => controller.abort();
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
		process.on(signal, stop);
	process.stdout.on("error", stop); // EPIPE: reader is gone
	const initialParent = process.ppid;
	const heartbeat = setInterval(() => {
		// Over ssh without a TTY no SIGHUP arrives; the session shell dying re-parents us to launchd.
		if (initialParent !== 1 && process.ppid === 1) stop();
		void heartbeatSubscriber(appDataDir, sub).catch(() => undefined);
	}, HEARTBEAT_MS);
	// Folder/view: batch to one line per window; watch for the scope ending.
	const batched = scope.kind === "folder" || scope.kind === "view";
	let pending: { type: string; path: string; id: string }[] = [];
	const flush = () => {
		if (pending.length === 0) return;
		process.stdout.write(`${scopeBatchLine(describeScope(scope), pending)}\n`);
		pending = [];
	};
	const flusher = batched ? setInterval(flush, SCOPE_BATCH_WINDOW_MS) : null;
	const end = (message: string) => {
		process.stdout.write(
			`${JSON.stringify({ type: "scope.ended", message })}\n`,
		);
		stop();
	};
	const endCheck = batched
		? setInterval(() => {
				void scopeEnded(scope, appDataDir).then((m) => m && end(m));
			}, HEARTBEAT_MS)
		: null;
	try {
		await watchScope({
			appDataDir,
			scope,
			fromStart: args.includes("--from-start"),
			signal: controller.signal,
			onReady: () =>
				console.error(
					`watching ${describeScope(scope)} (subscriber ${sub.id}); events follow as JSON lines`,
				),
			onEvent: (event, absolutePath) => {
				if (batched)
					pending.push({ type: event.type, path: absolutePath, id: event.id });
				else
					process.stdout.write(
						`${JSON.stringify({ ...event, path: absolutePath })}\n`,
					);
			},
		});
	} finally {
		flush();
		if (flusher) clearInterval(flusher);
		if (endCheck) clearInterval(endCheck);
		clearInterval(heartbeat);
		await unregisterSubscriber(appDataDir, sub);
	}
	return 0;
}

/** Why a folder/view watch must end now, or null (app not running = keep waiting). */
async function scopeEnded(
	scope: WatchScope,
	appDataDir: string,
): Promise<string | null> {
	if (scope.kind === "folder") {
		const exists = await fs
			.stat(scope.root)
			.then((s) => s.isDirectory())
			.catch(() => false);
		return exists ? null : `folder ${scope.root} was renamed or deleted`;
	}
	if (scope.kind !== "view") return null;
	const { appRunning, view } = await readPublishedView(
		appDataDir,
		scope.workspace,
		scope.viewId,
	);
	if (!appRunning) return null;
	if (!view) return `view "${scope.name}" was deleted`;
	if (view.name !== scope.name)
		return `view "${scope.name}" was renamed to "${view.name}"`;
	return null;
}

export interface McpEndpoint {
	url: string;
	token: string;
}

export function defaultAppDataDir(): string {
	return path.join(os.homedir(), "Library", "Application Support", "mdly");
}

/** Reads the endpoint the running app published plus its bearer token. */
export async function readMcpEndpoint(
	appDataDir: string,
): Promise<McpEndpoint> {
	const read = async (name: string) =>
		JSON.parse(
			await fs.readFile(path.join(appDataDir, name), "utf8"),
		) as Record<string, unknown>;
	let url = "http://127.0.0.1:7331/mcp";
	try {
		const endpoint = await read("agent-mcp-endpoint.json");
		if (typeof endpoint.url === "string") url = endpoint.url;
	} catch {
		// app hasn't published one; use the default port
	}
	const access = await read("agent-access.json");
	if (typeof access.token !== "string")
		throw new Error("No agent token; is agent access on in mdly?");
	return { url, token: access.token };
}

/** Relays one JSON-RPC message; returns the response line(s) to print, or null for notifications. */
export async function relayMcpMessage(
	line: string,
	endpoint: McpEndpoint,
	fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
	let id: unknown = null;
	try {
		id = (JSON.parse(line) as { id?: unknown }).id ?? null;
	} catch {
		return JSON.stringify({
			jsonrpc: "2.0",
			id: null,
			error: { code: -32700, message: "Parse error" },
		});
	}
	try {
		const response = await fetchImpl(endpoint.url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				authorization: `Bearer ${endpoint.token}`,
			},
			body: line,
		});
		const body = (await response.text()).trim();
		if (!body) return null;
		if (!response.ok && id !== null && !body.startsWith("{")) {
			return JSON.stringify({
				jsonrpc: "2.0",
				id,
				error: { code: -32000, message: `mdly ${response.status}: ${body}` },
			});
		}
		return body;
	} catch (error) {
		if (id === null) return null;
		return JSON.stringify({
			jsonrpc: "2.0",
			id,
			error: {
				code: -32000,
				message: `mdly app unreachable (${error instanceof Error ? error.message : String(error)}). Is mdly running with agent access on?`,
			},
		});
	}
}

async function runMcp(args: string[]): Promise<number> {
	const appData = flag(args, "--app-data") ?? defaultAppDataDir();
	const lines = createInterface({ input: process.stdin });
	let queue = Promise.resolve();
	for await (const line of lines) {
		if (!line.trim()) continue;
		// Keep responses in request order.
		queue = queue.then(async () => {
			const endpoint = await readMcpEndpoint(appData).catch((e: Error) => e);
			const out =
				endpoint instanceof Error
					? JSON.stringify({
							jsonrpc: "2.0",
							id: safeId(line),
							error: { code: -32000, message: endpoint.message },
						})
					: await relayMcpMessage(line, endpoint);
			if (out) process.stdout.write(`${out}\n`);
		});
	}
	await queue;
	return 0;
}

function safeId(line: string): unknown {
	try {
		return (JSON.parse(line) as { id?: unknown }).id ?? null;
	} catch {
		return null;
	}
}

export async function runMdly(argv: string[]): Promise<number> {
	const [command, ...rest] = argv;
	if (command === "watch") return runWatch(rest);
	if (command === "mcp") return runMcp(rest);
	console.error(MDLY_USAGE.join("\n"));
	return command === "--help" || command === "-h" ? 0 : 2;
}

/** True when `argv1` (the script node was started with) is this module, by real
 * path, so the CLI runs under any file name: dist/mdly.js, the app-bundled
 * Resources/cli/mdly.js, or a symlinked bin. (A name regex here made a renamed
 * entry exit silently.) */
export function isEntryModule(
	argv1: string | undefined,
	moduleUrl: string,
): boolean {
	if (!argv1) return false;
	try {
		return realpathSync(argv1) === realpathSync(fileURLToPath(moduleUrl));
	} catch {
		return false;
	}
}

if (isEntryModule(process.argv[1], import.meta.url)) {
	runMdly(process.argv.slice(2)).then(
		(code) => process.exit(code),
		(error) => {
			console.error(error instanceof Error ? error.message : error);
			process.exit(1);
		},
	);
}
