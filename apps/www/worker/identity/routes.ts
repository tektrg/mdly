import type { Principal } from "../auth.js";
import type { Env } from "../env.js";
import { json, readJsonBody } from "../http.js";
import { workspaceStub } from "../routes/workspaceStub.js";
import { isSecureRequest, sessionSetCookie } from "../session.js";
import { workspaceExists } from "../workspaceRegistry.js";
import { directoryStub } from "./directory.js";
import type {
	DirectoryFailure,
	SessionKind,
} from "./directoryDurableObject.js";
import {
	inviteMessage,
	magicLinkMessage,
	mailConfigured,
	sendMail,
} from "./mailer.js";
import {
	DEVICE_TOKEN_PREFIX,
	hashToken,
	normalizeEmail,
	RATE_LIMITS,
	randomToken,
	USER_SESSION_PREFIX,
	type WorkspaceRole,
} from "./policy.js";
import { MAX_USER_SETTINGS_BYTES, parseUserSettings } from "./userSettings.js";

/**
 * Per-person identity routes: magic-link sign-in, invites, members, device
 * tokens, `me`. Tokens only ever appear in the email body and in the one
 * response that mints a session/device token — never in logs.
 */

const FAILURE_STATUS: Record<DirectoryFailure["code"], number> = {
	INVITE_INVALID: 410,
	LOGIN_INVALID: 410,
	ALREADY_MEMBER: 409,
	NOT_OWNER: 403,
	NOT_MEMBER: 404,
	LAST_OWNER: 409,
	NOT_FOUND: 404,
	BAD_EMAIL: 400,
};

function failure(result: DirectoryFailure): Response {
	return json(
		{ error: result.message, code: result.code },
		{ status: FAILURE_STATUS[result.code] },
	);
}

function clientIp(request: Request): string {
	return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

function publicOrigin(request: Request, env: Env): string {
	return (env.PUBLIC_ORIGIN || new URL(request.url).origin).replace(/\/$/, "");
}

function rateLimited(retryAfterMs: number): Response {
	return json(
		{ error: "Too many emails sent. Try again later.", code: "RATE_LIMITED" },
		{
			status: 429,
			headers: { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) },
		},
	);
}

function mailNotConfigured(): Response {
	return json(
		{
			error:
				"Email sending isn't set up on this server yet. Ask the owner to configure it (EMAIL binding + MAIL_FROM).",
			code: "EMAIL_NOT_CONFIGURED",
		},
		{ status: 503 },
	);
}

/** Local dev only: unsent mail (link included) goes to the dev console. */
function devLogEnabled(env: Env): boolean {
	return env.MAIL_DEV_LOG === "1";
}

/** In dev-log mode an unsent link stays usable so the owner can copy it from the console. */
function keepForDevLog(env: Env, code: string): boolean {
	return devLogEnabled(env) && code === "EMAIL_NOT_CONFIGURED";
}

/** Still an error (nothing was emailed), but says where the link went. */
function devLogged(): Response {
	return json(
		{
			error:
				"Email sending isn't set up. Dev mode: the link was printed to the server log instead.",
			code: "EMAIL_NOT_CONFIGURED",
		},
		{ status: 503 },
	);
}

function publicUser(user: {
	id: string;
	email: string | null;
	displayName: string;
}) {
	return { id: user.id, email: user.email, displayName: user.displayName };
}

type SessionMode = { kind: SessionKind; label: string };

function sessionMode(
	body: { mode?: unknown; label?: unknown } | null,
): SessionMode {
	const kind: SessionKind = body?.mode === "device" ? "device" : "cookie";
	const label =
		typeof body?.label === "string" && body.label.trim()
			? body.label.trim().slice(0, 200)
			: kind === "device"
				? "Device"
				: "Browser";
	return { kind, label };
}

