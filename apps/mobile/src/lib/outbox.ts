import {
	CloudflareResponseError,
	createCloudflareBackend,
	getFileContent,
	registerDeviceSlot,
} from "@mdly/cloudflare-client";
import {
	EMPTY_OUTBOX,
	nextToSend,
	type OutboxEntry,
	type OutboxEvent,
	type OutboxOp,
	type OutboxState,
	outboxReducer,
	planSend,
	type ServerCopy,
	sendFailureKind,
	sendFailureMessage,
	sha256Hex,
	slotCommentLogPath,
} from "@mdly/team-view";
import NetInfo from "@react-native-community/netinfo";
import * as SecureStore from "expo-secure-store";
import * as cache from "./cache";
import { authOf, type Session } from "./session";

/**
 * Runtime for the phone's write outbox. The pure reducer in @mdly/team-view
 * decides every status change; this class persists the entries (SQLite),
 * watches connectivity, and performs the one send `nextToSend` names.
 * Screens subscribe for the state (optimistic overlay + per-write status).
 */
export type OutboxListener = (state: OutboxState) => void;

const DEVICE_KEY = "mdly.deviceId";
/** Conflict re-plans per send before giving up for this attempt (deferred). */
const MAX_REPLANS = 4;

async function phoneDeviceId(): Promise<string> {
	const existing = await SecureStore.getItemAsync(DEVICE_KEY);
	if (existing) return existing;
	let id = "phone-";
	for (let i = 0; i < 20; i++)
		id += Math.floor(Math.random() * 36).toString(36);
	await SecureStore.setItemAsync(DEVICE_KEY, id);
	return id;
}

function conflictCopy(error: unknown): ServerCopy | undefined {
	if (
		!(error instanceof CloudflareResponseError) ||
		error.status !== 409 ||
		error.code !== "WRITE_CONFLICT"
	)
		return undefined;
	const d = error.details as
		| { currentContentHash?: unknown; content?: unknown }
		| undefined;
	return typeof d?.currentContentHash === "string" &&
		typeof d.content === "string"
		? { content: d.content, contentHash: d.currentContentHash }
		: undefined;
}

class SendError extends Error {
	constructor(
		readonly kind: "defer" | "fail",
		message: string,
	) {
		super(message);
	}
}

export class Outbox {
	private state: OutboxState = EMPTY_OUTBOX;
	private listeners = new Set<OutboxListener>();
	private online = true;
	private loaded = false;
	private pumping = false;
	private disposed = false;
	private retryTimer: ReturnType<typeof setTimeout> | null = null;
	private unsubscribeNet: (() => void) | null = null;
	private saveChain: Promise<void> = Promise.resolve();
	/** Called after a write lands so screens re-read the cache. */
	onWritten: ((ws: string) => void) | null = null;

	constructor(readonly session: Session) {
		void this.load();
		this.unsubscribeNet = NetInfo.addEventListener((s) => {
			const online = s.isConnected !== false;
			if (online === this.online) return;
			this.online = online;
			if (online) this.pump();
		});
	}

	get current(): OutboxState {
		return this.state;
	}

	subscribe(listener: OutboxListener): () => void {
		this.listeners.add(listener);
		listener(this.state);
		return () => this.listeners.delete(listener);
	}

	private async load() {
		const raw = await cache.loadOutbox();
		const entries: OutboxEntry[] = [];
		for (const json of raw) {
			try {
				entries.push(JSON.parse(json) as OutboxEntry);
			} catch {
				// A corrupt row can't be sent; dropping it beats blocking the queue.
			}
		}
		// Writes queued before the load finished are kept after the restored ones.
		const early = this.state.entries;
		this.state = outboxReducer(EMPTY_OUTBOX, { type: "restore", entries });
		for (const e of early)
			this.state = outboxReducer(this.state, { type: "enqueue", op: e });
		this.loaded = true;
		this.emit();
		this.pump();
	}

	private emit() {
		for (const l of this.listeners) l(this.state);
		const snapshot = this.state.entries.map((e) => ({
			id: e.id,
			json: JSON.stringify(e),
		}));
		// Serialized so an older snapshot can never land after a newer one.
		this.saveChain = this.saveChain
			.then(() => cache.saveOutbox(snapshot))
			.catch(() => {});
	}

	dispatch(event: OutboxEvent): void {
		if (this.disposed) return;
		const next = outboxReducer(this.state, event);
		if (next === this.state) return;
		this.state = next;
		this.emit();
		this.pump();
	}

