import type { WorkspaceDurableObject } from "./durableObject/workspaceDurableObject.js";
import type { DirectoryDurableObject } from "./identity/directoryDurableObject.js";
import type { EmailSendingBinding } from "./identity/mailer.js";

/**
 * Cloudflare bindings for the garden.theindie.app Worker.
 *
 * Mirrors the shape of apps/notion-web/worker/env.ts: one KV namespace for
 * session state, static SPA assets, plus (new here) one Durable Object
 * namespace (SQLite-backed, one instance per workspace via idFromName) and
 * one R2 bucket for content-addressed asset/version bytes.
 */
export type Env = {
	/** Static SPA assets (Vite `dist`). */
	ASSETS: Fetcher;
	/** session-id -> stored session (JSON). Also used as the workspace registry. */
	SESSIONS: KVNamespace;
	/** One Durable Object instance per workspace name (idFromName(name)). */
	WORKSPACE_DO: DurableObjectNamespace<WorkspaceDurableObject>;
	/** Content-addressed asset bytes: key = `assets/<sha256>`. */
	ASSET_BUCKET: R2Bucket;

	/** Identity directory (users, memberships, invites, sessions): one instance, `idFromName("global")`. */
	DIRECTORY_DO: DurableObjectNamespace<DirectoryDurableObject>;

	/**
	 * DEPRECATED (2026-12-08): the single shared login password. Still accepted
	 * (cookie login + `Authorization: Bearer <password>`) and mapped to the
	 * instance owner so pre-identity Mac/web clients keep working. Remove once
	 * every client signs in per person.
	 */
	APP_PASSWORD: string;

	/** The instance owner's email: signs in by magic link as the same user the password maps to. */
	OWNER_EMAIL?: string;
	/** Cloudflare Email Sending `send_email` binding. Absent = sends fail with EMAIL_NOT_CONFIGURED. */
	EMAIL?: EmailSendingBinding;
	/** Sender address on a domain onboarded to Email Sending, e.g. `noreply@theindie.app`. */
	MAIL_FROM?: string;
	/** `"outbox"` = fake transport recording into the directory DO (tests only). */
	MAIL_TRANSPORT?: string;
	/** `"1"` = print unsent mail (with its link) to the dev console. Local dev only. */
	MAIL_DEV_LOG?: string;
	/** Origin used to build emailed links; defaults to the request's origin. */
	PUBLIC_ORIGIN?: string;

	/**
	 * Per-workspace storage cap in bytes, enforced at the application level as
	 * an early, specific error ahead of the DO SQLite storage's own hard
	 * (10GB) ceiling. Overridable so tests can exercise the cap cheaply
	 * without writing gigabytes of fixture data.
	 */
	WORKSPACE_STORAGE_CAP_BYTES?: string;
};

export const DEFAULT_WORKSPACE_STORAGE_CAP_BYTES = 10 * 1024 * 1024 * 1024; // 10GB

export function workspaceStorageCapBytes(env: Env): number {
	const raw = env.WORKSPACE_STORAGE_CAP_BYTES;
	if (!raw) return DEFAULT_WORKSPACE_STORAGE_CAP_BYTES;
	const parsed = Number(raw);
	return Number.isFinite(parsed) && parsed > 0
		? parsed
		: DEFAULT_WORKSPACE_STORAGE_CAP_BYTES;
}

/** Session stored in KV, keyed by the httpOnly cookie's session id. */
export type StoredSession = {
	createdAt: number;
};
