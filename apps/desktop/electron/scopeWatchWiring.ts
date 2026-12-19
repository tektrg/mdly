/**
 * Main-process side of scope watches (`@mdly/agent-hook` scopeWatch): an agent
 * watching a folder or a saved view. Inputs are the app's existing choke
 * points (human writes incl. teammates pulled by cloud sync, human comments,
 * "Send to agent"); no new file watchers. Output:
 * - MCP watches (persisted per workspace, with a herdr pane): one batched
 *   line per pane per ~5 s, typed into the pane by `deliver`;
 * - `mdly watch --folder/--view` processes: a `doc.changed` event on the
 *   doc's stream (comments are already there), which the CLI batches itself.
 * No Electron imports, so it is unit-testable.
 */
import { existsSync } from "node:fs";
import {
	type ActivityKind,
	addActivity,
	addScopeWatch,
	type BatchState,
	createBatchState,
	describeScopeTarget,
	formatScopeBatch,
	listLiveSubscribers,
	type PublishedView,
	readScopeWatches,
	removeScopeWatch,
	type ScopeWatch,
	type Subscriber,
	scopeWantsEdits,
	scopeWatchEnd,
	subscriberCovers,
	takeDueBatches,
	type ViewIndex,
	watchesCovering,
	writeViewIndex,
} from "@mdly/agent-hook";
import { isMe } from "@mdly/team-view";

export type Actor = { kind: "human" | "agent"; id: string } | null;

export type DeliverResult = "ok" | "gone" | "failed";

export interface ScopeWatchDeps {
	appDataDir: string;
	/** Workspace roots whose `.mdly/agent-hook/scope-watches.json` hold watches. */
	workspaces: () => Iterable<string>;
	/** Types one line into a pane; "gone" = the pane no longer exists. */
	deliver: (agent: ScopeWatch["agent"], line: string) => Promise<DeliverResult>;
	/** Appends a `doc.changed` event to the doc's stream (for CLI scope watchers). */
	emitDocChanged: (absolutePath: string, actor: Actor) => Promise<void>;
	/** Watches were added/removed/ended: the UI re-reads. */
	changed?: () => void;
	now?: () => number;
	folderExists?: (p: string) => boolean;
	listLive?: () => Promise<Subscriber[]>;
}

/** True when the activity is the watching agent's own (reuses the comment identity rule). */
export function isOwnActivity(watch: ScopeWatch, actor: Actor): boolean {
	if (!actor || !watch.agent.actorId) return false;
	return isMe(
		{ kind: actor.kind, id: actor.id, label: "" },
		{ kind: "agent", id: watch.agent.actorId, label: watch.agent.name },
	);
}

const paneKey = (a: ScopeWatch["agent"]) =>
	`${a.sshHost ?? ""}\0${a.herdrPaneId}`;

