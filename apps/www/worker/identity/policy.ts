/**
 * Pure identity rules (no storage, no clock, no network): every decision the
 * Directory Durable Object and the routes make about who may do what lives
 * here so it is proven headless by `policy.test.ts`.
 */

export type WorkspaceRole = "owner" | "member";

/** The instance owner: the user the deprecated shared password maps to. */
export const OWNER_USER_ID = "owner";

export const LOGIN_TOKEN_TTL_MS = 15 * 60 * 1000; // magic link: 15 min
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // invite: 7 days
export const COOKIE_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // sliding, like the legacy cookie

/** Cookie session values minted by the per-user flow (legacy KV sessions are bare hex). */
export const USER_SESSION_PREFIX = "u_";
/** Bearer device tokens (Mac app, CLI, phone). Anything else in a bearer header is the legacy password. */
export const DEVICE_TOKEN_PREFIX = "mdly_dt_";

export const RATE_LIMITS = {
	/** Magic-link sends per target email. */
	loginPerEmail: { max: 5, windowMs: 60 * 60 * 1000 },
	/** Magic-link sends per caller IP. */
	loginPerIp: { max: 20, windowMs: 60 * 60 * 1000 },
	/** Invite sends per target email. */
	invitePerEmail: { max: 5, windowMs: 60 * 60 * 1000 },
	/** Invite sends per caller IP. */
	invitePerIp: { max: 30, windowMs: 60 * 60 * 1000 },
} as const;

export type RateLimit = { max: number; windowMs: number };

/** Lower-cased, trimmed email, or null when it is not a plausible address. */
export function normalizeEmail(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const email = raw.trim().toLowerCase();
	if (email.length < 3 || email.length > 254) return null;
	// Deliberately loose: one @, something on each side, a dot in the
	// domain, no whitespace/angle brackets/quotes (header-injection safe).
	if (!/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(email)) return null;
	return email;
}

/** Default display name for a new user: the email's local part. */
export function defaultDisplayName(email: string): string {
	return email.split("@")[0] || email;
}

export function roleRank(role: WorkspaceRole | null): number {
	return role === "owner" ? 2 : role === "member" ? 1 : 0;
}

/** True when `have` is at least `need`. `null` = no access at all. */
export function hasRole(have: WorkspaceRole | null, need: WorkspaceRole): boolean {
	return roleRank(have) >= roleRank(need);
}

/**
 * Effective role of a user in a workspace. The instance owner is implicitly
 * owner of every workspace (that is what the shared password always meant);
 * everyone else needs an explicit membership row.
 */
export function effectiveRole(
	userId: string,
	membershipRole: WorkspaceRole | null,
): WorkspaceRole | null {
	if (userId === OWNER_USER_ID) return "owner";
	return membershipRole;
}

export type RemoveDecision =
	| { ok: true }
	| {
			ok: false;
			code: "NOT_OWNER" | "NOT_MEMBER" | "LAST_OWNER";
			message: string;
	  };

/**
 * Can `actorId` remove `targetId` from a workspace?
 * `members` = explicit membership rows; the instance owner is an implicit,
 * non-removable owner of every workspace, so it always counts as an owner.
 */
export function decideRemoveMember(args: {
	actorId: string;
	targetId: string;
	members: { userId: string; role: WorkspaceRole }[];
}): RemoveDecision {
	const role = (id: string) =>
		effectiveRole(id, args.members.find((m) => m.userId === id)?.role ?? null);
	if (role(args.actorId) !== "owner") {
		return {
			ok: false,
			code: "NOT_OWNER",
			message: "Only a workspace owner can remove members.",
		};
	}
	if (args.targetId === OWNER_USER_ID) {
		return {
			ok: false,
			code: "LAST_OWNER",
			message: "The workspace owner can't be removed.",
		};
	}
	const targetRole = role(args.targetId);
	if (targetRole === null) {
		return { ok: false, code: "NOT_MEMBER", message: "Not a member." };
	}
	if (targetRole === "owner") {
		const owners = new Set(
			args.members.filter((m) => m.role === "owner").map((m) => m.userId),
		);
		owners.add(OWNER_USER_ID);
		if (owners.size <= 1) {
			return {
				ok: false,
				code: "LAST_OWNER",
				message: "A workspace needs at least one owner.",
			};
		}
	}
	return { ok: true };
}

export type TokenState =
	| "valid"
	| "missing"
	| "expired"
	| "used"
	| "revoked";

/** Single-use, expiring token state (invites and magic links share it). */
export function tokenState(
	row: {
		expiresAt: number;
		usedAt: number | null;
		revokedAt?: number | null;
	} | null,
	now: number,
): TokenState {
	if (!row) return "missing";
	if (row.revokedAt) return "revoked";
	if (row.usedAt) return "used";
	if (now >= row.expiresAt) return "expired";
	return "valid";
}

/** Sliding-window rate limit: allowed when fewer than `max` events fall inside the window. */
export function rateLimitDecision(
	eventTimes: number[],
	limit: RateLimit,
	now: number,
): { allowed: true } | { allowed: false; retryAfterMs: number } {
	const recent = eventTimes
		.filter((t) => t > now - limit.windowMs)
		.sort((a, b) => a - b);
	if (recent.length < limit.max) return { allowed: true };
	const oldest = recent[recent.length - limit.max] ?? now;
	return { allowed: false, retryAfterMs: oldest + limit.windowMs - now };
}

/** Constant-time string compare: always walks the longer length. */
export function timingSafeEqual(a: string, b: string): boolean {
	const enc = new TextEncoder();
	const aBytes = enc.encode(a);
	const bBytes = enc.encode(b);
	const length = Math.max(aBytes.length, bBytes.length);
	let diff = aBytes.length ^ bBytes.length;
	for (let i = 0; i < length; i++) {
		diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
	}
	return diff === 0;
}

export function randomToken(prefix = ""): string {
	const bytes = new Uint8Array(32);
	crypto.getRandomValues(bytes);
	return (
		prefix + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")
	);
}

/** Tokens are 256-bit random, so a plain SHA-256 is a safe at-rest hash. */
export async function hashToken(token: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(token),
	);
	return [...new Uint8Array(digest)]
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}
