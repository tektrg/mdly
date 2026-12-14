import type { Env } from "./env.js";
import { json } from "./http.js";
import { directoryStub } from "./identity/directory.js";
import type { DirectoryUser } from "./identity/directoryDurableObject.js";
import {
	DEVICE_TOKEN_PREFIX,
	hashToken,
	OWNER_USER_ID,
	timingSafeEqual,
	USER_SESSION_PREFIX,
	type WorkspaceRole,
} from "./identity/policy.js";
import {
	createConfirmedSession,
	deleteSession,
	isSecureRequest,
	loadSession,
	newSessionId,
	refreshSession,
	sessionClearCookie,
	sessionCookieValue,
	sessionSetCookie,
} from "./session.js";

/**
 * Auth middleware for every /api/* route.
 *
 * Credentials, newest first:
 *  - Per-person cookie session (`u_…`, minted by magic link / invite accept),
 *    stored hashed in the identity directory DO. Slides forward.
 *  - Per-person device token (`Authorization: Bearer mdly_dt_…`) for the Mac
 *    app, CLI and phone. Stored hashed; revocable.
 *  - DEPRECATED shared password (cookie via POST /api/login, or
 *    `Authorization: Bearer <password>`). Maps to the instance owner so the
 *    pre-identity Mac and web clients keep working. Remove once every client
 *    has moved to per-person sign-in.
 *
 * Every failure is the same generic empty 401 (R40/R41): absent, wrong,
 * expired and revoked credentials are indistinguishable to the caller.
 */

export type Principal = DirectoryUser & {
	via: "session" | "device-token" | "password-cookie" | "password-bearer";
	/** True when authenticated by the deprecated shared password. */
	legacy: boolean;
};

export type AuthResult =
	| {
			ok: true;
			principal: Principal;
			refreshCookie: string | null;
			/**
			 * Role in the workspace passed to `authenticate`, resolved in the
			 * SAME directory call as the principal (fix 3). Undefined when no
			 * workspace was asked for; null = not a member.
			 */
			role?: WorkspaceRole | null;
	  }
	| { ok: false };

const BEARER_PREFIX = "Bearer ";

/** The deprecated shared password's identity: the instance owner. */
function ownerPrincipal(
	via: "password-cookie" | "password-bearer",
	env: Env,
): Principal {
	return {
		id: OWNER_USER_ID,
		email: env.OWNER_EMAIL?.trim().toLowerCase() || null,
		displayName: "Owner",
		via,
		legacy: true,
	};
}

/**
 * Fail CLOSED for the password path when the shared password is not
 * configured (an empty secret would otherwise match an empty bearer). Per-
 * person credentials don't depend on it.
 */
function passwordConfigured(env: Env): boolean {
	return typeof env.APP_PASSWORD === "string" && env.APP_PASSWORD.length > 0;
}

function bearerToken(request: Request): string | null {
	const header = request.headers.get("Authorization");
	if (!header || !header.startsWith(BEARER_PREFIX)) return null;
	return header.slice(BEARER_PREFIX.length).trim();
}

/**
 * One directory round trip for a per-person credential: the principal, plus
 * the role in `workspaceId` when one is named (`resolveAccess`).
 */
async function resolvePerson(
	env: Env,
	token: string,
	kind: "device" | "cookie",
	workspaceId: string | undefined,
): Promise<{ user: DirectoryUser; role?: WorkspaceRole | null } | null> {
	const hash = await hashToken(token);
	if (workspaceId === undefined)
		return directoryStub(env).resolveSession(hash, kind);
	return directoryStub(env).resolveAccess(hash, kind, workspaceId);
}

/** True when the request carries any credential at all (cheap, no I/O). */
export function hasCredential(request: Request): boolean {
	return bearerToken(request) !== null || sessionCookieValue(request) !== null;
}

export async function authenticate(
	request: Request,
	env: Env,
	workspaceId?: string,
): Promise<AuthResult> {
	const token = bearerToken(request);
	if (token !== null) {
		if (token.startsWith(DEVICE_TOKEN_PREFIX)) {
			const resolved = await resolvePerson(env, token, "device", workspaceId);
			if (!resolved) return { ok: false };
			return {
				ok: true,
				principal: { ...resolved.user, via: "device-token", legacy: false },
				refreshCookie: null,
				...(workspaceId !== undefined ? { role: resolved.role ?? null } : {}),
			};
		}
		// DEPRECATED: shared password as bearer.
		if (passwordConfigured(env) && timingSafeEqual(token, env.APP_PASSWORD)) {
			return {
				ok: true,
				principal: ownerPrincipal("password-bearer", env),
				refreshCookie: null,
				...(workspaceId !== undefined ? { role: "owner" as const } : {}),
			};
		}
		return { ok: false };
	}

	const sessionId = sessionCookieValue(request);
	if (!sessionId) return { ok: false };
	if (sessionId.startsWith(USER_SESSION_PREFIX)) {
		const resolved = await resolvePerson(env, sessionId, "cookie", workspaceId);
		if (!resolved) return { ok: false };
		return {
			ok: true,
			principal: { ...resolved.user, via: "session", legacy: false },
			refreshCookie: sessionId,
			...(workspaceId !== undefined ? { role: resolved.role ?? null } : {}),
		};
	}
	// DEPRECATED: KV session minted by the shared-password login.
	if (!passwordConfigured(env)) return { ok: false };
	const session = await loadSession(env, sessionId);
	if (!session) return { ok: false };
	await refreshSession(env, sessionId);
	return {
		ok: true,
		principal: ownerPrincipal("password-cookie", env),
		refreshCookie: sessionId,
		...(workspaceId !== undefined ? { role: "owner" as const } : {}),
	};
}

