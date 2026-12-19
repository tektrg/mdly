import {
	CloudflareResponseError,
	createCloudflareBackend,
	createCloudflareSubscriber,
	getFileContent,
	listFileMetadata,
	type WebSocketLike,
} from "@mdly/cloudflare-client";
import {
	INITIAL_SYNC,
	nextAction,
	planCatchUp,
	type ServerRow,
	type SyncEvent,
	type SyncState,
	syncReducer,
} from "@mdly/team-view";
import { bodiesToEvict, pinnedToRefresh } from "../model/cachePolicy";
import * as cache from "./cache";
import { authOf, type Session } from "./session";

/**
 * Runtime for one open workspace: owns its SyncState (the pure reducer in
 * @mdly/team-view decides every transition; this only performs effects),
 * the live WebSocket while foregrounded, and the retry timer. Screens read
 * the cache directly and subscribe here for "something changed" + status.
 */
/** Synced workspace field settings (`review:` options); see @hubble.md/sync. */
export const SCHEMA_PATH = ".hubble/schema.json";
/** The Mac's saved views (synced sidecar): kept fresh like the schema. */
export const VIEWS_PATH = ".hubble/views.json";
/** The Mac's workspace theme (synced sidecar): colours, fonts, spacing, radius. */
export const THEME_PATH = ".hubble/theme.json";
/** Small `.hubble` files kept fresh and never evicted. */
const KEPT_SIDECARS = [SCHEMA_PATH, VIEWS_PATH, THEME_PATH];

export type SyncListener = (state: SyncState, dataVersion: number) => void;

export class WorkspaceSync {
	private state: SyncState = INITIAL_SYNC;
	private dataVersion = 0;
	private listeners = new Set<SyncListener>();
	private timer: ReturnType<typeof setTimeout> | null = null;
	private unsubscribeSocket: (() => void) | null = null;
	private subscriber: ReturnType<typeof createCloudflareSubscriber> | null =
		null;
	private running = false;
	private disposed = false;

	constructor(
		readonly session: Session,
		readonly workspaceId: string,
	) {}

	get current(): SyncState {
		return this.state;
	}

	subscribe(listener: SyncListener): () => void {
		this.listeners.add(listener);
		listener(this.state, this.dataVersion);
		return () => this.listeners.delete(listener);
	}

	dispatch(event: SyncEvent): void {
		if (this.disposed) return;
		const next = syncReducer(this.state, event);
		if (next === this.state) return;
		this.state = next;
		for (const l of this.listeners) l(this.state, this.dataVersion);
		this.perform();
	}

	private notifyData(): void {
		this.dataVersion++;
		for (const l of this.listeners) l(this.state, this.dataVersion);
	}

	private perform(): void {
		const action = nextAction(this.state);
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		if (action.kind === "wait") {
			const jitter = Math.random() * 250;
			this.timer = setTimeout(
				() => this.dispatch({ type: "retryDue" }),
				Math.max(0, action.untilMs - Date.now()) + jitter,
			);
		} else if (action.kind === "fetch" && !this.running) {
			void this.fetchOnce();
		}
	}

	/** One catch-up pass: delta listing → cache, then assets, pinned bodies, eviction. */
	private async fetchOnce(): Promise<void> {
		this.running = true;
		try {
			const ws = this.workspaceId;
			const options = {
				baseUrl: this.session.baseUrl,
				auth: authOf(this.session),
			};
			const cursor = await cache.workspaceCursor(ws);
			const since = cursor?.since ?? 0;
			const listed = await listFileMetadata(
				options,
				ws,
				since > 0 ? since : undefined,
			);
			const delta: ServerRow[] = listed.map((f) => ({
				path: f.path,
				contentHash: f.contentHash,
				updatedAt: f.updatedAt,
				deleted: f.deleted,
				content: f.contentOmitted ? null : f.content,
				size: f.size ?? null,
				updatedByName: f.updatedByName ?? null,
			}));
			const plan = planCatchUp(await cache.cachedRows(ws), delta, since);
			await cache.applyCatchUp(
				ws,
				plan.upserts,
				plan.deletes,
				plan.nextSince,
				Date.now(),
			);

			const backend = createCloudflareBackend(options);
			await cache.replaceAssets(ws, await backend.getAssets(ws));

			const rows = await cache.bodyRows(ws);
			for (const path of pinnedToRefresh(rows)) {
				const file = await getFileContent(options, ws, path);
				if (file)
					await cache.storeBody(ws, path, file.content, file.contentHash);
			}
			// Field settings (review options), saved views and the theme: small, always kept fresh.
			for (const sidecar of KEPT_SIDECARS) {
				const row = await cache.docBody(ws, sidecar);
				if (!row || row.bodyHash === row.contentHash) continue;
				const file = await getFileContent(options, ws, sidecar);
				if (file && !file.deleted)
					await cache.storeBody(ws, sidecar, file.content, file.contentHash);
			}
			const evict = bodiesToEvict(rows).filter(
				(p) => !KEPT_SIDECARS.includes(p),
			);
			if (evict.length) await cache.dropBodies(ws, evict);

			this.running = false;
			if (listed.length > 0 || evict.length > 0) this.notifyData();
			this.dispatch({ type: "succeeded", at: Date.now() });
		} catch (error) {
			this.running = false;
			this.dispatch(classify(error));
		}
	}

