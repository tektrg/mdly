/**
 * Scope watches: an agent watching a folder (recursive) or a saved view (the
 * docs its filter matches right now) for edits and comments. The app types
 * one batched line per pane per window into the agent's herdr pane.
 *
 * Pure parts (membership, ends, batching, message) plus a tiny per-workspace
 * store `<workspace>/.mdly/agent-hook/scope-watches.json`, so watches survive
 * an app restart. View membership is never computed here: the app evaluates
 * views with its own engine and hands the result in as a `ViewIndex`.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { hookDir } from "./events.js";

export type ScopeTarget =
	| { kind: "folder"; path: string }
	| { kind: "view"; viewId: string; viewName: string };

export interface ScopeWatchAgent {
	name: string;
	herdrPaneId: string;
	/** ssh host the pane lives on; absent = this Mac. */
	sshHost?: string;
	machine?: string;
	/** The agent's own actor id: its own activity never wakes it. */
	actorId?: string;
}

export interface ScopeWatch {
	id: string;
	workspaceRoot: string;
	target: ScopeTarget;
	agent: ScopeWatchAgent;
	createdAt: string;
}

/** A workspace's saved views by id, with the absolute paths each matches (when evaluated). */
export type ViewIndex = ReadonlyMap<
	string,
	{ name: string; paths: ReadonlySet<string> }
>;

function isInside(root: string, absolute: string): boolean {
	const relative = path.relative(root, absolute);
	return (
		relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
	);
}

export function scopeTargetCovers(
	target: ScopeTarget,
	absoluteDocPath: string,
	view?: { paths: ReadonlySet<string> },
): boolean {
	if (target.kind === "folder") return isInside(target.path, absoluteDocPath);
	return view?.paths.has(absoluteDocPath) ?? false;
}

export function watchesCovering(
	watches: readonly ScopeWatch[],
	absoluteDocPath: string,
	viewsFor: (workspaceRoot: string) => ViewIndex | undefined,
): ScopeWatch[] {
	return watches.filter((w) =>
		scopeTargetCovers(
			w.target,
			absoluteDocPath,
			w.target.kind === "view"
				? viewsFor(w.workspaceRoot)?.get(w.target.viewId)
				: undefined,
		),
	);
}

export function describeScopeTarget(target: ScopeTarget): string {
	return target.kind === "folder"
		? `folder ${target.path}`
		: `view "${target.viewName}"`;
}

export interface ScopeWatchEnd {
	reason: "folder-missing" | "view-deleted" | "view-renamed" | "pane-gone";
	message: string;
}

/**
 * Whether a watch must end. `views` undefined = membership unknown (the
 * workspace is not open in the app): the watch waits, it never ends on that.
 */
export function scopeWatchEnd(
	watch: ScopeWatch,
	facts: { folderExists?: boolean; views?: ViewIndex; paneAlive?: boolean },
): ScopeWatchEnd | null {
	const label = describeScopeTarget(watch.target);
	if (facts.paneAlive === false)
		return { reason: "pane-gone", message: `pane gone; ${label} unwatched` };
	if (watch.target.kind === "folder") {
		if (facts.folderExists === false)
			return {
				reason: "folder-missing",
				message: `[mdly] watch ended: ${label} was renamed or deleted. Watch the new folder if you still need it.`,
			};
		return null;
	}
	if (!facts.views) return null;
	const view = facts.views.get(watch.target.viewId);
	if (!view)
		return {
			reason: "view-deleted",
			message: `[mdly] watch ended: ${label} was deleted.`,
		};
	if (view.name !== watch.target.viewName)
		return {
			reason: "view-renamed",
			message: `[mdly] watch ended: ${label} was renamed to "${oneLine(view.name)}". Watch it again under the new name if you still need it.`,
		};
	return null;
}

// --- Batching -----------------------------------------------------------------

export type ActivityKind = "edit" | "comment" | "reply" | "sent";

export interface Activity {
	path: string;
	kind: ActivityKind;
	/** ms since epoch. */
	at: number;
}

type Counts = Record<ActivityKind, number>;

interface PendingBatch {
	firstAt: number;
	scopes: string[];
	docs: Map<string, Counts>;
}

export interface BatchState {
	readonly pending: ReadonlyMap<string, PendingBatch>;
}

export interface ReadyBatch {
	/** The pane key (one message per pane). */
	key: string;
	scopes: string[];
	docs: ({ path: string } & Counts)[];
}

export const SCOPE_BATCH_WINDOW_MS = 5_000;

export function createBatchState(): BatchState {
	return { pending: new Map() };
}

/** Returns a new state with the activity added to its pane's open batch. */
export function addActivity(
	state: BatchState,
	key: string,
	scopeLabel: string,
	activity: Activity,
): BatchState {
	const pending = new Map(state.pending);
	const prev = pending.get(key);
	const docs = new Map(prev?.docs ?? []);
	const counts = { ...(docs.get(activity.path) ?? zero()) };
	counts[activity.kind] += 1;
	docs.set(activity.path, counts);
	const scopes = prev?.scopes ?? [];
	pending.set(key, {
		firstAt: prev ? Math.min(prev.firstAt, activity.at) : activity.at,
		scopes: scopes.includes(scopeLabel) ? scopes : [...scopes, scopeLabel],
		docs,
	});
	return { pending };
}

