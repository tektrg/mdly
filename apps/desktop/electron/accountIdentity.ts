import fs from "node:fs/promises";
import path from "node:path";
import {
	type AccountUser,
	type CommentAuthor,
	commentAuthorFor,
	type Me,
} from "@mdly/team-view";

/**
 * The Mac's comment identity. Signed in to sync, comments are written as the
 * sync account (the same id the phone and server use); signed out, as this
 * computer's actor id. The account and its device aliases are cached in
 * `account-identity.json` (userData) so it all works offline. On refresh the
 * Mac registers its actor id as an alias of the account, so comments it wrote
 * before sign-in count as "mine" on every device.
 */

const FILE_NAME = "account-identity.json";

export interface CachedAccount {
	baseUrl: string;
	user: AccountUser;
	aliases: string[];
}

export interface SyncCredential {
	baseUrl: string;
	token: string;
}

export interface AccountIdentityDeps {
	userDataDir: string;
	getMe(
		cred: SyncCredential,
	): Promise<{ user: AccountUser; aliases: string[] }>;
	addAliases(cred: SyncCredential, aliases: string[]): Promise<string[]>;
}

function parse(raw: string): CachedAccount | null {
	try {
		const v = JSON.parse(raw) as Partial<CachedAccount>;
		if (
			typeof v.baseUrl !== "string" ||
			typeof v.user?.id !== "string" ||
			!v.user.id ||
			typeof v.user.displayName !== "string"
		)
			return null;
		const aliases = Array.isArray(v.aliases)
			? v.aliases.filter((a): a is string => typeof a === "string")
			: [];
		return {
			baseUrl: v.baseUrl,
			user: { id: v.user.id, displayName: v.user.displayName },
			aliases,
		};
	} catch {
		return null;
	}
}

/** The viewer for "is this mine": the author plus this device id and the account's aliases. */
export function viewerFor(
	author: CommentAuthor,
	account: CachedAccount | null,
	deviceId: string,
): Me {
	const aliases = new Set([...(account?.aliases ?? []), deviceId]);
	aliases.delete(author.id);
	return { ...author, aliases: [...aliases] };
}

export function createAccountIdentity(deps: AccountIdentityDeps) {
	const filePath = path.join(deps.userDataDir, FILE_NAME);
	let cached: Promise<CachedAccount | null> | null = null;

	async function read(): Promise<CachedAccount | null> {
		try {
			return parse(await fs.readFile(filePath, "utf8"));
		} catch {
			return null;
		}
	}

	async function write(next: CachedAccount | null): Promise<void> {
		cached = Promise.resolve(next);
		if (next === null) {
			await fs.rm(filePath, { force: true });
			return;
		}
		await fs.mkdir(deps.userDataDir, { recursive: true });
		await fs.writeFile(filePath, JSON.stringify(next, null, 2));
	}

	return {
		/** Cached account, or null when signed out. Never touches the network. */
		account(): Promise<CachedAccount | null> {
			cached ??= read();
			return cached;
		},

		async author(deviceId: string, deviceLabel: string) {
			const account = await this.account();
			return commentAuthorFor(account?.user ?? null, deviceId, deviceLabel);
		},

		async viewer(deviceId: string, deviceLabel: string): Promise<Me> {
			const account = await this.account();
			return viewerFor(
				commentAuthorFor(account?.user ?? null, deviceId, deviceLabel),
				account,
				deviceId,
			);
		},

		/**
		 * `cred` null = no sync credential (signed out): forget the account.
		 * Network failures keep the cached account (offline).
		 */
		async refresh(
			cred: SyncCredential | null,
			deviceId: string,
		): Promise<CachedAccount | null> {
			if (!cred) {
				await write(null);
				return null;
			}
			try {
				const me = await deps.getMe(cred);
				let aliases = me.aliases;
				if (me.user.id !== deviceId && !aliases.includes(deviceId)) {
					aliases = await deps
						.addAliases(cred, [deviceId])
						// Older server without alias support: keep the local alias only.
						.catch(() => aliases);
				}
				const next: CachedAccount = {
					baseUrl: cred.baseUrl,
					user: { id: me.user.id, displayName: me.user.displayName },
					aliases,
				};
				await write(next);
				return next;
			} catch {
				return this.account();
			}
		},
	};
}

export type AccountIdentity = ReturnType<typeof createAccountIdentity>;
