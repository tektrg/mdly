import { store } from "@simplestack/store";

/**
 * "Open this note at this comment thread": set by the Inbox, read by
 * `DocumentViewer`, which hands it to the editor's comment options so the
 * Comments panel selects the thread and the document scrolls to its quote.
 * A fresh `nonce` per request lets the same thread be focused twice.
 */
export interface CommentFocusRequest {
	path: string;
	threadId: string;
	nonce: number;
}

export const commentFocusRequestStore = store<CommentFocusRequest | null>(null);

let nonce = 0;

export function requestCommentFocus(path: string, threadId: string): void {
	nonce += 1;
	commentFocusRequestStore.set({ path, threadId, nonce });
}