	/** Foreground: open the live socket and catch up. */
	resume(): void {
		this.dispatch({ type: "start" });
		if (this.unsubscribeSocket) return;
		this.subscriber = createCloudflareSubscriber({
			baseUrl: this.session.baseUrl,
			auth: authOf(this.session),
			// React Native's WebSocket accepts handshake headers (3rd arg),
			// which the bearer token needs.
			webSocketFactory: (url, opts) =>
				new (
					WebSocket as unknown as new (
						u: string,
						p: undefined,
						o: { headers?: Record<string, string> },
					) => WebSocketLike
				)(url, undefined, { headers: opts.headers }),
		});
		this.unsubscribeSocket = this.subscriber.onFilesChanged(
			this.workspaceId,
			() => {
				this.dispatch({ type: "socket", open: true });
				this.dispatch({ type: "changed" });
			},
			() => this.dispatch({ type: "socket", open: false }),
		);
		// Live as soon as the socket opens: the server no longer echoes a
		// version per heartbeat, so "a change arrived" can't stand in for it.
		const offConnection = this.subscriber.onConnectionChange?.(
			this.workspaceId,
			(open) => this.dispatch({ type: "socket", open }),
		);
		const offFiles = this.unsubscribeSocket;
		this.unsubscribeSocket = () => {
			offConnection?.();
			offFiles();
		};
	}

	/** Background: close the socket (iOS would kill it anyway); cache stays. */
	pause(): void {
		this.unsubscribeSocket?.();
		this.unsubscribeSocket = null;
		void this.subscriber?.close();
		this.subscriber = null;
		this.dispatch({ type: "socket", open: false });
	}

	setOnline(online: boolean): void {
		this.dispatch({ type: "network", online });
	}

	refresh(): void {
		this.dispatch({ type: "changed" });
	}

	/** The cache changed locally (this phone's own write): re-read now, then catch up. */
	written(): void {
		this.notifyData();
		this.refresh();
	}

	/** Fetch-on-open for one note; stores the body. Null = gone on the server. */
	async fetchBody(path: string): Promise<string | null> {
		const options = {
			baseUrl: this.session.baseUrl,
			auth: authOf(this.session),
		};
		try {
			const file = await getFileContent(options, this.workspaceId, path);
			if (!file) return null;
			await cache.storeBody(
				this.workspaceId,
				path,
				file.content,
				file.contentHash,
			);
			return file.content;
		} catch (error) {
			const event = classify(error);
			if (event.type !== "failed") this.dispatch(event);
			throw error;
		}
	}

	/**
	 * Fetches front matter for notes a view needs but the phone never saw
	 * (online only, newest first, capped). Returns how many arrived.
	 */
	async fillProps(paths: readonly string[], cap = 300): Promise<number> {
		const options = {
			baseUrl: this.session.baseUrl,
			auth: authOf(this.session),
		};
		let done = 0;
		for (const path of paths.slice(0, cap)) {
			if (this.disposed) break;
			const file = await getFileContent(options, this.workspaceId, path);
			if (!file || file.deleted) continue;
			await cache.storeProps(
				this.workspaceId,
				path,
				file.content,
				file.contentHash,
			);
			done++;
		}
		if (done > 0) this.notifyData();
		return done;
	}

	dispose(): void {
		this.pause();
		if (this.timer) clearTimeout(this.timer);
		this.disposed = true;
		this.listeners.clear();
	}
}

function classify(error: unknown): SyncEvent {
	if (error instanceof CloudflareResponseError) {
		if (error.status === 401) return { type: "unauthorized" };
		if (error.status === 403) return { type: "forbidden" };
	}
	return {
		type: "failed",
		at: Date.now(),
		error: error instanceof Error ? error.message : String(error),
	};
}
