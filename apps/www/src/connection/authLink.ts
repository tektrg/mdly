/**
 * Emailed links land on the SPA as `/?login=<token>` (magic link) or
 * `/?invite=<token>` (workspace invite). The SPA — not a GET handler on the
 * Worker — redeems them with a POST, so mail scanners that prefetch links
 * can't burn the single-use token.
 */
export type AuthLink = {
	kind: "login" | "invite";
	token: string;
	/** `&app=mobile`: requested from mdly Mobile — hand off, don't redeem here. */
	app?: "mobile";
};

/** The phone app's deep link for a token (custom scheme registered by apps/mobile). */
export function mobileAppLink(link: AuthLink): string {
	return `mdly://auth?${link.kind}=${link.token}`;
}

const TOKEN = /^[0-9a-f]{16,128}$/;

export function parseAuthLink(search: string): AuthLink | null {
	const params = new URLSearchParams(search);
	for (const kind of ["invite", "login"] as const) {
		const token = params.get(kind);
		if (token === null) continue;
		if (!TOKEN.test(token)) return null;
		return params.get("app") === "mobile"
			? { kind, token, app: "mobile" }
			: { kind, token };
	}
	return null;
}

/**
 * One redemption per token per page load (single-flight): React StrictMode
 * and re-renders mount the effect twice, and a second POST would find the
 * token already used and show a false "link expired" error.
 */
const inFlight = new Map<string, Promise<unknown>>();

export function redeemOnce<T>(
	token: string,
	redeem: () => Promise<T>,
): Promise<T> {
	const existing = inFlight.get(token);
	if (existing) return existing as Promise<T>;
	const promise = redeem();
	inFlight.set(token, promise);
	return promise;
}
