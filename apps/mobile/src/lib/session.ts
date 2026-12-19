import type { CloudflareAuth } from "@mdly/cloudflare-client";
import type { PersonalFonts } from "@mdly/workspace-theme";
import * as SecureStore from "expo-secure-store";

/**
 * The signed-in identity: server + per-person device token. Lives ONLY in
 * the iOS Keychain (expo-secure-store), never in SQLite or AsyncStorage.
 */
export type Session = {
	baseUrl: string;
	token: string;
	user: {
		id: string;
		email: string | null;
		displayName: string;
		/** The account's device aliases (cached from /api/me; absent in older sessions). */
		aliases?: string[];
	};
	/**
	 * The person's own Mac font choices (never the workspace theme's), cached
	 * from /api/me/settings. Part of the session so a sign-out or account
	 * switch drops them with it.
	 */
	fonts?: PersonalFonts;
};

export const DEFAULT_SERVER = "https://garden.theindie.app";

const SESSION_KEY = "mdly.session";
const PENDING_SERVER_KEY = "mdly.pendingServer";

export async function loadSession(): Promise<Session | null> {
	try {
		const raw = await SecureStore.getItemAsync(SESSION_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Session;
		return typeof parsed?.token === "string" &&
			typeof parsed.baseUrl === "string"
			? parsed
			: null;
	} catch {
		return null;
	}
}

export async function saveSession(session: Session): Promise<void> {
	await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session), {
		keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
	});
}

export async function clearSession(): Promise<void> {
	await SecureStore.deleteItemAsync(SESSION_KEY);
}

/** The server a pending magic link belongs to (the link itself carries only the token). */
export async function savePendingServer(baseUrl: string): Promise<void> {
	await SecureStore.setItemAsync(PENDING_SERVER_KEY, baseUrl);
}

export async function loadPendingServer(): Promise<string> {
	return (await SecureStore.getItemAsync(PENDING_SERVER_KEY)) ?? DEFAULT_SERVER;
}

export function authOf(session: Session): CloudflareAuth {
	return { kind: "bearer", token: session.token };
}
