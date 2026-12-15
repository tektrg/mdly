/** Replies shown in a collapsed thread card: the latest ones. */
export const COLLAPSED_REPLY_COUNT = 2;

/** Collapsed threads show only the latest replies; the rest sit behind a "Show N earlier replies" row. */
export function visibleReplies<T>(
	replies: readonly T[],
	expanded: boolean,
	keep = COLLAPSED_REPLY_COUNT,
): { hiddenCount: number; shown: T[] } {
	if (expanded || replies.length <= keep) {
		return { hiddenCount: 0, shown: [...replies] };
	}
	return {
		hiddenCount: replies.length - keep,
		shown: replies.slice(replies.length - keep),
	};
}
