import { store } from "@simplestack/store";

/**
 * Non-persisted UI flag controlling the raw Markdown `ExternalChangeReviewDialog`.
 * Opened from `SuggestionReviewBar`'s "Raw diff" button, or as a fallback when
 * an external change has no inline-renderable body diffs (e.g. frontmatter only).
 */
export const externalChangeRawDialogOpenStore = store(false);

export interface ExternalInlineReviewRequest {
	seq: number;
	path: string;
	previousContent: string;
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
		path,
		previousContent,
	});
}
