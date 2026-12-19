import { env, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { fetchWithBearer, jsonBody } from "../testHelpers.js";
import { directoryStub } from "./directory.js";
import type { DirectoryDurableObject } from "./directoryDurableObject.js";
import { handleStartEmailLogin } from "./routes.js";

const ORIGIN = "https://garden.test";
let ipCounter = 0;

/** Each call gets its own caller IP so per-IP rate limits don't couple tests. */
function freshIp(): string {
	ipCounter += 1;
	return `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
}

async function post(
	path: string,
	body: unknown,
	headers: Record<string, string> = {},
) {
	return SELF.fetch(`${ORIGIN}${path}`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"CF-Connecting-IP": freshIp(),
			...headers,
		},
		body: JSON.stringify(body),
	});
}

function cookieOf(response: Response): string {
	const value = response.headers.get("Set-Cookie")?.split(";")[0];
	if (!value) throw new Error("expected a Set-Cookie");
	return value;
}

async function lastMailTo(email: string) {
	const outbox = await directoryStub(env).readOutbox();
	return outbox.filter((m) => m.to === email).at(-1) ?? null;
}

function tokenIn(text: string, kind: "login" | "invite"): string {
	const match = new RegExp(`[?&]${kind}=([0-9a-f]+)`).exec(text);
	if (!match?.[1]) throw new Error(`no ${kind} token in mail`);
	return match[1];
}

async function ownerCreatesWorkspace(name: string) {
	const res = await fetchWithBearer("/api/workspace", {
		method: "POST",
		...jsonBody({ name }),
	});
	expect([200, 409]).toContain(res.status);
}

/** Owner (legacy password) invites `email` to `workspaceId`; returns the emailed token. */
async function invite(workspaceId: string, email: string): Promise<string> {
	const res = await fetchWithBearer("/api/workspace/invite", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"CF-Connecting-IP": freshIp(),
		},
		body: JSON.stringify({ workspaceId, email }),
	});
	expect(res.status).toBe(200);
	const mail = await lastMailTo(email.trim().toLowerCase());
	if (!mail) throw new Error("no invite mail");
	return tokenIn(mail.text, "invite");
}

async function acceptAsDevice(token: string) {
	const res = await post("/api/invite/accept", {
		token,
		mode: "device",
		label: "test phone",
	});
	const body = (await res.json()) as {
		deviceToken?: string;
		user?: { id: string };
		code?: string;
	};
	return { status: res.status, body };
}

function asDevice(token: string, path: string, init: RequestInit = {}) {
	const headers = new Headers(init.headers);
	headers.set("Authorization", `Bearer ${token}`);
	return SELF.fetch(`${ORIGIN}${path}`, { ...init, headers });
}

async function expireAll(table: "invites" | "login_tokens") {
	await runInDurableObject(
		directoryStub(env),
		async (_instance: DirectoryDurableObject, state) => {
			state.storage.sql.exec(`UPDATE ${table} SET expiresAt = 1`);
		},
	);
}

describe("magic-link sign-in", () => {
	it("owner email (any casing) gets a single-use link that signs in as the owner", async () => {
		const start = await post("/api/auth/email/start", {
			email: "  OWNER@example.com ",
		});
		expect(start.status).toBe(200);
		const mail = await lastMailTo("owner@example.com");
		expect(mail).not.toBeNull();
		const token = tokenIn(mail?.text ?? "", "login");

		const verify = await post("/api/auth/email/verify", { token });
		expect(verify.status).toBe(200);
		const cookie = cookieOf(verify);
		const me = await SELF.fetch(`${ORIGIN}/api/me`, {
			headers: { Cookie: cookie },
		});
		expect(me.status).toBe(200);
		expect(await me.json()).toMatchObject({
			user: { id: "owner", email: "owner@example.com" },
			legacyPassword: false,
		});

		const reuse = await post("/api/auth/email/verify", { token });
		expect(reuse.status).toBe(410);
		expect(await reuse.json()).toMatchObject({ code: "LOGIN_INVALID" });

		const logout = await SELF.fetch(`${ORIGIN}/api/logout`, {
			method: "POST",
			headers: { Cookie: cookie },
		});
		expect(logout.status).toBe(200);
		const after = await SELF.fetch(`${ORIGIN}/api/me`, {
			headers: { Cookie: cookie },
		});
		expect(after.status).toBe(401);
	});

	it("an expired link is refused", async () => {
		await post("/api/auth/email/start", { email: "owner@example.com" });
		const token = tokenIn(
			(await lastMailTo("owner@example.com"))?.text ?? "",
			"login",
		);
		await expireAll("login_tokens");
		const verify = await post("/api/auth/email/verify", { token });
		expect(verify.status).toBe(410);
		expect(((await verify.json()) as { error: string }).error).toContain(
			"expired",
		);
	});

	it("a link requested by the phone app is marked app=mobile (web hands it to the app); others aren't", async () => {
		await post("/api/auth/email/start", {
			email: "owner@example.com",
			client: "mobile",
		});
		const mobile = (await lastMailTo("owner@example.com"))?.text ?? "";
		expect(mobile).toMatch(/\?login=[0-9a-f]+&app=mobile/);
		await post("/api/auth/email/start", {
			email: "owner@example.com",
			client: "$(echo INJECTED)",
		});
		const other = (await lastMailTo("owner@example.com"))?.text ?? "";
		expect(other).not.toContain("app=");
		expect(other).not.toContain("INJECTED");
	});

	it("unknown email: same 200, but nothing is sent (no account discovery)", async () => {
		const res = await post("/api/auth/email/start", {
			email: "stranger@example.com",
		});
		expect(res.status).toBe(200);
		expect(await lastMailTo("stranger@example.com")).toBeNull();
	});

	it("garbage and hostile-looking input is rejected cleanly", async () => {
		expect(
			(await post("/api/auth/email/start", { email: "$(echo INJECTED)@x.com" }))
				.status,
		).toBe(400);
		const bad = await post("/api/auth/email/verify", {
			token: "INJECTED' OR '1'='1",
		});
		expect(bad.status).toBe(410);
		expect(JSON.stringify(await bad.json())).not.toContain("INJECTED");
	});

	it("rate-limits sends per email", async () => {
		const ip = "203.0.113.7";
		const statuses: number[] = [];
		for (let i = 0; i < 6; i++) {
			const res = await post(
				"/api/auth/email/start",
				{ email: "ratelimit-owner@example.com" },
				{ "CF-Connecting-IP": ip },
			);
			statuses.push(res.status);
		}
		expect(statuses.slice(0, 5).every((s) => s === 200)).toBe(true);
		expect(statuses[5]).toBe(429);
	});

	it("rate-limits sends per IP across different emails", async () => {
		const ip = "203.0.113.8";
		let last = 0;
		for (let i = 0; i < 21; i++) {
			last = (
				await post(
					"/api/auth/email/start",
					{ email: `ip${i}@example.com` },
					{ "CF-Connecting-IP": ip },
				)
			).status;
		}
		expect(last).toBe(429);
	});

	it("without an email transport the endpoint fails loudly (503), never a silent 200", async () => {
		const request = new Request(`${ORIGIN}/api/auth/email/start`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ email: "owner@example.com" }),
		});
		const res = await handleStartEmailLogin(request, {
			...env,
			MAIL_TRANSPORT: undefined,
			EMAIL: undefined,
		});
		expect(res.status).toBe(503);
		expect(await res.json()).toMatchObject({ code: "EMAIL_NOT_CONFIGURED" });
	});
});

describe("invites + membership", () => {
	it("invitee joins only the invited workspace; writes are stamped with their identity", async () => {
		await ownerCreatesWorkspace("team-a");
		await ownerCreatesWorkspace("private-b");
		const token = await invite("team-a", "Mate@Example.com");
		const accepted = await acceptAsDevice(token);
		expect(accepted.status).toBe(200);
		const device = accepted.body.deviceToken ?? "";
		expect(device.startsWith("mdly_dt_")).toBe(true);

		const list = (await (await asDevice(device, "/api/workspaces")).json()) as {
			workspaces: { name: string }[];
		};
		expect(list.workspaces.map((w) => w.name)).toEqual(["team-a"]);
		expect(
			(await asDevice(device, "/api/files?workspaceId=private-b")).status,
		).toBe(403);
		expect(
			(await asDevice(device, "/api/files?workspaceId=team-a")).status,
		).toBe(200);

		const push = await asDevice(device, "/api/files", {
			method: "POST",
			...jsonBody({
				workspaceId: "team-a",
				path: "note.md",
				content: "hi",
				contentHash: "h1",
				deviceId: "phone-1",
				updatedBy: "spoofed",
				updatedByName: "Spoofed",
				author: { userId: "spoofed", name: "Spoofed" },
			}),
		});
		expect(push.status).toBe(200);
		const files = (await (
			await fetchWithBearer("/api/files?workspaceId=team-a")
		).json()) as {
			files: { path: string; updatedBy?: string; updatedByName?: string }[];
		};
		const note = files.files.find((f) => f.path === "note.md");
		expect(note?.updatedBy).toBe(accepted.body.user?.id);
		expect(note?.updatedByName).toBe("mate");

		// A member can't invite or delete.
		const memberInvite = await asDevice(device, "/api/workspace/invite", {
			method: "POST",
			...jsonBody({ workspaceId: "team-a", email: "x@example.com" }),
		});
		expect(memberInvite.status).toBe(403);
		const memberDelete = await asDevice(device, "/api/workspace/delete", {
			method: "POST",
			...jsonBody({ name: "team-a" }),
		});
		expect(memberDelete.status).toBe(403);
	});

	it("a reused or expired invite is refused", async () => {
		await ownerCreatesWorkspace("team-reuse");
		const token = await invite("team-reuse", "reuse@example.com");
		expect((await acceptAsDevice(token)).status).toBe(200);
		const again = await acceptAsDevice(token);
		expect(again.status).toBe(410);
		expect(again.body.code).toBe("INVITE_INVALID");

		const token2 = await invite("team-reuse", "late@example.com");
		await expireAll("invites");
		expect((await acceptAsDevice(token2)).status).toBe(410);
	});

	it("two concurrent accepts of one invite: exactly one wins", async () => {
		await ownerCreatesWorkspace("team-race");
		const token = await invite("team-race", "race@example.com");
		const results = await Promise.all([
			acceptAsDevice(token),
			acceptAsDevice(token),
		]);
		expect(results.map((r) => r.status).sort()).toEqual([200, 410]);
		const { members } = (await (
			await fetchWithBearer("/api/workspace/members?workspaceId=team-race")
		).json()) as {
			members: { email: string }[];
		};
		expect(members.filter((m) => m.email === "race@example.com")).toHaveLength(
			1,
		);
	});

	it("invite to an existing user reuses the same account; already-member (any casing) is a 409", async () => {
		await ownerCreatesWorkspace("team-x");
		await ownerCreatesWorkspace("team-y");
		const first = await acceptAsDevice(
			await invite("team-x", "both@example.com"),
		);
		const second = await acceptAsDevice(
			await invite("team-y", "BOTH@example.com"),
		);
		expect(second.status).toBe(200);
		expect(second.body.user?.id).toBe(first.body.user?.id);

		const dup = await fetchWithBearer("/api/workspace/invite", {
			method: "POST",
			...jsonBody({ workspaceId: "team-x", email: "Both@Example.com" }),
		});
		expect(dup.status).toBe(409);
		const ownerDup = await fetchWithBearer("/api/workspace/invite", {
			method: "POST",
			...jsonBody({ workspaceId: "team-x", email: "owner@example.com" }),
		});
		expect(ownerDup.status).toBe(409);
	});

	it("a removed member loses access on the very next request, even holding a session", async () => {
		await ownerCreatesWorkspace("team-rm");
		const accepted = await acceptAsDevice(
			await invite("team-rm", "gone@example.com"),
		);
		const device = accepted.body.deviceToken ?? "";
		expect(
			(await asDevice(device, "/api/version?workspaceId=team-rm")).status,
		).toBe(200);

		const remove = await fetchWithBearer("/api/workspace/members/remove", {
			method: "POST",
			...jsonBody({ workspaceId: "team-rm", userId: accepted.body.user?.id }),
		});
		expect(remove.status).toBe(200);
		expect(
			(await asDevice(device, "/api/version?workspaceId=team-rm")).status,
		).toBe(403);
		const list = (await (await asDevice(device, "/api/workspaces")).json()) as {
			workspaces: unknown[];
		};
		expect(list.workspaces).toEqual([]);
	});

	it("the owner can't remove themselves as the last owner", async () => {
		await ownerCreatesWorkspace("team-self");
		const res = await fetchWithBearer("/api/workspace/members/remove", {
			method: "POST",
			...jsonBody({ workspaceId: "team-self", userId: "owner" }),
		});
		expect(res.status).toBe(409);
		expect(await res.json()).toMatchObject({ code: "LAST_OWNER" });
	});

	it("members list shows the owner and pending invites; a revoked invite stops working", async () => {
		await ownerCreatesWorkspace("team-list");
		const token = await invite("team-list", "pending@example.com");
		const body = (await (
			await fetchWithBearer("/api/workspace/members?workspaceId=team-list")
		).json()) as {
			members: { userId: string; implicit: boolean }[];
			invites: { id: string; email: string }[];
		};
		expect(body.members[0]).toMatchObject({ userId: "owner", implicit: true });
		const pending = body.invites.find((i) => i.email === "pending@example.com");
		expect(pending).toBeDefined();
		const revoke = await fetchWithBearer("/api/workspace/invite/revoke", {
			method: "POST",
			...jsonBody({ workspaceId: "team-list", inviteId: pending?.id }),
		});
		expect(revoke.status).toBe(200);
		expect((await acceptAsDevice(token)).status).toBe(410);
	});

	it("a revoked device token stops working", async () => {
		const created = (await (
			await fetchWithBearer("/api/auth/tokens", {
				method: "POST",
				...jsonBody({ label: "CLI" }),
			})
		).json()) as { deviceToken: string; token: { id: string } };
		expect((await asDevice(created.deviceToken, "/api/me")).status).toBe(200);
		const revoke = await fetchWithBearer("/api/auth/tokens/revoke", {
			method: "POST",
			...jsonBody({ id: created.token.id }),
		});
		expect(revoke.status).toBe(200);
		expect((await asDevice(created.deviceToken, "/api/me")).status).toBe(401);
	});

	it("the deprecated shared password still maps to the owner", async () => {
		const me = (await (await fetchWithBearer("/api/me")).json()) as {
			user: { id: string };
			legacyPassword: boolean;
		};
		expect(me).toMatchObject({ user: { id: "owner" }, legacyPassword: true });
	});

	it("device aliases: registered once, returned by /api/me, scoped to the person", async () => {
		const add = (body: unknown) =>
			fetchWithBearer("/api/me/aliases", { method: "POST", ...jsonBody(body) });
		expect((await add({ aliases: ["bad id!"] })).status).toBe(400);
		expect((await add({ aliases: "x" })).status).toBe(400);
		const first = (await (
			await add({ aliases: ["mac-device-1", "mac-device-1"] })
		).json()) as { aliases: string[] };
		expect(first.aliases).toContain("mac-device-1");
		const again = (await (await add({ aliases: ["mac-device-1"] })).json()) as {
			aliases: string[];
		};
		expect(again.aliases.filter((a) => a === "mac-device-1")).toHaveLength(1);
		const me = (await (await fetchWithBearer("/api/me")).json()) as {
			aliases: string[];
		};
		expect(me.aliases).toContain("mac-device-1");
		await ownerCreatesWorkspace("alias-ws");
		const accepted = await acceptAsDevice(
			await invite("alias-ws", "alias-other@example.com"),
		);
		const theirs = (await (
			await asDevice(accepted.body.deviceToken ?? "", "/api/me")
		).json()) as { aliases: string[] };
		expect(theirs.aliases).toEqual([]);
	});

	it("outsiders can't claim or probe an existing workspace", async () => {
		await ownerCreatesWorkspace("owned-ws");
		await ownerCreatesWorkspace("team-a");
		const accepted = await acceptAsDevice(
			await invite("team-a", "probe@example.com"),
		);
		const device = accepted.body.deviceToken ?? "";
		expect(
			(await asDevice(device, "/api/workspace?name=owned-ws")).status,
		).toBe(403);
		expect(
			(
				await asDevice(device, "/api/workspace/enable", {
					method: "POST",
					...jsonBody({ name: "owned-ws" }),
				})
			).status,
		).toBe(403);
		// A brand-new name is theirs.
		const created = await asDevice(device, "/api/workspace", {
			method: "POST",
			...jsonBody({ name: "probe-own" }),
		});
		expect(created.status).toBe(200);
		const members = (await (
			await asDevice(device, "/api/workspace/members?workspaceId=probe-own")
		).json()) as {
			members: { userId: string; role: string }[];
		};
		expect(members.members).toContainEqual(
			expect.objectContaining({
				userId: accepted.body.user?.id,
				role: "owner",
			}),
		);
	});
});

describe("mdly Mobile writes as a signed-in member (slice 3)", () => {
	it("a member's phone comments into its own slot log and edits review with the conflict guard, attributed to them", async () => {
		await ownerCreatesWorkspace("team-phone");
		const accepted = await acceptAsDevice(
			await invite("team-phone", "phone@example.com"),
		);
		const device = accepted.body.deviceToken ?? "";
		const reg = await asDevice(device, "/api/device/register", {
			method: "POST",
			...jsonBody({ workspaceId: "team-phone", deviceId: "phone-x" }),
		});
		expect(reg.status).toBe(200);
		const { slot } = (await reg.json()) as { slot: number };
		const log = `.mdly/comments/doc-1 ${slot}.jsonl`;
		const push = (body: Record<string, unknown>) =>
			asDevice(device, "/api/files", {
				method: "POST",
				...jsonBody({
					workspaceId: "team-phone",
					deviceId: "phone-x",
					...body,
				}),
			});

		// Create-guard ("" = must not exist), then a guarded append.
		expect(
			(
				await push({
					path: log,
					content: "a\n",
					contentHash: "c1",
					expectedContentHash: "",
				})
			).status,
		).toBe(200);
		expect(
			(
				await push({
					path: log,
					content: "a\nb\n",
					contentHash: "c2",
					expectedContentHash: "c1",
				})
			).status,
		).toBe(200);
		// A stale guard is a 409 carrying the winner's copy (the phone re-plans on it).
		const stale = await push({
			path: log,
			content: "a\nx\n",
			contentHash: "c3",
			expectedContentHash: "c1",
		});
		expect(stale.status).toBe(409);
		expect(await stale.json()).toMatchObject({
			code: "WRITE_CONFLICT",
			currentContentHash: "c2",
			content: "a\nb\n",
		});
		// The canonical (Mac) log stays off-limits to the phone.
		expect(
			(
				await push({
					path: ".mdly/comments/doc-1.jsonl",
					content: "z",
					contentHash: "z",
				})
			).status,
		).toBe(403);

		// Review change on a note the owner wrote: guarded on the owner's hash.
		await fetchWithBearer("/api/files", {
			method: "POST",
			...jsonBody({
				workspaceId: "team-phone",
				path: "plan.md",
				content: "---\nreview: needs-review\n---\n",
				contentHash: "n1",
				deviceId: "mac",
			}),
		});
		expect(
			(
				await push({
					path: "plan.md",
					content: "---\nreview: approved\n---\n",
					contentHash: "n2",
					expectedContentHash: "n1",
				})
			).status,
		).toBe(200);
		const files = (await (
			await fetchWithBearer("/api/files?workspaceId=team-phone")
		).json()) as {
			files: { path: string; updatedBy?: string; updatedByName?: string }[];
		};
		for (const path of [log, "plan.md"]) {
			const row = files.files.find((f) => f.path === path);
			expect(row?.updatedBy).toBe(accepted.body.user?.id);
			expect(row?.updatedByName).toBe("phone");
		}
	});
});

describe("per-person settings (personal fonts)", () => {
	const fonts = (updatedAt: number, editorFont = "Avenir Next") => ({
		editorFont,
		headingFont: "fraunces",
		updatedAt,
	});
	const put = (body: unknown, token?: string) =>
		(token ? asDevice.bind(null, token) : fetchWithBearer)("/api/me/settings", {
			method: "PUT",
			...jsonBody(body),
		});
	const get = (token?: string) =>
		token
			? asDevice(token, "/api/me/settings")
			: fetchWithBearer("/api/me/settings");

	async function teammate(ws: string, email: string): Promise<string> {
		await ownerCreatesWorkspace(ws);
		const accepted = await acceptAsDevice(await invite(ws, email));
		return accepted.body.deviceToken ?? "";
	}

	it("starts empty, then stores and returns the value; the newest write wins", async () => {
		const first = (await (await get()).json()) as { settings: unknown };
		expect(first.settings).toBeNull();
		const now = Date.now();
		const a = (await (await put(fonts(now - 1000))).json()) as {
			applied: boolean;
		};
		expect(a.applied).toBe(true);
		// an older write from a second Mac loses and learns the stored value
		const stale = (await (await put(fonts(now - 5000, "Georgia"))).json()) as {
			applied: boolean;
			settings: { editorFont: string };
		};
		expect(stale.applied).toBe(false);
		expect(stale.settings.editorFont).toBe("Avenir Next");
		const newer = (await (await put(fonts(now, "Georgia"))).json()) as {
			applied: boolean;
		};
		expect(newer.applied).toBe(true);
		const read = (await (await get()).json()) as {
			settings: { editorFont: string; updatedAt: number };
		};
		expect(read.settings).toMatchObject({
			editorFont: "Georgia",
			updatedAt: now,
		});
	});

	it("rejects invalid and oversized values", async () => {
		expect(
			(await put({ editorFont: "", headingFont: "x", updatedAt: 1 })).status,
		).toBe(400);
		expect((await put("nope")).status).toBe(400);
		const big = await put({ ...fonts(1), editorFont: "a".repeat(5000) });
		expect(big.status).toBe(413);
	});

	it("another person can neither read nor overwrite it", async () => {
		const before = (await (await get()).json()) as {
			settings: { editorFont: string };
		};
		const device = await teammate("font-ws", "fonts-mate@example.com");
		const theirs = (await (await get(device)).json()) as { settings: unknown };
		expect(theirs.settings).toBeNull();
		await put(fonts(Date.now() + 1000, "Menlo"), device);
		const mine = (await (await get()).json()) as {
			settings: { editorFont: string };
		};
		expect(mine.settings.editorFont).toBe(before.settings.editorFont);
		expect(mine.settings.editorFont).not.toBe("Menlo");
	});

	it("needs a sign-in, and old clients' requests still work", async () => {
		expect((await SELF.fetch(`${ORIGIN}/api/me/settings`)).status).toBe(401);
		const me = await fetchWithBearer("/api/me");
		expect(me.status).toBe(200);
		expect(await me.json()).not.toHaveProperty("settings");
	});

	it("a far-future stamp is clamped so a wrong clock cannot pin the value", async () => {
		const res = (await (
			await put(fonts(Date.now() + 10 * 86_400_000))
		).json()) as {
			settings: { updatedAt: number };
		};
		expect(res.settings.updatedAt).toBeLessThan(Date.now() + 6 * 60_000);
	});
});
