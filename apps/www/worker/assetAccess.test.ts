import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
	computeGloballyReferencedHashes,
	deleteR2ObjectsIfUnreferenced,
} from "./assetGc.js";
import { directoryStub } from "./identity/directory.js";
import { fetchWithBearer, jsonBody, workspaceDoStub } from "./testHelpers.js";

/**
 * Asset bytes live in R2 content-addressed (`assets/<sha256>`) and shared
 * across workspaces. Knowing a hash must not be a capability: a per-person
 * caller reads/claims a hash only through a workspace they belong to that
 * references (or uploaded) it. The deprecated shared password is the
 * instance owner and keeps seeing everything.
 */

const ORIGIN = "https://garden.test";
let ip = 0;

async function ownerCreates(name: string) {
	const res = await fetchWithBearer("/api/workspace", {
		method: "POST",
		...jsonBody({ name }),
	});
	expect([200, 409]).toContain(res.status);
}

/** Invites `email` to `workspaceId` as the owner and redeems it as a device; returns the device token + user id. */
async function member(workspaceId: string, email: string) {
	ip += 1;
	const inv = await fetchWithBearer("/api/workspace/invite", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"CF-Connecting-IP": `10.9.0.${ip}`,
		},
		body: JSON.stringify({ workspaceId, email }),
	});
	expect(inv.status).toBe(200);
	const mail = (await directoryStub(env).readOutbox())
		.filter((m) => m.to === email)
		.at(-1);
	const token = /[?&]invite=([0-9a-f]+)/.exec(mail?.text ?? "")?.[1];
	const res = await SELF.fetch(`${ORIGIN}/api/invite/accept`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"CF-Connecting-IP": `10.9.1.${ip}`,
		},
		body: JSON.stringify({ token, mode: "device", label: "phone" }),
	});
	const body = (await res.json()) as {
		deviceToken: string;
		user: { id: string };
	};
	return { token: body.deviceToken, userId: body.user.id };
}

function as(token: string, path: string, init: RequestInit = {}) {
	const headers = new Headers(init.headers);
	headers.set("Authorization", `Bearer ${token}`);
	return SELF.fetch(`${ORIGIN}${path}`, { ...init, headers });
}

/** Owner uploads `bytes` into `workspaceId` and references it at `path`. */
async function ownerStores(workspaceId: string, path: string, bytes: number[]) {
	const up = await fetchWithBearer(
		`/api/asset/upload?workspaceId=${workspaceId}`,
		{ method: "POST", body: new Uint8Array(bytes) },
	);
	const { storageId } = (await up.json()) as { storageId: string };
	const push = await fetchWithBearer("/api/assets", {
		method: "POST",
		...jsonBody({
			workspaceId,
			path,
			storageId,
			contentHash: storageId,
			deviceId: "owner-mac",
		}),
	});
	expect(push.status).toBe(200);
	return storageId;
}

