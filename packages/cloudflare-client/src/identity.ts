import { z } from "zod/v4";
import { authFetchInit, authHeaders, type CloudflareAuth } from "./auth.js";
import { buildUrl, jsonRequestInit, requestJson } from "./httpClient.js";

/**
 * Per-person identity routes (apps/www/worker/identity/routes.ts): magic-link
 * sign-in, invites, members, device tokens. Errors surface as
 * `CloudflareResponseError` with the Worker's `code` (e.g.
 * `EMAIL_NOT_CONFIGURED`, `RATE_LIMITED`, `INVITE_INVALID`, `LAST_OWNER`).
 */

const UserSchema = z.object({
	id: z.string(),
	email: z.string().nullable(),
	displayName: z.string(),
});
export type IdentityUser = z.infer<typeof UserSchema>;

const MeSchema = z.object({
	user: UserSchema,
	via: z.string(),
	legacyPassword: z.boolean(),
	/** Older author ids that are also this person (absent on older servers). */
	aliases: z.array(z.string()).optional().default([]),
});
export type Me = z.infer<typeof MeSchema>;

const RoleSchema = z.enum(["owner", "member"]).catch("member");

const MembersSchema = z.object({
	members: z.array(
		z.object({
			userId: z.string(),
			email: z.string().nullable(),
			displayName: z.string(),
			role: RoleSchema,
			implicit: z.boolean(),
		}),
	),
	invites: z.array(
		z.object({
			id: z.string(),
			email: z.string(),
			role: RoleSchema,
			createdAt: z.number(),
			expiresAt: z.number(),
		}),
	),
});
export type WorkspaceMembers = z.infer<typeof MembersSchema>;

const OkSchema = z.object({ ok: z.literal(true) });
const SignedInSchema = z.object({
	user: UserSchema,
	workspaceId: z.string().optional(),
	deviceToken: z.string().optional(),
});
export type SignedIn = z.infer<typeof SignedInSchema>;

type Base = { baseUrl: string; auth: CloudflareAuth };

function post(base: Base, body: unknown): RequestInit {
	return {
		...jsonRequestInit(body, authHeaders(base.auth)),
		...authFetchInit(base.auth),
	};
}

/**
 * POST /api/auth/email/start — emails a sign-in link (same answer whether or
 * not the address has an account). `client: "mobile"` makes the emailed web
 * link hand the token to the phone app instead of redeeming it in a browser.
 */
export async function requestEmailSignInLink(
	baseUrl: string,
	email: string,
	client?: "mobile",
): Promise<void> {
	await requestJson(
		buildUrl(baseUrl, "/api/auth/email/start"),
		post({ baseUrl, auth: { kind: "cookie" } }, { email, client }),
		OkSchema,
		"requestEmailSignInLink",
	);
}

/** POST /api/auth/email/verify — browser mode sets the session cookie; device mode returns `deviceToken`. */
export async function verifyEmailSignIn(
	baseUrl: string,
	token: string,
	mode: "cookie" | "device" = "cookie",
	label?: string,
): Promise<SignedIn> {
	return requestJson(
		buildUrl(baseUrl, "/api/auth/email/verify"),
		post({ baseUrl, auth: { kind: "cookie" } }, { token, mode, label }),
		SignedInSchema,
		"verifyEmailSignIn",
	);
}

/** POST /api/invite/accept — joins the workspace and signs in. */
export async function acceptInvite(
	baseUrl: string,
	token: string,
	mode: "cookie" | "device" = "cookie",
	label?: string,
): Promise<SignedIn> {
	return requestJson(
		buildUrl(baseUrl, "/api/invite/accept"),
		post({ baseUrl, auth: { kind: "cookie" } }, { token, mode, label }),
		SignedInSchema,
		"acceptInvite",
	);
}

export async function getMe(base: Base): Promise<Me> {
	return requestJson(
		buildUrl(base.baseUrl, "/api/me"),
		{ headers: authHeaders(base.auth), ...authFetchInit(base.auth) },
		MeSchema,
		"getMe",
	);
}

