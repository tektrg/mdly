/**
 * "Who am I" for comments, shared by desktop and mobile. Pure.
 *
 * Signed in to sync, a person writes comments as their account id (the same
 * id on every device). Signed out, the Mac falls back to its per-computer id.
 * Comments written before sign-in carry that per-computer id, so the account
 * keeps a list of known device ids (`aliases`, stored on the sync server and
 * cached on each device) and those count as "mine" too.
 */

import type { CommentAuthor } from "@mdly/doc-comments";

/** The viewer: their author identity plus any older ids that are also them. */
export type Me = CommentAuthor & { aliases?: readonly string[] };

export interface AccountUser {
	id: string;
	displayName: string;
}

/** The author stamped on new comments: the account when signed in, else this device. */
export function commentAuthorFor(
	account: AccountUser | null,
	deviceId: string,
	deviceLabel: string,
): CommentAuthor {
	if (account?.id)
		return { kind: "human", id: account.id, label: account.displayName };
	return { kind: "human", id: deviceId, label: deviceLabel };
}

/** True when `author` is the viewer: same id, or one of the viewer's device aliases (humans only). */
export function isMe(
	author: CommentAuthor | null | undefined,
	me: Me | null,
): boolean {
	if (!author || !me || !author.id || author.kind !== me.kind) return false;
	if (author.id === me.id) return true;
	return me.kind === "human" && (me.aliases?.includes(author.id) ?? false);
}