describe("asset access is scoped to workspace membership", () => {
	it("a member of A can't download an asset only referenced in B — with or without naming a workspace", async () => {
		await ownerCreates("aa-a");
		await ownerCreates("aa-b");
		const alice = await member("aa-a", "alice-aa@example.com");
		const secret = await ownerStores("aa-b", "secret.png", [1, 2, 3, 41]);

		expect((await as(alice.token, `/api/asset/${secret}`)).status).toBe(404);
		expect(
			(await as(alice.token, `/api/asset/${secret}?workspaceId=aa-a`)).status,
		).toBe(404);
		expect(
			(await as(alice.token, `/api/asset/${secret}?workspaceId=aa-b`)).status,
		).toBe(404);
		// The URL helper refuses a workspace she isn't in.
		expect(
			(
				await as(
					alice.token,
					`/api/asset/download-url?storageId=${secret}&workspaceId=aa-b`,
				)
			).status,
		).toBe(403);
	});

	it("a member can't claim a foreign hash into their own workspace and then read it", async () => {
		await ownerCreates("aa-claim-a");
		await ownerCreates("aa-claim-b");
		const mallory = await member("aa-claim-a", "mallory-aa@example.com");
		const secret = await ownerStores("aa-claim-b", "s.png", [7, 7, 7, 42]);

		const claim = await as(mallory.token, "/api/assets", {
			method: "POST",
			...jsonBody({
				workspaceId: "aa-claim-a",
				path: "stolen.png",
				storageId: secret,
				contentHash: secret,
				deviceId: "mallory-phone",
			}),
		});
		expect(claim.status).toBe(409);
		expect(
			(await as(mallory.token, `/api/asset/${secret}?workspaceId=aa-claim-a`))
				.status,
		).toBe(404);
	});

	it("a member uploads, pushes and downloads their own workspace's asset (also shared bytes uploaded by themselves)", async () => {
		await ownerCreates("aa-own");
		await ownerCreates("aa-own-other");
		const bob = await member("aa-own", "bob-aa@example.com");
		// Same bytes already live in another workspace: dedup keeps one R2
		// object, and Bob proves possession by uploading them himself.
		await ownerStores("aa-own-other", "dup.png", [5, 5, 5, 43]);

		const urlRes = await as(
			bob.token,
			"/api/asset/upload-url?workspaceId=aa-own",
		);
		const { uploadUrl } = (await urlRes.json()) as { uploadUrl: string };
		expect(uploadUrl).toContain("workspaceId=aa-own");
		const up = await as(
			bob.token,
			new URL(uploadUrl).pathname + new URL(uploadUrl).search,
			{
				method: "POST",
				body: new Uint8Array([5, 5, 5, 43]),
			},
		);
		const { storageId } = (await up.json()) as { storageId: string };
		const push = await as(bob.token, "/api/assets", {
			method: "POST",
			...jsonBody({
				workspaceId: "aa-own",
				path: "mine.png",
				storageId,
				contentHash: storageId,
				deviceId: "bob-phone",
			}),
		});
		expect(push.status).toBe(200);

		const dl = await as(
			bob.token,
			`/api/asset/${storageId}?workspaceId=aa-own`,
		);
		expect(dl.status).toBe(200);
		expect([...new Uint8Array(await dl.arrayBuffer())]).toEqual([5, 5, 5, 43]);
		// Older clients that don't name the workspace still work for members.
		expect((await as(bob.token, `/api/asset/${storageId}`)).status).toBe(200);
	});

	it("a per-person upload without a workspace is refused; the owner's shared password still works without one", async () => {
		await ownerCreates("aa-legacy");
		const carol = await member("aa-legacy", "carol-aa@example.com");
		const res = await as(carol.token, "/api/asset/upload", {
			method: "POST",
			body: new Uint8Array([9]),
		});
		expect(res.status).toBe(400);

		const legacyUp = await fetchWithBearer("/api/asset/upload", {
			method: "POST",
			body: new Uint8Array([9, 8, 44]),
		});
		const { storageId } = (await legacyUp.json()) as { storageId: string };
		expect((await fetchWithBearer(`/api/asset/${storageId}`)).status).toBe(200);
	});

	it("a removed member is refused on the next download", async () => {
		await ownerCreates("aa-rm");
		const dave = await member("aa-rm", "dave-aa@example.com");
		const hash = await ownerStores("aa-rm", "team.png", [3, 1, 4, 45]);
		expect(
			(await as(dave.token, `/api/asset/${hash}?workspaceId=aa-rm`)).status,
		).toBe(200);

		const rm = await fetchWithBearer("/api/workspace/members/remove", {
			method: "POST",
			...jsonBody({ workspaceId: "aa-rm", userId: dave.userId }),
		});
		expect(rm.status).toBe(200);
		expect(
			(await as(dave.token, `/api/asset/${hash}?workspaceId=aa-rm`)).status,
		).toBe(404);
		expect((await as(dave.token, `/api/asset/${hash}`)).status).toBe(404);
	});

	it("upload grants don't keep bytes alive: GC still removes an orphaned hash", async () => {
		await ownerCreates("aa-gc");
		const hash = await ownerStores("aa-gc", "gone.png", [6, 6, 46]);
		// Grant row exists; delete the only reference and age the orphan.
		expect(await workspaceDoStub("aa-gc").hasAssetHash(hash)).toBe(true);
		await fetchWithBearer("/api/assets/delete", {
			method: "POST",
			...jsonBody({ workspaceId: "aa-gc", path: "gone.png", deviceId: "d" }),
		});
		expect(await workspaceDoStub("aa-gc").referencedHashes()).not.toContain(
			hash,
		);
		const live = await computeGloballyReferencedHashes(env, ["aa-gc"]);
		expect(await deleteR2ObjectsIfUnreferenced(env, [hash], live)).toBe(1);
		expect(await env.ASSET_BUCKET.head(`assets/${hash}`)).toBeNull();
	});
});