/** POST /api/me/aliases — registers this device's pre-sign-in author ids; returns the full list. */
export async function addMyAliases(
	base: Base,
	aliases: readonly string[],
): Promise<string[]> {
	const data = await requestJson(
		buildUrl(base.baseUrl, "/api/me/aliases"),
		post(base, { aliases }),
		z.object({ aliases: z.array(z.string()) }),
		"addMyAliases",
	);
	return data.aliases;
}

const MySettingsSchema = z.object({
	settings: z
		.object({
			editorFont: z.string(),
			headingFont: z.string(),
			updatedAt: z.number(),
		})
		.nullable(),
});
const PutMySettingsSchema = MySettingsSchema.extend({
	settings: MySettingsSchema.shape.settings.unwrap(),
	applied: z.boolean(),
});
/** The per-person settings document (personal fonts); callers validate it before use. */
export type MySettings = NonNullable<
	z.infer<typeof MySettingsSchema>["settings"]
>;

/** GET /api/me/settings — null until saved. Older servers answer 404 (an error: keep what you have). */
export async function getMySettings(base: Base): Promise<MySettings | null> {
	const data = await requestJson(
		buildUrl(base.baseUrl, "/api/me/settings"),
		{ headers: authHeaders(base.auth), ...authFetchInit(base.auth) },
		MySettingsSchema,
		"getMySettings",
	);
	return data.settings;
}

/** PUT /api/me/settings — last writer wins; `applied: false` means a newer value is already stored (returned as `settings`). */
export async function putMySettings(
	base: Base,
	settings: MySettings,
): Promise<{ settings: MySettings; applied: boolean }> {
	return requestJson(
		buildUrl(base.baseUrl, "/api/me/settings"),
		{
			...jsonRequestInit(settings, authHeaders(base.auth), "PUT"),
			...authFetchInit(base.auth),
		},
		PutMySettingsSchema,
		"putMySettings",
	);
}

export async function listMembers(
	base: Base,
	workspaceId: string,
): Promise<WorkspaceMembers> {
	return requestJson(
		buildUrl(
			base.baseUrl,
			`/api/workspace/members?workspaceId=${encodeURIComponent(workspaceId)}`,
		),
		{ headers: authHeaders(base.auth), ...authFetchInit(base.auth) },
		MembersSchema,
		"listMembers",
	);
}

export async function inviteMember(
	base: Base,
	workspaceId: string,
	email: string,
): Promise<void> {
	await requestJson(
		buildUrl(base.baseUrl, "/api/workspace/invite"),
		post(base, { workspaceId, email }),
		z.object({ invite: z.object({ id: z.string() }) }),
		"inviteMember",
	);
}

export async function revokeInvite(
	base: Base,
	workspaceId: string,
	inviteId: string,
): Promise<void> {
	await requestJson(
		buildUrl(base.baseUrl, "/api/workspace/invite/revoke"),
		post(base, { workspaceId, inviteId }),
		OkSchema,
		"revokeInvite",
	);
}

export async function removeMember(
	base: Base,
	workspaceId: string,
	userId: string,
): Promise<void> {
	await requestJson(
		buildUrl(base.baseUrl, "/api/workspace/members/remove"),
		post(base, { workspaceId, userId }),
		OkSchema,
		"removeMember",
	);
}

/**
 * POST /api/auth/tokens — mints a per-person device token for the signed-in
 * user. Shown once. The Mac app / CLI use it exactly where they used the
 * shared password (it travels as `Authorization: Bearer <token>`).
 */
export async function createDeviceToken(
	base: Base,
	label: string,
): Promise<string> {
	const data = await requestJson(
		buildUrl(base.baseUrl, "/api/auth/tokens"),
		post(base, { label }),
		z.object({ deviceToken: z.string() }),
		"createDeviceToken",
	);
	return data.deviceToken;
}
