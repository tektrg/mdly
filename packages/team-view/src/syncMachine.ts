/**
 * The phone's one sync status owner (offline-first reader). Screens render
 * from the cache regardless; this only says how fresh it is and what the
 * app is doing about it. Pure reducer — the app runtime performs the
 * effects (`nextAction`).
 *
 *   idle ──start──▶ syncing ──ok──▶ live (socket open) / fresh
 *   syncing ──changed──▶ syncing(again) ──ok──▶ syncing (one more pass)
 *   syncing ──fail──▶ waiting(retry at T, attempt n) ──timer──▶ syncing
 *   any ──offline──▶ offline ──online──▶ syncing
 *   any ──unauthorized──▶ signedOut (terminal until sign-in)
 */
export type SyncState =
	| { status: "idle"; lastSyncedAt: number | null }
	| {
			status: "syncing";
			lastSyncedAt: number | null;
			attempt: number;
			/** A change arrived mid-fetch: fetch once more right after. */
			again: boolean;
	  }
	| { status: "fresh"; lastSyncedAt: number; live: boolean }
	| {
			status: "waiting";
			lastSyncedAt: number | null;
			attempt: number;
			retryAt: number;
			error: string;
	  }
	| { status: "offline"; lastSyncedAt: number | null }
	| { status: "signedOut"; lastSyncedAt: number | null }
	| { status: "removed"; lastSyncedAt: number | null };

export type SyncEvent =
	| { type: "start" }
	| { type: "changed" }
	| { type: "succeeded"; at: number }
	| { type: "failed"; at: number; error: string }
	| { type: "retryDue" }
	| { type: "socket"; open: boolean }
	| { type: "network"; online: boolean }
	| { type: "unauthorized" }
	| { type: "forbidden" };

export const INITIAL_SYNC: SyncState = { status: "idle", lastSyncedAt: null };

const BASE_MS = 1000;
const MAX_MS = 60_000;

/** Exponential backoff, capped; deterministic (jitter is the runtime's job). */
export function backoffMs(attempt: number): number {
	return Math.min(MAX_MS, BASE_MS * 2 ** Math.max(0, attempt - 1));
}

export function syncReducer(state: SyncState, event: SyncEvent): SyncState {
	const last = state.lastSyncedAt;
	if (state.status === "signedOut" || state.status === "removed") return state;
	switch (event.type) {
		case "unauthorized":
			return { status: "signedOut", lastSyncedAt: last };
		case "forbidden":
			return { status: "removed", lastSyncedAt: last };
		case "network":
			if (!event.online) return { status: "offline", lastSyncedAt: last };
			return state.status === "offline"
				? { status: "syncing", lastSyncedAt: last, attempt: 1, again: false }
				: state;
		case "start":
		case "changed":
		case "retryDue":
			if (state.status === "offline") return state;
			if (state.status === "syncing")
				return event.type === "changed" && !state.again
					? { ...state, again: true }
					: state;
			return {
				status: "syncing",
				lastSyncedAt: last,
				attempt: state.status === "waiting" ? state.attempt + 1 : 1,
				again: false,
			};
		case "succeeded":
			if (state.status !== "syncing") return state;
			if (state.again)
				return {
					status: "syncing",
					lastSyncedAt: event.at,
					attempt: 1,
					again: false,
				};
			return { status: "fresh", lastSyncedAt: event.at, live: false };
		case "failed": {
			if (state.status !== "syncing") return state;
			return {
				status: "waiting",
				lastSyncedAt: last,
				attempt: state.attempt,
				retryAt: event.at + backoffMs(state.attempt),
				error: event.error,
			};
		}
		case "socket":
			// Live-ness only matters once fresh; a socket that opens while
			// fetching is picked up by the next "socket" event or change.
			return state.status === "fresh" ? { ...state, live: event.open } : state;
	}
}

/** What the runtime should do now. */
export function nextAction(
	state: SyncState,
): { kind: "fetch" } | { kind: "wait"; untilMs: number } | { kind: "none" } {
	if (state.status === "syncing") return { kind: "fetch" };
	if (state.status === "waiting")
		return { kind: "wait", untilMs: state.retryAt };
	return { kind: "none" };
}

const STALE_MS = 5 * 60_000;

/** The banner the screens show (null = nothing to say). */
export function syncBanner(
	state: SyncState,
	now: number,
): { tone: "warn" | "park" | "need"; text: string } | null {
	const age = state.lastSyncedAt === null ? null : now - state.lastSyncedAt;
	const ago = age === null ? "never synced" : `updated ${agoLabel(age)}`;
	switch (state.status) {
		case "offline":
			return { tone: "park", text: `Offline — showing saved copy, ${ago}` };
		case "waiting":
			return {
				tone: "warn",
				text: `Can't reach the server — retrying (${ago})`,
			};
		case "signedOut":
			return { tone: "need", text: "Signed out — sign in again to sync" };
		case "removed":
			return {
				tone: "need",
				text: "You no longer have access to this workspace",
			};
		case "fresh":
			return !state.live && age !== null && age > STALE_MS
				? { tone: "park", text: `Not live — ${ago}` }
				: null;
		default:
			return null;
	}
}

export function agoLabel(ms: number): string {
	const s = Math.max(0, Math.round(ms / 1000));
	if (s < 60) return "just now";
	const m = Math.round(s / 60);
	if (m < 60) return `${m}m ago`;
	const h = Math.round(m / 60);
	if (h < 24) return `${h}h ago`;
	return `${Math.round(h / 24)}d ago`;
}
