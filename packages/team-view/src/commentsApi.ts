/**
 * The comment-store and history pieces mdly Mobile needs, re-exported so the
 * app depends on @mdly/team-view alone (one shared package, one version).
 */
export type {
	AnyCommentEvent,
	CommentThread,
	TextAnchor,
} from "@mdly/doc-comments";
export { listThreads, slotCommentLogPath } from "@mdly/doc-comments";
export { historyRootFor, resolvePathIndex } from "@mdly/doc-history";
