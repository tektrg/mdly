import { evictDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
	fetchWithBearer,
	jsonBody,
	TEST_PASSWORD,
	workspaceDoStub,
} from "./testHelpers.js";

/**
 * Sync efficiency fix 2: the client heartbeat ("ping") is answered by the
 * runtime's WebSocket auto-response ("pong") without waking the Durable
 * Object, and a "version" message goes out only when something changed.
 */
async function openSocket(workspaceId: string): Promise<WebSocket> {
	await fetchWithBearer("/api/workspace", {
		method: "POST",
		...jsonBody({ name: workspaceId }),
	});
	const upgrade = await SELF.fetch(
		`https://garden.test/api/workspace/${workspaceId}/socket`,
		{
			headers: {
				Upgrade: "websocket",
				Authorization: `Bearer ${TEST_PASSWORD}`,
			},
		},
	);
	const ws = upgrade.webSocket;
	if (!ws) throw new Error("expected a WebSocket in the upgrade response");
	ws.accept();
	return ws;
}

function nextMessage(ws: WebSocket): Promise<string> {
	return new Promise((resolve, reject) => {
		const timeout = setTimeout(() => reject(new Error("timed out")), 5000);
		ws.addEventListener(
			"message",
			(event: MessageEvent) => {
				clearTimeout(timeout);
				resolve(String(event.data));
			},
			{ once: true },
		);
	});
}

describe("heartbeat auto-response (fix 2)", () => {
	it("answers ping with pong, also while the DO is evicted, and does not echo a version", async () => {
		const workspaceId = "auto-response-ws";
		const ws = await openSocket(workspaceId);
		const stub = workspaceDoStub(workspaceId);
		await evictDurableObject(stub);

		const reply = nextMessage(ws);
		ws.send("ping");
		expect(await reply).toBe("pong");

		// The DO itself recorded the auto-response (proof the runtime, not
		// webSocketMessage, answered).
		const at = await stub.lastAutoResponseAt();
		expect(at).not.toBeNull();
		ws.close();
	});

	it("a mutation still broadcasts the new version after pings", async () => {
		const workspaceId = "auto-response-broadcast";
		const ws = await openSocket(workspaceId);
		const pong = nextMessage(ws);
		ws.send("ping");
		expect(await pong).toBe("pong");

		const broadcast = nextMessage(ws);
		await fetchWithBearer("/api/files", {
			method: "POST",
			...jsonBody({
				workspaceId,
				path: "n.md",
				contentHash: "h",
				content: "x",
				deviceId: "device-a",
			}),
		});
		const message = JSON.parse(await broadcast) as {
			type: string;
			version: number;
		};
		expect(message.type).toBe("version");
		expect(message.version).toBeGreaterThan(0);
		ws.close();
	});

	it("an explicit version request still gets the current version", async () => {
		const workspaceId = "auto-response-explicit";
		const ws = await openSocket(workspaceId);
		const reply = nextMessage(ws);
		ws.send("version");
		const message = JSON.parse(await reply) as { type: string };
		expect(message.type).toBe("version");
		ws.close();
	});
});