	enqueue(op: OutboxOp): void {
		this.dispatch({ type: "enqueue", op });
	}

	private pump(): void {
		if (!this.loaded || this.pumping || this.disposed) return;
		const entry = nextToSend(this.state, this.online);
		if (!entry) return;
		this.pumping = true;
		this.state = outboxReducer(this.state, { type: "started", id: entry.id });
		this.emit();
		void this.send(entry).then(
			(outcome) => {
				this.pumping = false;
				this.dispatch(outcome);
				// Landed, or the server showed us a newer copy: catch up so screens show it.
				if (outcome.type === "sent" || outcome.type === "conflict")
					this.onWritten?.(entry.ws);
				if (outcome.type === "deferred") this.scheduleRetry(entry.attempts);
				this.pump();
			},
			() => {
				this.pumping = false;
			},
		);
	}

	private scheduleRetry(attempts: number) {
		if (this.retryTimer) clearTimeout(this.retryTimer);
		const delay = Math.min(60_000, 2_000 * 2 ** attempts);
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null;
			this.pump();
		}, delay);
	}

	private options() {
		return { baseUrl: this.session.baseUrl, auth: authOf(this.session) };
	}

	private async serverCopy(ws: string, path: string): Promise<ServerCopy> {
		const file = await getFileContent(this.options(), ws, path);
		return file && !file.deleted
			? { content: file.content, contentHash: file.contentHash }
			: null;
	}

	private async slotFor(ws: string, deviceId: string): Promise<number> {
		const cached = await cache.cachedSlot(ws);
		if (cached !== null) return cached;
		const slot = await registerDeviceSlot({
			...this.options(),
			workspaceId: ws,
			deviceId,
			label: "mdly Mobile",
		});
		await cache.storeSlot(ws, slot);
		return slot;
	}

	/** Performs one send; resolves to the reducer event describing the outcome. */
	private async send(entry: OutboxEntry): Promise<OutboxEvent> {
		try {
			const deviceId = await phoneDeviceId();
			const path =
				entry.kind === "comment"
					? slotCommentLogPath(
							"",
							entry.docId,
							await this.slotFor(entry.ws, deviceId),
						)
					: entry.path;
			let current = await this.serverCopy(entry.ws, path);
			for (let attempt = 0; attempt < MAX_REPLANS; attempt++) {
				const plan = planSend(entry, current);
				if (plan.kind === "done") return { type: "sent", id: entry.id };
				if (plan.kind === "gone")
					return {
						type: "failed",
						id: entry.id,
						error: "This note was deleted or moved.",
					};
				if (plan.kind === "conflict")
					return {
						type: "conflict",
						id: entry.id,
						theirValue: plan.theirValue,
					};
				const contentHash = sha256Hex(plan.content);
				try {
					await createCloudflareBackend(this.options()).pushFile({
						workspaceId: entry.ws,
						path,
						content: plan.content,
						contentHash,
						deviceId,
						expectedContentHash: plan.expectedContentHash,
					});
					await cache.storeWritten(
						entry.ws,
						path,
						plan.content,
						contentHash,
						this.session.user.displayName,
					);
					return { type: "sent", id: entry.id };
				} catch (error) {
					const theirs = conflictCopy(error);
					if (theirs === undefined) throw error;
					current = theirs; // someone wrote first: re-plan on their copy
				}
			}
			throw new SendError("defer", "The note keeps changing; will try again.");
		} catch (error) {
			if (error instanceof SendError)
				return error.kind === "defer"
					? { type: "deferred", id: entry.id, error: error.message }
					: { type: "failed", id: entry.id, error: error.message };
			if (error instanceof CloudflareResponseError) {
				const message = sendFailureMessage(error.status, error.message);
				if (error.status === 403 && error.code === "SLOT_INVARIANT_VIOLATION") {
					// The slot was re-assigned (workspace reset): register again next time.
					await cache.clearSlot(entry.ws).catch(() => {});
				}
				return sendFailureKind(error.status) === "defer"
					? { type: "deferred", id: entry.id, error: message }
					: { type: "failed", id: entry.id, error: message };
			}
			return {
				type: "deferred",
				id: entry.id,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	}

	dispose(): void {
		this.disposed = true;
		this.unsubscribeNet?.();
		if (this.retryTimer) clearTimeout(this.retryTimer);
		this.listeners.clear();
	}
}