function zero(): Counts {
	return { edit: 0, comment: 0, reply: 0, sent: 0 };
}

/** Batches whose window (from their first activity) has passed. */
export function takeDueBatches(
	state: BatchState,
	now: number,
	windowMs: number = SCOPE_BATCH_WINDOW_MS,
): { state: BatchState; due: ReadyBatch[] } {
	const pending = new Map(state.pending);
	const due: ReadyBatch[] = [];
	for (const [key, batch] of state.pending) {
		if (now - batch.firstAt < windowMs) continue;
		pending.delete(key);
		due.push({
			key,
			scopes: batch.scopes,
			docs: [...batch.docs].map(([p, c]) => ({ path: p, ...c })),
		});
	}
	return { state: { pending }, due };
}

function oneLine(value: string): string {
	// Control characters (newline = Enter in the pane) become spaces.
	return [...value]
		.map((ch) => {
			const code = ch.charCodeAt(0);
			return code < 0x20 || code === 0x7f ? " " : ch;
		})
		.join("");
}

function countText(c: Counts): string {
	const parts: string[] = [];
	if (c.edit) parts.push(`${c.edit} edit${c.edit === 1 ? "" : "s"}`);
	if (c.comment)
		parts.push(`${c.comment} comment${c.comment === 1 ? "" : "s"}`);
	if (c.reply) parts.push(`${c.reply} repl${c.reply === 1 ? "y" : "ies"}`);
	if (c.sent) parts.push("sent to you");
	return parts.join(", ");
}

/** The one line typed into the pane: which docs, counts, and how to read them. */
export function formatScopeBatch(batch: ReadyBatch, maxDocs = 8): string {
	const shown = batch.docs
		.slice(0, maxDocs)
		.map((d) => `${d.path} (${countText(d)})`);
	const more =
		batch.docs.length > maxDocs ? `, +${batch.docs.length - maxDocs} more` : "";
	const n = batch.docs.length;
	return oneLine(
		`[mdly] ${batch.scopes.join(" + ")}: ${n} doc${n === 1 ? "" : "s"} changed: ${shown.join(", ")}${more}. Read edits from the file; comments via mdly MCP list_threads path=<doc>, then read_thread.`,
	);
}

// --- View references (CLI) ----------------------------------------------------

export interface ViewRef {
	workspace: string;
	id: string;
	name: string;
}

/** A view by id, else by unique name (case-insensitive), optionally within one workspace. */
export function resolveViewRef(
	index: readonly ViewRef[],
	ref: string,
	workspace?: string,
): ViewRef | string {
	const pool = workspace
		? index.filter((v) => v.workspace === path.resolve(workspace))
		: index;
	const byId = pool.find((v) => v.id === ref);
	if (byId) return byId;
	const byName = pool.filter((v) => v.name.toLowerCase() === ref.toLowerCase());
	if (byName.length === 1) return byName[0];
	if (byName.length > 1)
		return `"${ref}" matches ${byName.length} views (${byName.map((v) => v.workspace).join(", ")}); pass its id or --in <workspace>.`;
	return `No saved view "${ref}" in a workspace open in mdly.`;
}

// --- Per-workspace store --------------------------------------------------------

export function scopeWatchesPath(workspaceRoot: string): string {
	return path.join(hookDir(workspaceRoot), "scope-watches.json");
}

export async function readScopeWatches(
	workspaceRoot: string,
): Promise<ScopeWatch[]> {
	try {
		const parsed = JSON.parse(
			await fs.readFile(scopeWatchesPath(workspaceRoot), "utf8"),
		) as { watches?: unknown };
		return Array.isArray(parsed.watches)
			? (parsed.watches as ScopeWatch[]).filter(
					(w) => w?.id && w.target && w.agent?.herdrPaneId,
				)
			: [];
	} catch {
		return [];
	}
}

async function writeScopeWatches(
	workspaceRoot: string,
	watches: readonly ScopeWatch[],
): Promise<void> {
	const file = scopeWatchesPath(workspaceRoot);
	await fs.mkdir(path.dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.tmp`;
	await fs.writeFile(tmp, JSON.stringify({ v: 1, watches }, null, 2));
	await fs.rename(tmp, file);
}

const sameScope = (a: ScopeTarget, b: ScopeTarget) =>
	a.kind === "folder"
		? b.kind === "folder" && a.path === b.path
		: b.kind === "view" && a.viewId === b.viewId;

/** Adds a watch; the same pane re-watching the same scope replaces its old entry. */
export async function addScopeWatch(
	workspaceRoot: string,
	watch: ScopeWatch,
): Promise<void> {
	const rest = (await readScopeWatches(workspaceRoot)).filter(
		(w) =>
			!(
				w.agent.herdrPaneId === watch.agent.herdrPaneId &&
				w.agent.sshHost === watch.agent.sshHost &&
				sameScope(w.target, watch.target)
			),
	);
	await writeScopeWatches(workspaceRoot, [...rest, watch]);
}

export async function removeScopeWatch(
	workspaceRoot: string,
	id: string,
): Promise<boolean> {
	const all = await readScopeWatches(workspaceRoot);
	const rest = all.filter((w) => w.id !== id);
	if (rest.length === all.length) return false;
	await writeScopeWatches(workspaceRoot, rest);
	return true;
}
