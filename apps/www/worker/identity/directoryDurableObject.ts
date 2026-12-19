import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.js";
import {
	COOKIE_SESSION_TTL_MS,
	decideRemoveMember,
	defaultDisplayName,
	effectiveRole,
	INVITE_TTL_MS,
	LOGIN_TOKEN_TTL_MS,
	normalizeEmail,
	OWNER_USER_ID,
	type RateLimit,
	rateLimitDecision,
	type TokenState,
	tokenState,
	type WorkspaceRole,
} from "./policy.js";
import {
	incomingWins,
	MAX_CLOCK_LEAD_MS,
	parseUserSettings,
	type UserSettings,
} from "./userSettings.js";

/**
 * The identity directory: ONE Durable Object instance (`idFromName("global")`)
 * holding users, workspace memberships, invites, magic-link tokens, sessions
 * and device tokens in SQLite.
 *
 * Why a DO and not KV (which the legacy cookie sessions use): revocation and
 * single-use tokens need strong consistency. A removed member must lose
 * access on the very next request, and two concurrent accepts of one invite
 * must yield exactly one winner. Every method below is synchronous (no
 * `await` between read and write), so the DO's single-threaded execution
 * makes each check-and-set atomic.
 *
 * Secrets never reach this object in the clear: the Worker hashes every
 * token (SHA-256) before calling in, and only hashes are stored.
 */

export type SessionKind = "cookie" | "device";

export type DirectoryUser = {
	id: string;
	email: string | null;
	displayName: string;
};

export type ResolvedSession = {
	user: DirectoryUser;
	sessionId: string;
	kind: SessionKind;
};

export type MemberView = {
	userId: string;
	email: string | null;
	displayName: string;
	role: WorkspaceRole;
	/** True for the instance owner: implicit owner of every workspace, not removable. */
	implicit: boolean;
};

export type InviteView = {
	id: string;
	email: string;
	role: WorkspaceRole;
	createdAt: number;
	expiresAt: number;
};

export type DeviceTokenView = {
	id: string;
	label: string;
	createdAt: number;
	lastUsedAt: number | null;
};

export type DirectoryFailure = {
	ok: false;
	code:
		| "INVITE_INVALID"
		| "LOGIN_INVALID"
		| "ALREADY_MEMBER"
		| "NOT_OWNER"
		| "NOT_MEMBER"
		| "LAST_OWNER"
		| "NOT_FOUND"
		| "BAD_EMAIL";
	message: string;
};

function tokenFailure(
	code: "INVITE_INVALID" | "LOGIN_INVALID",
	state: TokenState,
): DirectoryFailure {
	const what = code === "INVITE_INVALID" ? "invite" : "sign-in link";
	const why =
		state === "expired"
			? "has expired"
			: state === "used"
				? "was already used"
				: state === "revoked"
					? "was cancelled"
					: "is not valid";
	return { ok: false, code, message: `This ${what} ${why}.` };
}

const MAX_ALIASES_PER_USER = 50;

function newId(): string {
	return crypto.randomUUID();
}