/** Builds the response that hands the caller its new session (cookie) or device token (JSON). */
function sessionResponse(
	request: Request,
	mode: SessionMode,
	secret: string,
	payload: Record<string, unknown>,
): Response {
	if (mode.kind === "device") return json({ ...payload, deviceToken: secret });
	return json(payload, {
		headers: {
			"Set-Cookie": sessionSetCookie(secret, isSecureRequest(request)),
		},
	});
}

function newSessionSecret(kind: SessionKind): string {
	return randomToken(
		kind === "device" ? DEVICE_TOKEN_PREFIX : USER_SESSION_PREFIX,
	);
}

/**
 * POST /api/auth/email/start {email, client?: "mobile"} — public. Same 200
 * whether or not the email has an account. `client: "mobile"` marks the link
 * `&app=mobile` so the web page hands the token to the phone app
 * (`mdly://auth?login=…`) instead of redeeming it in the browser.
 */
export async function handleStartEmailLogin(
	request: Request,
	env: Env,
): Promise<Response> {
	const body = await readJsonBody<{ email?: unknown; client?: unknown }>(
		request,
	);
	const email = normalizeEmail(body?.email);
	const forApp = body?.client === "mobile";
	if (!email)
		return json(
			{ error: "Enter a valid email address.", code: "BAD_EMAIL" },
			{ status: 400 },
		);
	if (!mailConfigured(env) && !devLogEnabled(env)) return mailNotConfigured();
	const directory = directoryStub(env);
	const rate = await directory.consumeRate([
		{ key: `login:email:${email}`, limit: RATE_LIMITS.loginPerEmail },
		{ key: `login:ip:${clientIp(request)}`, limit: RATE_LIMITS.loginPerIp },
	]);
	if (!rate.allowed) return rateLimited(rate.retryAfterMs);

	const token = randomToken();
	const tokenHash = await hashToken(token);
	const { userExists } = await directory.startLogin(email, tokenHash);
	if (userExists) {
		const link = `${publicOrigin(request, env)}/?login=${token}${forApp ? "&app=mobile" : ""}`;
		const sent = await sendMail(env, magicLinkMessage(email, link));
		if (!sent.ok) {
			if (keepForDevLog(env, sent.code)) return devLogged();
			await directory.cancelLogin(tokenHash);
			return json({ error: sent.message, code: sent.code }, { status: 503 });
		}
	} else if (!mailConfigured(env)) {
		// Same answer as a known email, so dev mode doesn't reveal accounts either.
		return devLogged();
	}
	return json({ ok: true });
}

/** POST /api/auth/email/verify {token, mode?: "cookie"|"device", label?} — public. */
export async function handleVerifyEmailLogin(
	request: Request,
	env: Env,
): Promise<Response> {
	const body = await readJsonBody<{
		token?: unknown;
		mode?: unknown;
		label?: unknown;
	}>(request);
	if (typeof body?.token !== "string" || !body.token) {
		return json({ error: "token is required" }, { status: 400 });
	}
	const mode = sessionMode(body);
	const secret = newSessionSecret(mode.kind);
	const result = await directoryStub(env).verifyLogin({
		tokenHash: await hashToken(body.token),
		sessionHash: await hashToken(secret),
		kind: mode.kind,
		label: mode.label,
	});
	if (!result.ok) return failure(result);
	return sessionResponse(request, mode, secret, {
		user: publicUser(result.user),
	});
}

/** POST /api/invite/accept {token, mode?, label?} — public: the emailed link proves the address. */
export async function handleAcceptInvite(
	request: Request,
	env: Env,
): Promise<Response> {
	const body = await readJsonBody<{
		token?: unknown;
		mode?: unknown;
		label?: unknown;
	}>(request);
	if (typeof body?.token !== "string" || !body.token) {
		return json({ error: "token is required" }, { status: 400 });
	}
	const mode = sessionMode(body);
	const secret = newSessionSecret(mode.kind);
	const result = await directoryStub(env).acceptInvite({
		tokenHash: await hashToken(body.token),
		sessionHash: await hashToken(secret),
		kind: mode.kind,
		label: mode.label,
	});
	if (!result.ok) return failure(result);
	return sessionResponse(request, mode, secret, {
		user: publicUser(result.user),
		workspaceId: result.workspaceId,
	});
}

