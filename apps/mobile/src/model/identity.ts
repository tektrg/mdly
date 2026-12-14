import type { CommentAuthor, Me } from "@mdly/team-view";

/**
 * The phone's comment identity. Writes use `phoneAuthor` (account id only);
 * the "is this mine" checks use `phoneMe`, which also carries the account's
 * device aliases (the Mac's per-computer ids from before sign-in), cached in
 * the session so they work offline. Pure; tests in test/identity.test.ts.
 */
export type SessionUser = {
	id: string;
	displayName: string;
	aliases?: string[];
};

export function phoneAuthor(user: SessionUser): CommentAuthor {
	return { kind: "human", id: user.id, label: user.displayName };
}

export function phoneMe(user: SessionUser): Me {
	return { ...phoneAuthor(user), aliases: user.aliases ?? [] };
}

/** The session with the server's latest alias list, or the same object when nothing changed. */
export function withAliases<S extends { user: SessionUser }>(
	session: S,
	aliases: readonly string[],
): S {
	const current = session.user.aliases ?? [];
	if (
		current.length === aliases.length &&
		current.every((a, i) => a === aliases[i])
	)
		return session;
	return { ...session, user: { ...session.user, aliases: [...aliases] } };
}
