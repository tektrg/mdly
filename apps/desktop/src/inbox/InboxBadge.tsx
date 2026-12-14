import { useStoreValue } from "@simplestack/store/react";
import { useMemo } from "react";
import { badgeLabel, buildInboxRows, countUnread } from "./inboxModel";
import { inboxStore, useInboxReadState } from "./inboxStore";

/** Unread-thread count on the Inbox nav entry: hidden at 0, capped at 99+. Sits in the entry's `relative` button. */
export function InboxBadge() {
	const byDocId = useStoreValue(inboxStore, (s) => s.byDocId);
	const me = useStoreValue(inboxStore, (s) => s.currentAuthor);
	const readState = useInboxReadState();
	const label = useMemo(
		() =>
			readState
				? badgeLabel(
						countUnread(
							buildInboxRows(
								Object.values(byDocId).map((entry) => entry.document),
							),
							readState,
							me,
						),
					)
				: null,
		[byDocId, readState, me],
	);
	if (!label) return null;
	return (
		<span
			data-inbox-badge
			aria-hidden="true"
			className="pointer-events-none absolute -end-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold leading-none tabular-nums text-primary-foreground"
		>
			{label}
		</span>
	);
}