/** GET /api/me — `aliases`: older author ids that are also this person (additive field). */
export async function handleMe(
	env: Env,
	principal: Principal,
): Promise<Response> {
	return json({
		user: publicUser(principal),
		via: principal.via,
		legacyPassword: principal.legacy,
		aliases: await directoryStub(env).aliasesOf(principal.id),
	});
}

const ALIAS_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * POST /api/me/aliases {aliases: string[]} — a device registers the
 * per-computer author ids it used before sign-in, so every device of this
 * person counts those comments as theirs. Returns the full list.
 */
export async function handleAddAliases(
	request: Request,
	env: Env,
	principal: Principal,
): Promise<Response> {
	const body = await readJsonBody<{ aliases?: unknown }>(request);
	const raw = body?.aliases;
	if (
		!Array.isArray(raw) ||
		raw.length > 20 ||
		!raw.every((a) => typeof a === "string" && ALIAS_PATTERN.test(a))
	) {
		return json(
			{ error: "aliases must be up to 20 ids (letters, digits, - and _)" },
			{ status: 400 },
		);
	}
	const aliases = await directoryStub(env).addAliases(
		principal.id,
		raw as string[],
	);
	return json({ aliases });
}

/** GET /api/workspace/members?workspaceId= — any member may see who's in the workspace. */
export async function handleListMembers(
	env: Env,
	workspaceId: string,
): Promise<Response> {
	return json(await directoryStub(env).listMembers(workspaceId));
}

/** POST /api/workspace/invite {workspaceId, email, role?} — owners only (checked by the router and again in the DO). */
export async function handleInvite(
	request: Request,
	env: Env,
	principal: Principal,
	workspaceId: string,
): Promise<Response> {
	const body = await readJsonBody<{ email?: unknown; role?: unknown }>(request);
	const email = normalizeEmail(body?.email);
	if (!email)
		return json(
			{ error: "Enter a valid email address.", code: "BAD_EMAIL" },
			{ status: 400 },
		);
	const role: WorkspaceRole = body?.role === "owner" ? "owner" : "member";
	if (!(await workspaceExists(env, workspaceId))) {
		return json(
			{ error: "Workspace not found", code: "NOT_FOUND" },
			{ status: 404 },
		);
	}
	if (!mailConfigured(env) && !devLogEnabled(env)) return mailNotConfigured();
	const directory = directoryStub(env);
	const rate = await directory.consumeRate([
		{ key: `invite:email:${email}`, limit: RATE_LIMITS.invitePerEmail },
		{ key: `invite:ip:${clientIp(request)}`, limit: RATE_LIMITS.invitePerIp },
	]);
	if (!rate.allowed) return rateLimited(rate.retryAfterMs);

	const token = randomToken();
	const tokenHash = await hashToken(token);
	const created = await directory.createInvite({
		workspaceId,
		email,
		role,
		invitedBy: principal.id,
		tokenHash,
	});
	if (!created.ok) return failure(created);
	const link = `${publicOrigin(request, env)}/?invite=${token}`;
	const sent = await sendMail(
		env,
		inviteMessage({
			to: email,
			link,
			workspace: workspaceId,
			inviter: principal.displayName,
		}),
	);
	if (!sent.ok) {
		if (keepForDevLog(env, sent.code)) return devLogged();
		await directory.cancelInviteByHash(tokenHash);
		return json({ error: sent.message, code: sent.code }, { status: 503 });
	}
	return json({ invite: created.invite });
}

