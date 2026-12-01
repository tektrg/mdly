import { store } from "@simplestack/store";

/**
 * Non-persisted UI flag controlling the raw Markdown `ExternalChangeReviewDialog`.
 * Opened as a fallback when an external change has no inline-renderable body diffs (e.g. frontmatter only).
 */
export const externalChangeRawDialogOpenStore = store(false);

export type ExternalInlineReviewRequest =
	| { seq: number; kind: "open"; path: string; previousContent: string }
	| { seq: number; kind: "close"; path: string };

/**
 * Path whose inline external-change review (diff highlights + review bar) is
 * currently showing, or null. Owned by `DocumentViewer`; read by the toolbar
 * chip so one control both opens and closes the review.
 */
export const externalInlineReviewActivePathStore = store<string | null>(null);

/** Chip click: close the review if it's showing for this path, else open it. */
export function externalReviewChipAction(
	activePath: string | null,
	currentPath: string,
): "open" | "close" {
	return activePath === currentPath ? "close" : "open";
}

/**
 * Request payload emitted when the user clicks "Review external change" in the
 * toolbar (covers both live `viewerStore.externalChange` and 24h history-backed
 * `recentExternalRev`). `DocumentViewer` reacts by activating inline WYSIWYG
 * diff review and scrolling straight to the first change.
 */
export const externalChangeInlineRequestStore =
	store<ExternalInlineReviewRequest | null>(null);

let inlineRequestSeq = 0;

export function requestExternalInlineReview(
	path: string,
	previousContent: string,
) {
	externalChangeInlineRequestStore.set({
		seq: ++inlineRequestSeq,
		kind: "open",
		path,
		previousContent,
	});
}

/**
 * Hide the inline external review: drops the diff highlights only. The file
 * already holds the external edit on disk, so nothing is kept or undone, and
 * the toolbar chip can reopen the review.
 */
export function closeExternalInlineReview(path: string) {
	externalChangeInlineRequestStore.set({
		seq: ++inlineRequestSeq,
		kind: "close",
		path,
	});
}
