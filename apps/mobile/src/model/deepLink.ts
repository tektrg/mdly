/**
 * Sign-in deep links the app accepts: `mdly://auth?login=<hex>` (magic link
 * handed over by the web page) and `mdly://auth?invite=<hex>`. Same token
 * shape the web accepts; anything else is ignored, never redeemed.
 */
export type AppAuthLink = { kind: "login" | "invite"; token: string };

const TOKEN = /^[0-9a-f]{16,128}$/;

export function parseAuthParams(params: {
	login?: string | string[];
	invite?: string | string[];
}): AppAuthLink | null {
	for (const kind of ["invite", "login"] as const) {
		const raw = params[kind];
		const token = Array.isArray(raw) ? raw[0] : raw;
		if (token === undefined) continue;
		return TOKEN.test(token) ? { kind, token } : null;
	}
	return null;
}

/** A pasted device token (from the Mac/web Members screen). */
export function isDeviceToken(value: string): boolean {
	return /^mdly_dt_[A-Za-z0-9_-]{16,256}$/.test(value.trim());
}

/** Normalizes the server field: https only (http allowed for localhost dev), no trailing slash. */
export function normalizeServerUrl(input: string): string | null {
	const value = input.trim().replace(/\/+$/, "");
	try {
		const url = new URL(value);
		const local = /^(localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+)$/.test(
			url.hostname,
		);
		if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
			return null;
		if (url.pathname !== "/" && url.pathname !== "") return null;
		return url.origin;
	} catch {
		return null;
	}
}