export function createScopeWatchService(deps: ScopeWatchDeps) {
	const now = deps.now ?? Date.now;
	const folderExists = deps.folderExists ?? existsSync;
	const listLive =
		deps.listLive ?? (() => listLiveSubscribers(deps.appDataDir));
	const views = new Map<string, ViewIndex>();
	let batches: BatchState = createBatchState();
	/** The pane each pending batch goes to. */
	const agents = new Map<string, ScopeWatch["agent"]>();
	let liveCache: { at: number; subs: Subscriber[] } | null = null;

	async function allWatches(): Promise<ScopeWatch[]> {
		const out: ScopeWatch[] = [];
		for (const root of new Set(deps.workspaces()))
			out.push(...(await readScopeWatches(root)));
		return out;
	}

	async function liveScopeSubscribers(): Promise<Subscriber[]> {
		if (!liveCache || now() - liveCache.at > 3_000)
			liveCache = { at: now(), subs: await listLive() };
		return liveCache.subs.filter((s) => scopeWantsEdits(s.scope));
	}

	const viewPaths = (workspace: string, viewId: string) =>
		views.get(workspace)?.get(viewId)?.paths;

	async function covering(absolutePath: string) {
		return watchesCovering(await allWatches(), absolutePath, (ws) =>
			views.get(ws),
		);
	}

	async function onActivity(
		absolutePath: string,
		kind: ActivityKind,
		actor: Actor,
	): Promise<void> {
		for (const watch of await covering(absolutePath)) {
			if (isOwnActivity(watch, actor)) continue;
			const key = paneKey(watch.agent);
			agents.set(key, watch.agent);
			batches = addActivity(batches, key, describeScopeTarget(watch.target), {
				path: absolutePath,
				kind,
				at: now(),
			});
		}
		if (kind !== "edit") return;
		const cli = (await liveScopeSubscribers()).some((s) =>
			subscriberCovers(s, absolutePath, [], viewPaths),
		);
		if (cli) await deps.emitDocChanged(absolutePath, actor);
	}

	/** Flushes due batches and ends watches whose scope or pane is gone. */
	async function tick(): Promise<void> {
		const taken = takeDueBatches(batches, now());
		batches = taken.state;
		const gonePanes = new Set<string>();
		for (const batch of taken.due) {
			const agent = agents.get(batch.key);
			agents.delete(batch.key);
			if (!agent) continue;
			const result = await deps
				.deliver(agent, formatScopeBatch(batch))
				.catch((): DeliverResult => "failed");
			if (result === "gone") gonePanes.add(batch.key);
		}
		let changed = false;
		for (const watch of await allWatches()) {
			const end = scopeWatchEnd(watch, {
				paneAlive: !gonePanes.has(paneKey(watch.agent)),
				folderExists:
					watch.target.kind === "folder"
						? folderExists(watch.target.path)
						: undefined,
				views: views.get(watch.workspaceRoot),
			});
			if (!end) continue;
			await removeScopeWatch(watch.workspaceRoot, watch.id);
			changed = true;
			if (end.reason !== "pane-gone")
				await deps.deliver(watch.agent, end.message).catch(() => "failed");
		}
		if (changed) deps.changed?.();
	}

	return {
		onActivity,
		tick,
		list: allWatches,
		async add(watch: ScopeWatch) {
			await addScopeWatch(watch.workspaceRoot, watch);
			deps.changed?.();
		},
		async remove(workspaceRoot: string, id: string) {
			const removed = await removeScopeWatch(workspaceRoot, id);
			if (removed) deps.changed?.();
			return removed;
		},
		/** View ids whose membership the renderer must publish (MCP + CLI watchers). */
		async watchedViewIds(workspaceRoot: string): Promise<string[]> {
			const ids = new Set<string>();
			for (const w of await readScopeWatches(workspaceRoot))
				if (w.target.kind === "view") ids.add(w.target.viewId);
			for (const s of await listLive())
				if (s.scope.kind === "view" && s.scope.workspace === workspaceRoot)
					ids.add(s.scope.viewId);
			return [...ids];
		},
		/** The renderer evaluated the workspace's views (paths only for watched ones). */
		async setViews(workspaceRoot: string, published: PublishedView[]) {
			views.set(
				workspaceRoot,
				new Map(
					published.map((v) => [
						v.id,
						{ name: v.name, paths: new Set(v.paths ?? []) },
					]),
				),
			);
			await writeViewIndex(deps.appDataDir, workspaceRoot, published);
		},
		/**
		 * "Send to agent" found no file-level listener: route it to the scope
		 * watchers covering the doc. True when at least one will get it.
		 */
		async routeSend(absolutePath: string): Promise<boolean> {
			const found = await covering(absolutePath);
			for (const w of found) {
				const key = paneKey(w.agent);
				agents.set(key, w.agent);
				batches = addActivity(batches, key, describeScopeTarget(w.target), {
					path: absolutePath,
					kind: "sent",
					at: now() - 60_000, // sent on purpose: goes out on the next tick
				});
			}
			return found.length > 0;
		},
		/** The newest scope watch covering a doc (the agent bar names it). */
		async agentFor(absolutePath: string): Promise<ScopeWatch | null> {
			const found = await covering(absolutePath);
			return (
				found.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
			);
		},
	};
}

export type ScopeWatchService = ReturnType<typeof createScopeWatchService>;
