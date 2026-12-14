import { afterEach, describe, expect, it, vi } from "vitest";
import {
	createCloudflareSubscriber,
	FALLBACK_POLL_BASE_MS,
	FALLBACK_POLL_MAX_MS,
	type WebSocketFactory,
	type WebSocketLike,
} from "./subscriber.js";

/**
 * Sync efficiency fix 2, client half: a healthy socket answered by "pong"
 * costs no HTTP and fires no listener; repeated equal versions (an old
 * server's ping echo) notify once; while the socket is down the client
 * polls /api/version slowly with backoff, and stops once it reconnects.
 */

type Fake = {
	socket: WebSocketLike;
	open(): void;
	message(data: string): void;
	drop(): void;
	sent: string[];
};

function fakeFactory(opts: { reply: "pong" | "none" }) {
	const sockets: Fake[] = [];
	const factory: WebSocketFactory = () => {
		const listeners: Record<string, Set<(e: unknown) => void>> = {
			open: new Set(),
			message: new Set(),
			close: new Set(),
			error: new Set(),
		};
		let state = 0;
		const sent: string[] = [];
		const dispatch = (type: string, e: unknown) => {
			for (const l of [...(listeners[type] ?? [])]) l(e);
		};
		const socket: WebSocketLike = {
			addEventListener: (t, l) => listeners[t]?.add(l),
			removeEventListener: (t, l) => listeners[t]?.delete(l),
			send(data) {
				sent.push(data);
				if (data === "ping" && opts.reply === "pong")
					dispatch("message", { data: "pong" });
			},
			close() {
				state = 3;
			},
			get readyState() {
				return state;
			},
		};
		const fake: Fake = {
			socket,
			sent,
			open() {
				state = 1;
				dispatch("open", {});
			},
			message(data) {
				dispatch("message", { data });
			},
			drop() {
				state = 3;
				dispatch("close", {});
			},
		};
		sockets.push(fake);
		return socket;
	};
	return { factory, sockets };
}

async function flush() {
	for (let i = 0; i < 10; i++) await Promise.resolve();
}

function versionFetch(version: () => number) {
	return vi.spyOn(globalThis, "fetch").mockImplementation(
		async () =>
			new Response(JSON.stringify({ version: version() }), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
	);
}

const BASE = "https://fake.mdly.test";
const WS = "ws-idle";

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("idle socket costs nothing (fix 2)", () => {
	it("pongs keep a healthy socket alive with zero HTTP calls and zero notifications", async () => {
		vi.useFakeTimers();
		const fetchMock = versionFetch(() => 1);
		const { factory, sockets } = fakeFactory({ reply: "pong" });
		const sub = createCloudflareSubscriber({
			baseUrl: BASE,
			auth: { kind: "bearer", token: "t" },
			webSocketFactory: factory,
			heartbeatIntervalMs: 400,
		});
		let fired = 0;
		sub.onFilesChanged(
			WS,
			() => fired++,
			() => {},
		);
		await flush();
		sockets[0]?.open();
		await vi.advanceTimersByTimeAsync(400 * 20);
		expect(sockets).toHaveLength(1);
		expect(fired).toBe(0);
		expect(fetchMock).not.toHaveBeenCalled();
		await sub.close();
	});

	it("the same version arriving again (old server ping echo) notifies only once", async () => {
		vi.useFakeTimers();
		const { factory, sockets } = fakeFactory({ reply: "none" });
		const sub = createCloudflareSubscriber({
			baseUrl: BASE,
			auth: { kind: "bearer", token: "t" },
			webSocketFactory: factory,
			heartbeatIntervalMs: 60_000,
		});
		let fired = 0;
		sub.onFilesChanged(
			WS,
			() => fired++,
			() => {},
		);
		await flush();
		sockets[0]?.open();
		const msg = JSON.stringify({ type: "version", version: 7 });
		sockets[0]?.message(msg);
		sockets[0]?.message(msg);
		sockets[0]?.message(msg);
		expect(fired).toBe(1);
		sockets[0]?.message(JSON.stringify({ type: "version", version: 8 }));
		expect(fired).toBe(2);
		await sub.close();
	});

	it("reports socket open/closed to connection listeners", async () => {
		vi.useFakeTimers();
		versionFetch(() => 0);
		const { factory, sockets } = fakeFactory({ reply: "pong" });
		const sub = createCloudflareSubscriber({
			baseUrl: BASE,
			auth: { kind: "bearer", token: "t" },
			webSocketFactory: factory,
			heartbeatIntervalMs: 60_000,
		});
		const seen: boolean[] = [];
		sub.onFilesChanged(
			WS,
			() => {},
			() => {},
		);
		const off = sub.onConnectionChange?.(WS, (open) => seen.push(open));
		await flush();
		sockets[0]?.open();
		sockets[0]?.drop();
		expect(seen).toEqual([true, false]);
		off?.();
		await sub.close();
	});

	it("while the socket is down, polls /api/version slowly with backoff and stops after reconnect", async () => {
		vi.useFakeTimers();
		let serverVersion = 3;
		const fetchMock = versionFetch(() => serverVersion);
		const failing: WebSocketFactory = () => {
			throw new Error("websocket blocked");
		};
		const sub = createCloudflareSubscriber({
			baseUrl: BASE,
			auth: { kind: "bearer", token: "t" },
			webSocketFactory: failing,
			heartbeatIntervalMs: 60_000,
		});
		let fired = 0;
		sub.onFilesChanged(
			WS,
			() => fired++,
			() => {},
		);
		await flush();
		const versionCalls = () =>
			fetchMock.mock.calls.filter((c) => String(c[0]).includes("/api/version"))
				.length;
		expect(versionCalls()).toBe(0);
		await vi.advanceTimersByTimeAsync(FALLBACK_POLL_BASE_MS);
		expect(versionCalls()).toBe(1);
		expect(fired).toBe(1); // first answer seeds + notifies (unknown before)
		serverVersion = 4;
		// Backoff: the second poll waits twice as long.
		await vi.advanceTimersByTimeAsync(FALLBACK_POLL_BASE_MS);
		expect(versionCalls()).toBe(1);
		await vi.advanceTimersByTimeAsync(FALLBACK_POLL_BASE_MS);
		expect(versionCalls()).toBe(2);
		expect(fired).toBe(2);
		// Unchanged version: no notification.
		await vi.advanceTimersByTimeAsync(FALLBACK_POLL_MAX_MS);
		expect(fired).toBe(2);
		await sub.close();
		const after = versionCalls();
		await vi.advanceTimersByTimeAsync(FALLBACK_POLL_MAX_MS * 3);
		expect(versionCalls()).toBe(after);
	});

	it("a reconnect stops the fallback poll", async () => {
		vi.useFakeTimers();
		const fetchMock = versionFetch(() => 1);
		const { factory, sockets } = fakeFactory({ reply: "pong" });
		const sub = createCloudflareSubscriber({
			baseUrl: BASE,
			auth: { kind: "bearer", token: "t" },
			webSocketFactory: factory,
			heartbeatIntervalMs: 60_000,
		});
		sub.onFilesChanged(
			WS,
			() => {},
			() => {},
		);
		await flush();
		sockets[0]?.open();
		sockets[0]?.drop();
		await vi.advanceTimersByTimeAsync(1000); // reconnect attempt
		sockets[1]?.open();
		await flush();
		const before = fetchMock.mock.calls.length; // reconnect resync only
		await vi.advanceTimersByTimeAsync(FALLBACK_POLL_MAX_MS * 3);
		expect(fetchMock.mock.calls.length).toBe(before);
		await sub.close();
	});
});
