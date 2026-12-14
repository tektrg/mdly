import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { fetchWithBearer, jsonBody } from "../testHelpers.js";
import { directoryStub } from "./directory.js";
import { hashToken } from "./policy.js";

/**
 * Sync efficiency fix 3: one directory RPC answers "who is this AND what
 * may they do in this workspace", instead of resolveSession + roleIn (two
 * DO round trips per API call). Read live on every request — no cache — so
 * a removal or revoke bites on the very next call.
 */
const ORIGIN = "https://garden.test";
let ip = 0;

async function inviteAndAccept(workspaceId: string, email: string) {
	await fetchWithBearer("/api/workspace", {
		method: "POST",
		...jsonBody({ name: workspaceId }),
	});
	await fetchWithBearer("/api/workspace/invite", {
		method: "POST",
		...jsonBody({ workspaceId, email }),
	});
	const outbox = await directoryStub(env).readOutbox();
	const text = outbox.filter((m) => m.to === email).at(-1)?.text ?? "";
	const token = /[?&]invite=([0-9a-f]+)/.exec(text)?.[1] ?? "";
	ip += 1;
	const res = await SELF.fetch(`${ORIGIN}/api/invite/accept`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"CF-Connecting-IP": `10.9.0.${ip}`,
		},
		body: JSON.stringify({ token, mode: "device", label: "test phone" }),
	});
	return (await res.json()) as { deviceToken: string; user: { id: string } };
}

function asDevice(token: string, path: string) {
	return SELF.fetch(`${ORIGIN}${path}`, {
		headers: { Authorization: `Bearer ${token}` },
	});
}

describe("resolveAccess: principal + role in one directory call", () => {
	it("returns the user and their role in the named workspace", async () => {
		const { deviceToken, user } = await inviteAndAccept(
			"ra-team",
			"ra-member@example.com",
		);
		const access = await directoryStub(env).resolveAccess(
			await hashToken(deviceToken),
			"device",
			"ra-team",
		);
		expect(access?.user.id).toBe(user.id);
		expect(access?.role).toBe("member");

		const elsewhere = await directoryStub(env).resolveAccess(
			await hashToken(deviceToken),
			"device",
			"ra-other",
		);
		expect(elsewhere?.user.id).toBe(user.id);
		expect(elsewhere?.role).toBeNull();
	});

	it("an unknown token resolves to null (generic 401 upstream)", async () => {
		const access = await directoryStub(env).resolveAccess(
			await hashToken("mdly_dt_$(echo INJECTED)"),
			"device",
			"ra-team",
		);
		expect(access).toBeNull();
	});

	it("a removed member is refused on the next request; a non-member gets 403, a bad token 401", async () => {
		const { deviceToken, user } = await inviteAndAccept(
			"ra-rm",
			"ra-gone@example.com",
		);
		expect(
			(await asDevice(deviceToken, "/api/files?workspaceId=ra-rm")).status,
		).toBe(200);
		expect(
			(await asDevice(deviceToken, "/api/files?workspaceId=ra-elsewhere"))
				.status,
		).toBe(403);
		const removed = await fetchWithBearer("/api/workspace/members/remove", {
			method: "POST",
			...jsonBody({ workspaceId: "ra-rm", userId: user.id }),
		});
		expect(removed.status).toBe(200);
		expect(
			(await asDevice(deviceToken, "/api/files?workspaceId=ra-rm")).status,
		).toBe(403);
		expect(
			(await asDevice("mdly_dt_nope", "/api/files?workspaceId=ra-rm")).status,
		).toBe(401);
	});

	it("an unauthenticated POST is refused with 401 before its body is read", async () => {
		const res = await SELF.fetch(`${ORIGIN}/api/files`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: "{not json $(echo INJECTED)",
		});
		expect(res.status).toBe(401);
		expect(await res.text()).not.toContain("INJECTED");
	});
});