/** POST /api/workspace/invite/revoke {workspaceId, inviteId} — owners only. */
export async function handleRevokeInvite(
	request: Request,
	env: Env,
	workspaceId: string,
): Promise<Response> {
	const body = await readJsonBody<{ inviteId?: unknown }>(request);
	if (typeof body?.inviteId !== "string")
		return json({ error: "inviteId is required" }, { status: 400 });
	const revoked = await directoryStub(env).revokeInvite(
		workspaceId,
		body.inviteId,
	);
	return revoked
		? json({ ok: true })
		: json({ error: "Invite not found", code: "NOT_FOUND" }, { status: 404 });
}

/**
 * POST /api/workspace/members/remove {workspaceId, userId} — owners only.
 * Access stops on the member's next request (membership is checked live);
 * their open live-update sockets on this workspace are closed now.
 */
export async function handleRemoveMember(
	request: Request,
	env: Env,
	principal: Principal,
	workspaceId: string,
): Promise<Response> {
	const body = await readJsonBody<{ userId?: unknown }>(request);
	if (typeof body?.userId !== "string")
		return json({ error: "userId is required" }, { status: 400 });
	const result = await directoryStub(env).removeMember({
		actorId: principal.id,
		workspaceId,
		targetId: body.userId,
	});
	if (!result.ok) return failure(result);
	await workspaceStub(env, workspaceId).closeSocketsForUser(body.userId);
	return json({ ok: true });
}

/** GET /api/auth/tokens — the caller's device tokens (ids + labels only). */
export async function handleListDeviceTokens(
	env: Env,
	principal: Principal,
): Promise<Response> {
	return json({
		tokens: await directoryStub(env).listDeviceTokens(principal.id),
	});
}

/** POST /api/auth/tokens {label} — mints a device token for the signed-in user; shown once. */
export async function handleCreateDeviceToken(
	request: Request,
	env: Env,
	principal: Principal,
): Promise<Response> {
	const body = await readJsonBody<{ label?: unknown }>(request);
	const label =
		typeof body?.label === "string" && body.label.trim()
			? body.label.trim()
			: "Device";
	const secret = newSessionSecret("device");
	const view = await directoryStub(env).createDeviceToken(
		principal.id,
		await hashToken(secret),
		label,
	);
	return json({ token: view, deviceToken: secret });
}

/** POST /api/auth/tokens/revoke {id} */
export async function handleRevokeDeviceToken(
	request: Request,
	env: Env,
	principal: Principal,
): Promise<Response> {
	const body = await readJsonBody<{ id?: unknown }>(request);
	if (typeof body?.id !== "string")
		return json({ error: "id is required" }, { status: 400 });
	const ok = await directoryStub(env).revokeDeviceToken(principal.id, body.id);
	return ok
		? json({ ok: true })
		: json({ error: "Token not found", code: "NOT_FOUND" }, { status: 404 });
}

/** GET /api/me/settings — the caller's own settings document (`null` until one is saved). */
export async function handleGetMySettings(
	env: Env,
	principal: Principal,
): Promise<Response> {
	return json({
		settings: await directoryStub(env).getUserSettings(principal.id),
	});
}

/**
 * PUT /api/me/settings {editorFont, headingFont, updatedAt} — saves the
 * caller's personal settings (never shared with teammates). Last writer wins
 * by `updatedAt`; the answer carries what is stored and whether this write
 * was applied, so a Mac with an older value learns it lost.
 */
export async function handlePutMySettings(
	request: Request,
	env: Env,
	principal: Principal,
): Promise<Response> {
	const text = await request.text();
	if (text.length > MAX_USER_SETTINGS_BYTES)
		return json(
			{ error: "Settings are too large.", code: "TOO_LARGE" },
			{ status: 413 },
		);
	let body: unknown = null;
	try {
		body = JSON.parse(text);
	} catch {
		// falls through to the 400 below
	}
	const settings = parseUserSettings(body);
	if (!settings)
		return json(
			{ error: "Invalid settings.", code: "BAD_SETTINGS" },
			{ status: 400 },
		);
	return json(await directoryStub(env).putUserSettings(principal.id, settings));
}
