import { useStoreValue } from "@simplestack/store/react";
import { useMemo } from "react";
import { badgeLabel, buildInboxRows, countOpenThreads } from "./inboxModel";
import { inboxStore } from "./inboxStore";

/** Open-thread count on the Inbox nav entry: hidden at 0, capped at 99+. Sits in the entry's `relative` button. */
export function InboxBadge() {
	const byDocId = useStoreValue(inboxStore, (s) => s.byDocId);
	const label = useMemo(
		() =>
			badgeLabel(
				countOpenThreads(
					buildInboxRows(Object.values(byDocId).map((entry) => entry.document)),
				),
			),
		[byDocId],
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