/** Generic, indistinguishable rejection body for R40/R41. */
export function unauthenticatedResponse(): Response {
	return new Response(null, { status: 401 });
}

export function forbiddenResponse(): Response {
	return json(
		{ error: "You don't have access to this workspace.", code: "FORBIDDEN" },
		{ status: 403 },
	);
}

function withCookie(response: Response, setCookie: string): Response {
	const headers = new Headers(response.headers);
	headers.append("Set-Cookie", setCookie);
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
		// Preserve a WebSocket upgrade's socket, if any.
		...(response.webSocket ? { webSocket: response.webSocket } : {}),
	});
}

/**
 * Wraps an authenticated handler: rejects with the generic 401 up front, and
 * on success re-issues the sliding cookie (R43).
 */
export async function withAuth(
	request: Request,
	env: Env,
	handler: (principal: Principal) => Promise<Response>,
): Promise<Response> {
	const auth = await authenticate(request, env);
	if (!auth.ok) return unauthenticatedResponse();
	return finishWithCookie(request, auth, await handler(auth.principal));
}

function finishWithCookie(
	request: Request,
	auth: Extract<AuthResult, { ok: true }>,
	response: Response,
): Response {
	if (auth.refreshCookie && response.status !== 101) {
		return withCookie(
			response,
			sessionSetCookie(auth.refreshCookie, isSecureRequest(request)),
		);
	}
	return response;
}

/**
 * Where a workspace-scoped route names its workspace: `workspaceId` or
 * `name`, in the query string or (POST) the JSON body. Reads a clone so the
 * handler can still read the body.
 */
export async function workspaceIdOf(
	request: Request,
	url: URL,
): Promise<string | null> {
	const fromQuery =
		url.searchParams.get("workspaceId") ?? url.searchParams.get("name");
	if (fromQuery) return fromQuery;
	if (request.method !== "POST") return null;
	const body = (await request
		.clone()
		.json()
		.catch(() => null)) as {
		workspaceId?: unknown;
		name?: unknown;
	} | null;
	const id = body?.workspaceId ?? body?.name;
	return typeof id === "string" && id ? id : null;
}

/** The caller's effective role in a workspace (instance owner = owner everywhere). */
export async function roleOf(
	env: Env,
	principal: Principal,
	workspaceId: string,
): Promise<WorkspaceRole | null> {
	if (principal.id === OWNER_USER_ID) return "owner";
	return directoryStub(env).roleIn(principal.id, workspaceId);
}

/**
 * Authenticated AND authorized for one workspace. Membership is read from
 * the directory DO on every request, so a removed member is refused on
 * their very next call. A missing workspace id falls through to the
 * handler (which answers its own 400).
 */
export async function withWorkspace(
	request: Request,
	env: Env,
	url: URL,
	need: WorkspaceRole,
	handler: (
		principal: Principal,
		workspaceId: string | null,
	) => Promise<Response>,
	workspaceIdOverride?: string,
): Promise<Response> {
	// No credential at all: the generic 401 before any body is parsed.
	if (!hasCredential(request)) return unauthenticatedResponse();
	const workspaceId =
		workspaceIdOverride ?? (await workspaceIdOf(request, url));
	if (workspaceId === null)
		return withAuth(request, env, (principal) => handler(principal, null));
	// Principal + role from ONE directory call (fix 3), live every request.
	const auth = await authenticate(request, env, workspaceId);
	if (!auth.ok) return unauthenticatedResponse();
	const role =
		auth.principal.id === OWNER_USER_ID ? "owner" : (auth.role ?? null);
	if (role === null || (need === "owner" && role !== "owner"))
		return finishWithCookie(request, auth, forbiddenResponse());
	return finishWithCookie(
		request,
		auth,
		await handler(auth.principal, workspaceId),
	);
}

/** DEPRECATED shared-password login (kept for pre-identity clients). */
export async function handleLogin(
	request: Request,
	env: Env,
): Promise<Response> {
	const body = (await request.json().catch(() => null)) as {
		password?: string;
	} | null;
	const password = body?.password ?? "";

	if (
		!passwordConfigured(env) ||
		!password ||
		!timingSafeEqual(password, env.APP_PASSWORD)
	) {
		// No Set-Cookie, no distinguishing detail (R41).
		return new Response(null, { status: 401 });
	}

	const sessionId = newSessionId();
	await createConfirmedSession(env, sessionId);

	return new Response(JSON.stringify({ ok: true }), {
		status: 200,
		headers: {
			"Content-Type": "application/json",
			"Set-Cookie": sessionSetCookie(sessionId, isSecureRequest(request)),
		},
	});
}

export async function handleLogout(
	request: Request,
	env: Env,
): Promise<Response> {
	const sessionId = sessionCookieValue(request);
	if (sessionId?.startsWith(USER_SESSION_PREFIX)) {
		await directoryStub(env).deleteSessionByHash(await hashToken(sessionId));
	} else {
		await deleteSession(env, sessionId);
	}
	return new Response(JSON.stringify({ ok: true }), {
		status: 200,
		headers: {
			"Content-Type": "application/json",
			"Set-Cookie": sessionClearCookie(isSecureRequest(request)),
		},
	});
}