export class DirectoryDurableObject extends DurableObject<Env> {
	private readonly sql: SqlStorage;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.sql = ctx.storage.sql;
		this.sql.exec(`
			CREATE TABLE IF NOT EXISTS users (
				id TEXT PRIMARY KEY,
				email TEXT UNIQUE,
				displayName TEXT NOT NULL,
				createdAt INTEGER NOT NULL
			);
			CREATE TABLE IF NOT EXISTS user_aliases (
				userId TEXT NOT NULL,
				alias TEXT NOT NULL,
				createdAt INTEGER NOT NULL,
				PRIMARY KEY (userId, alias)
			);
			CREATE TABLE IF NOT EXISTS user_settings (
				userId TEXT PRIMARY KEY,
				json TEXT NOT NULL,
				updatedAt INTEGER NOT NULL
			);
			CREATE TABLE IF NOT EXISTS memberships (
				workspaceId TEXT NOT NULL,
				userId TEXT NOT NULL,
				role TEXT NOT NULL,
				createdAt INTEGER NOT NULL,
				PRIMARY KEY (workspaceId, userId)
			);
			CREATE INDEX IF NOT EXISTS memberships_user ON memberships (userId);
			CREATE TABLE IF NOT EXISTS invites (
				id TEXT PRIMARY KEY,
				tokenHash TEXT NOT NULL UNIQUE,
				workspaceId TEXT NOT NULL,
				email TEXT NOT NULL,
				role TEXT NOT NULL,
				invitedBy TEXT NOT NULL,
				createdAt INTEGER NOT NULL,
				expiresAt INTEGER NOT NULL,
				usedAt INTEGER,
				usedBy TEXT,
				revokedAt INTEGER
			);
			CREATE INDEX IF NOT EXISTS invites_workspace ON invites (workspaceId);
			CREATE TABLE IF NOT EXISTS login_tokens (
				tokenHash TEXT PRIMARY KEY,
				userId TEXT NOT NULL,
				createdAt INTEGER NOT NULL,
				expiresAt INTEGER NOT NULL,
				usedAt INTEGER
			);
			CREATE TABLE IF NOT EXISTS sessions (
				id TEXT PRIMARY KEY,
				tokenHash TEXT NOT NULL UNIQUE,
				userId TEXT NOT NULL,
				kind TEXT NOT NULL,
				label TEXT NOT NULL,
				createdAt INTEGER NOT NULL,
				expiresAt INTEGER,
				lastUsedAt INTEGER,
				revokedAt INTEGER
			);
			CREATE INDEX IF NOT EXISTS sessions_user ON sessions (userId);
			CREATE TABLE IF NOT EXISTS rate_events (
				key TEXT NOT NULL,
				at INTEGER NOT NULL
			);
			CREATE INDEX IF NOT EXISTS rate_events_key ON rate_events (key, at);
			CREATE TABLE IF NOT EXISTS outbox (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				recipient TEXT NOT NULL,
				subject TEXT NOT NULL,
				text TEXT NOT NULL,
				at INTEGER NOT NULL
			);
		`);
	}

	// --- users ---------------------------------------------------------

	/**
	 * Keeps the instance-owner row in step with `OWNER_EMAIL` (the email the
	 * owner signs in with; the shared password maps to the same user).
	 */
	private syncOwner(): void {
		const email = normalizeEmail(this.env.OWNER_EMAIL);
		const row = this.sql
			.exec<{ email: string | null }>(
				`SELECT email FROM users WHERE id = ?`,
				OWNER_USER_ID,
			)
			.toArray()[0];
		if (!row) {
			// An existing non-owner user with this email would collide on the
			// UNIQUE column; the owner wins the address.
			if (email)
				this.sql.exec(`UPDATE users SET email = NULL WHERE email = ?`, email);
			this.sql.exec(
				`INSERT INTO users (id, email, displayName, createdAt) VALUES (?, ?, ?, ?)`,
				OWNER_USER_ID,
				email,
				email ? defaultDisplayName(email) : "Owner",
				Date.now(),
			);
		} else if (row.email !== email) {
			if (email)
				this.sql.exec(
					`UPDATE users SET email = NULL WHERE email = ? AND id != ?`,
					email,
					OWNER_USER_ID,
				);
			this.sql.exec(
				`UPDATE users SET email = ? WHERE id = ?`,
				email,
				OWNER_USER_ID,
			);
		}
	}

	private userById(id: string): DirectoryUser | null {
		return (
			this.sql
				.exec<DirectoryUser>(
					`SELECT id, email, displayName FROM users WHERE id = ?`,
					id,
				)
				.toArray()[0] ?? null
		);
	}

	private userByEmail(email: string): DirectoryUser | null {
		return (
			this.sql
				.exec<DirectoryUser>(
					`SELECT id, email, displayName FROM users WHERE email = ?`,
					email,
				)
				.toArray()[0] ?? null
		);
	}

	getUser(id: string): DirectoryUser | null {
		this.syncOwner();
		return this.userById(id);
	}

	/**
	 * Older author ids that are also this person (per-computer ids the Mac
	 * signed comments with before sign-in). Clients treat them as "mine".
	 */
	aliasesOf(userId: string): string[] {
		return this.sql
			.exec<{ alias: string }>(
				`SELECT alias FROM user_aliases WHERE userId = ? ORDER BY createdAt, alias`,
				userId,
			)
			.toArray()
			.map((row) => row.alias);
	}

	/** Adds aliases (idempotent; capped per user so one account can't grow it forever). */
	addAliases(userId: string, aliases: readonly string[]): string[] {
		const known = new Set(this.aliasesOf(userId));
		const now = Date.now();
		for (const alias of aliases) {
			if (known.size >= MAX_ALIASES_PER_USER) break;
			if (known.has(alias) || alias === userId) continue;
			this.sql.exec(
				`INSERT OR IGNORE INTO user_aliases (userId, alias, createdAt) VALUES (?, ?, ?)`,
				userId,
				alias,
				now,
			);
			known.add(alias);
		}
		return this.aliasesOf(userId);
	}

	// --- per-person settings -------------------------------------------

	/** The person's settings document, or null when none was ever saved. */
	getUserSettings(userId: string): UserSettings | null {
		const row = this.sql
			.exec<{ json: string }>(
				`SELECT json FROM user_settings WHERE userId = ?`,
				userId,
			)
			.toArray()[0];
		if (!row) return null;
		try {
			return parseUserSettings(JSON.parse(row.json));
		} catch {
			return null;
		}
	}

	/**
	 * Saves `incoming` when it is newer than what is stored (last writer wins).
	 * A stamp ahead of this server's clock by more than a few minutes is
	 * clamped so a wrong Mac clock can't make its value unbeatable. Returns
	 * what is stored afterwards and whether `incoming` was applied.
	 */
	putUserSettings(
		userId: string,
		incoming: UserSettings,
	): { settings: UserSettings; applied: boolean } {
		const now = Date.now();
		const next: UserSettings = {
			...incoming,
			updatedAt: Math.min(incoming.updatedAt, now + MAX_CLOCK_LEAD_MS),
		};
		const stored = this.getUserSettings(userId);
		if (stored && !incomingWins(stored, next))
			return { settings: stored, applied: false };
		this.sql.exec(
			`INSERT INTO user_settings (userId, json, updatedAt) VALUES (?, ?, ?)
			 ON CONFLICT(userId) DO UPDATE SET json = excluded.json, updatedAt = excluded.updatedAt`,
			userId,
			JSON.stringify(next),
			next.updatedAt,
		);
		return { settings: next, applied: true };
	}

	// --- sessions ------------------------------------------------------

	private createSession(
		userId: string,
		tokenHash: string,
		kind: SessionKind,
		label: string,
		now: number,
	): string {
		const id = newId();
		this.sql.exec(
			`INSERT INTO sessions (id, tokenHash, userId, kind, label, createdAt, expiresAt, lastUsedAt)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			id,
			tokenHash,
			userId,
			kind,
			label.slice(0, 200),
			now,
			kind === "cookie" ? now + COOKIE_SESSION_TTL_MS : null,
			now,
		);
		return id;
	}

	/**
	 * Resolves a hashed session/device token to its user, or null. Cookie
	 * sessions slide forward (same 30-day sliding rule as the legacy cookie).
	 */
	resolveSession(tokenHash: string, kind: SessionKind): ResolvedSession | null {
		this.syncOwner();
		const now = Date.now();
		const row = this.sql
			.exec<{
				id: string;
				userId: string;
				expiresAt: number | null;
				revokedAt: number | null;
				lastUsedAt: number | null;
			}>(
				`SELECT id, userId, expiresAt, revokedAt, lastUsedAt FROM sessions
				 WHERE tokenHash = ? AND kind = ?`,
				tokenHash,
				kind,
			)
			.toArray()[0];
		if (!row || row.revokedAt) return null;
		if (row.expiresAt !== null && now >= row.expiresAt) return null;
		const user = this.userById(row.userId);
		if (!user) return null;
		// Throttle the bookkeeping write to once a minute per session.
		if (!row.lastUsedAt || now - row.lastUsedAt > 60_000) {
			this.sql.exec(
				`UPDATE sessions SET lastUsedAt = ?, expiresAt = ? WHERE id = ?`,
				now,
				kind === "cookie" ? now + COOKIE_SESSION_TTL_MS : null,
				row.id,
			);
		}
		return { user, sessionId: row.id, kind };
	}

	/**
	 * `resolveSession` + `roleIn` in ONE call (sync efficiency fix 3): every
	 * workspace-scoped API request used to make two round trips to this
	 * single global object. Read live, never cached, so a removed member or
	 * a revoked token is refused on the very next request. `role` is null
	 * when the user is not a member of `workspaceId`.
	 */
	resolveAccess(
		tokenHash: string,
		kind: SessionKind,
		workspaceId: string,
	): (ResolvedSession & { role: WorkspaceRole | null }) | null {
		const resolved = this.resolveSession(tokenHash, kind);
		if (!resolved) return null;
		return { ...resolved, role: this.roleIn(resolved.user.id, workspaceId) };
	}

	deleteSessionByHash(tokenHash: string): void {
		this.sql.exec(`DELETE FROM sessions WHERE tokenHash = ?`, tokenHash);
	}

	createDeviceToken(
		userId: string,
		tokenHash: string,
		label: string,
	): DeviceTokenView {
		const now = Date.now();
		const id = this.createSession(userId, tokenHash, "device", label, now);
		return { id, label: label.slice(0, 200), createdAt: now, lastUsedAt: now };
	}

	listDeviceTokens(userId: string): DeviceTokenView[] {
		return this.sql
			.exec<DeviceTokenView>(
				`SELECT id, label, createdAt, lastUsedAt FROM sessions
				 WHERE userId = ? AND kind = 'device' AND revokedAt IS NULL
				 ORDER BY createdAt DESC`,
				userId,
			)
			.toArray();
	}

	revokeDeviceToken(userId: string, id: string): boolean {
		const cursor = this.sql.exec(
			`UPDATE sessions SET revokedAt = ? WHERE id = ? AND userId = ? AND kind = 'device' AND revokedAt IS NULL`,
			Date.now(),
			id,
			userId,
		);
		return cursor.rowsWritten > 0;
	}

	// --- membership ----------------------------------------------------

	private membershipRole(
		workspaceId: string,
		userId: string,
	): WorkspaceRole | null {
		const row = this.sql
			.exec<{ role: WorkspaceRole }>(
				`SELECT role FROM memberships WHERE workspaceId = ? AND userId = ?`,
				workspaceId,
				userId,
			)
			.toArray()[0];
		return row?.role ?? null;
	}

	roleIn(userId: string, workspaceId: string): WorkspaceRole | null {
		return effectiveRole(userId, this.membershipRole(workspaceId, userId));
	}

	/** Filters registry names down to those the user can open. */
	accessibleWorkspaces(userId: string, names: string[]): string[] {
		if (userId === OWNER_USER_ID) return names;
		const mine = new Set(
			this.sql
				.exec<{ workspaceId: string }>(
					`SELECT workspaceId FROM memberships WHERE userId = ?`,
					userId,
				)
				.toArray()
				.map((r) => r.workspaceId),
		);
		return names.filter((n) => mine.has(n));
	}

	/** Called when a (non-instance-owner) user creates a workspace: they own it. */
	grantOwnership(workspaceId: string, userId: string): void {
		if (userId === OWNER_USER_ID) return;
		this.sql.exec(
			`INSERT INTO memberships (workspaceId, userId, role, createdAt) VALUES (?, ?, 'owner', ?)
			 ON CONFLICT(workspaceId, userId) DO UPDATE SET role = 'owner'`,
			workspaceId,
			userId,
			Date.now(),
		);
	}

	/** Workspace deleted: drop its memberships and pending invites. */
	forgetWorkspace(workspaceId: string): void {
		this.sql.exec(`DELETE FROM memberships WHERE workspaceId = ?`, workspaceId);
		this.sql.exec(`DELETE FROM invites WHERE workspaceId = ?`, workspaceId);
	}

	listMembers(workspaceId: string): {
		members: MemberView[];
		invites: InviteView[];
	} {
		this.syncOwner();
		const owner = this.userById(OWNER_USER_ID);
		const explicit = this.sql
			.exec<{
				userId: string;
				email: string | null;
				displayName: string;
				role: WorkspaceRole;
			}>(
				`SELECT m.userId, u.email, u.displayName, m.role FROM memberships m
				 JOIN users u ON u.id = m.userId
				 WHERE m.workspaceId = ? AND m.userId != ?
				 ORDER BY m.createdAt`,
				workspaceId,
				OWNER_USER_ID,
			)
			.toArray()
			.map((m) => ({ ...m, implicit: false }));
		const members: MemberView[] = [
			...(owner
				? [
						{
							userId: owner.id,
							email: owner.email,
							displayName: owner.displayName,
							role: "owner" as const,
							implicit: true,
						},
					]
				: []),
			...explicit,
		];
		const invites = this.sql
			.exec<InviteView>(
				`SELECT id, email, role, createdAt, expiresAt FROM invites
				 WHERE workspaceId = ? AND usedAt IS NULL AND revokedAt IS NULL AND expiresAt > ?
				 ORDER BY createdAt DESC`,
				workspaceId,
				Date.now(),
			)
			.toArray();
		return { members, invites };
	}

	removeMember(args: {
		actorId: string;
		workspaceId: string;
		targetId: string;
	}): { ok: true; removedEmail: string | null } | DirectoryFailure {
		const members = this.sql
			.exec<{ userId: string; role: WorkspaceRole }>(
				`SELECT userId, role FROM memberships WHERE workspaceId = ?`,
				args.workspaceId,
			)
			.toArray();
		const decision = decideRemoveMember({ ...args, members });
		if (!decision.ok) return decision;
		this.sql.exec(
			`DELETE FROM memberships WHERE workspaceId = ? AND userId = ?`,
			args.workspaceId,
			args.targetId,
		);
		const email = this.userById(args.targetId)?.email ?? null;
		// Also cancel any pending invite for the same address, so the removed
		// person can't walk back in with an old link.
		if (email) {
			this.sql.exec(
				`UPDATE invites SET revokedAt = ? WHERE workspaceId = ? AND email = ? AND usedAt IS NULL AND revokedAt IS NULL`,
				Date.now(),
				args.workspaceId,
				email,
			);
		}
		return { ok: true, removedEmail: email };
	}

	// --- invites -------------------------------------------------------

	createInvite(args: {
		workspaceId: string;
		email: string;
		role: WorkspaceRole;
		invitedBy: string;
		tokenHash: string;
	}): { ok: true; invite: InviteView } | DirectoryFailure {
		this.syncOwner();
		const email = normalizeEmail(args.email);
		if (!email)
			return {
				ok: false,
				code: "BAD_EMAIL",
				message: "Enter a valid email address.",
			};
		if (this.roleIn(args.invitedBy, args.workspaceId) !== "owner") {
			return {
				ok: false,
				code: "NOT_OWNER",
				message: "Only a workspace owner can invite.",
			};
		}
		const existing = this.userByEmail(email);
		if (existing && this.roleIn(existing.id, args.workspaceId) !== null) {
			return {
				ok: false,
				code: "ALREADY_MEMBER",
				message: `${email} is already a member.`,
			};
		}
		const now = Date.now();
		// One live invite per (workspace, email): a re-invite replaces the old link.
		this.sql.exec(
			`UPDATE invites SET revokedAt = ? WHERE workspaceId = ? AND email = ? AND usedAt IS NULL AND revokedAt IS NULL`,
			now,
			args.workspaceId,
			email,
		);
		const id = newId();
		const invite: InviteView = {
			id,
			email,
			role: args.role,
			createdAt: now,
			expiresAt: now + INVITE_TTL_MS,
		};
		this.sql.exec(
			`INSERT INTO invites (id, tokenHash, workspaceId, email, role, invitedBy, createdAt, expiresAt)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			id,
			args.tokenHash,
			args.workspaceId,
			email,
			args.role,
			args.invitedBy,
			now,
			invite.expiresAt,
		);
		return { ok: true, invite };
	}

	revokeInvite(workspaceId: string, inviteId: string): boolean {
		return (
			this.sql.exec(
				`UPDATE invites SET revokedAt = ? WHERE id = ? AND workspaceId = ? AND usedAt IS NULL AND revokedAt IS NULL`,
				Date.now(),
				inviteId,
				workspaceId,
			).rowsWritten > 0
		);
	}

	/**
	 * Accepts an invite and signs the invitee in. Consuming the invite,
	 * creating/finding the user, adding the membership and minting the
	 * session all happen in one synchronous transaction, so of two
	 * concurrent accepts exactly one wins; the other sees "already used".
	 */
	acceptInvite(args: {
		tokenHash: string;
		sessionHash: string;
		kind: SessionKind;
		label: string;
	}):
		| { ok: true; user: DirectoryUser; workspaceId: string }
		| DirectoryFailure {
		this.syncOwner();
		return this.ctx.storage.transactionSync(() => {
			const now = Date.now();
			const row = this.sql
				.exec<{
					id: string;
					workspaceId: string;
					email: string;
					role: WorkspaceRole;
					expiresAt: number;
					usedAt: number | null;
					revokedAt: number | null;
				}>(
					`SELECT id, workspaceId, email, role, expiresAt, usedAt, revokedAt FROM invites WHERE tokenHash = ?`,
					args.tokenHash,
				)
				.toArray()[0];
			const state = tokenState(row ?? null, now);
			if (state !== "valid" || !row)
				return tokenFailure("INVITE_INVALID", state);

			let user = this.userByEmail(row.email);
			if (!user) {
				user = {
					id: newId(),
					email: row.email,
					displayName: defaultDisplayName(row.email),
				};
				this.sql.exec(
					`INSERT INTO users (id, email, displayName, createdAt) VALUES (?, ?, ?, ?)`,
					user.id,
					user.email,
					user.displayName,
					now,
				);
			}
			if (user.id !== OWNER_USER_ID) {
				// Never downgrade an existing owner via a member invite.
				this.sql.exec(
					`INSERT INTO memberships (workspaceId, userId, role, createdAt) VALUES (?, ?, ?, ?)
					 ON CONFLICT(workspaceId, userId) DO UPDATE SET role = CASE WHEN memberships.role = 'owner' THEN 'owner' ELSE excluded.role END`,
					row.workspaceId,
					user.id,
					row.role,
					now,
				);
			}
			this.sql.exec(
				`UPDATE invites SET usedAt = ?, usedBy = ? WHERE id = ?`,
				now,
				user.id,
				row.id,
			);
			this.createSession(user.id, args.sessionHash, args.kind, args.label, now);
			return { ok: true as const, user, workspaceId: row.workspaceId };
		});
	}

	// --- magic links ---------------------------------------------------

	/**
	 * Stores a magic-link token for a KNOWN user. Unknown emails get
	 * `{ userExists: false }` and no token; the route answers the same either
	 * way so the endpoint can't be used to discover who has an account.
	 */
	startLogin(email: string, tokenHash: string): { userExists: boolean } {
		this.syncOwner();
		const normalized = normalizeEmail(email);
		const user = normalized ? this.userByEmail(normalized) : null;
		if (!user) return { userExists: false };
		const now = Date.now();
		this.sql.exec(
			`INSERT INTO login_tokens (tokenHash, userId, createdAt, expiresAt) VALUES (?, ?, ?, ?)`,
			tokenHash,
			user.id,
			now,
			now + LOGIN_TOKEN_TTL_MS,
		);
		return { userExists: true };
	}

	/** Drops a token whose email could not be sent, so it can never be used. */
	cancelLogin(tokenHash: string): void {
		this.sql.exec(`DELETE FROM login_tokens WHERE tokenHash = ?`, tokenHash);
	}

	cancelInviteByHash(tokenHash: string): void {
		this.sql.exec(`DELETE FROM invites WHERE tokenHash = ?`, tokenHash);
	}

	verifyLogin(args: {
		tokenHash: string;
		sessionHash: string;
		kind: SessionKind;
		label: string;
	}): { ok: true; user: DirectoryUser } | DirectoryFailure {
		this.syncOwner();
		return this.ctx.storage.transactionSync(() => {
			const now = Date.now();
			const row = this.sql
				.exec<{ userId: string; expiresAt: number; usedAt: number | null }>(
					`SELECT userId, expiresAt, usedAt FROM login_tokens WHERE tokenHash = ?`,
					args.tokenHash,
				)
				.toArray()[0];
			const state = tokenState(row ?? null, now);
			if (state !== "valid" || !row)
				return tokenFailure("LOGIN_INVALID", state);
			const user = this.userById(row.userId);
			if (!user) return tokenFailure("LOGIN_INVALID", "missing");
			this.sql.exec(
				`UPDATE login_tokens SET usedAt = ? WHERE tokenHash = ?`,
				now,
				args.tokenHash,
			);
			this.createSession(user.id, args.sessionHash, args.kind, args.label, now);
			// Housekeeping: old tokens are useless after expiry.
			this.sql.exec(
				`DELETE FROM login_tokens WHERE expiresAt < ?`,
				now - 24 * 60 * 60 * 1000,
			);
			return { ok: true as const, user };
		});
	}

	// --- rate limiting -------------------------------------------------

	/**
	 * Checks every key against its limit and, only if ALL allow, records one
	 * event per key. Atomic (synchronous), so concurrent sends can't both
	 * slip under a limit.
	 */
	consumeRate(
		checks: { key: string; limit: RateLimit }[],
	): { allowed: true } | { allowed: false; retryAfterMs: number } {
		const now = Date.now();
		let worst = 0;
		for (const { key, limit } of checks) {
			const times = this.sql
				.exec<{ at: number }>(
					`SELECT at FROM rate_events WHERE key = ? AND at > ?`,
					key,
					now - limit.windowMs,
				)
				.toArray()
				.map((r) => r.at);
			const decision = rateLimitDecision(times, limit, now);
			if (!decision.allowed) worst = Math.max(worst, decision.retryAfterMs);
		}
		if (worst > 0) return { allowed: false, retryAfterMs: worst };
		for (const { key } of checks) {
			this.sql.exec(
				`INSERT INTO rate_events (key, at) VALUES (?, ?)`,
				key,
				now,
			);
		}
		this.sql.exec(
			`DELETE FROM rate_events WHERE at < ?`,
			now - 24 * 60 * 60 * 1000,
		);
		return { allowed: true };
	}

	// --- test/dev outbox (fake mailer) ---------------------------------

	recordOutbox(message: { to: string; subject: string; text: string }): void {
		this.sql.exec(
			`INSERT INTO outbox (recipient, subject, text, at) VALUES (?, ?, ?, ?)`,
			message.to,
			message.subject,
			message.text,
			Date.now(),
		);
	}

	readOutbox(): { to: string; subject: string; text: string }[] {
		return this.sql
			.exec<{ to: string; subject: string; text: string }>(
				`SELECT recipient AS "to", subject, text FROM outbox ORDER BY seq`,
			)
			.toArray();
	}
}
