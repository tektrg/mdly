import MingcuteFolderLine from "~icons/mingcute/folder-line";
import MingcuteInboxLine from "~icons/mingcute/inbox-line";
import MingcuteTagLine from "~icons/mingcute/tag-line";
import MingcuteTimeLine from "~icons/mingcute/time-line";
import { InboxBadge } from "../inbox/InboxBadge";
import type { NavEntryId } from "./navHiddenViews";
import type { NavSwitcherEntry } from "./navSwitcherEntries";
import { SavedViewIconGlyph } from "./SavedViewIconGlyph";

export const NAV_VIEW_LABEL: Record<NavEntryId, string> = {
	recent: "Recent",
	folder: "Folder",
	tag: "Tag",
	inbox: "Inbox",
};

export function NavViewIcon({ view }: { view: NavEntryId }) {
	const Icon =
		view === "recent"
			? MingcuteTimeLine
			: view === "folder"
				? MingcuteFolderLine
				: view === "inbox"
					? MingcuteInboxLine
					: MingcuteTagLine;
	return <Icon aria-hidden="true" className="size-3.5 shrink-0" />;
}

/** A switcher entry's icon: the built-in's own, or the saved view's chosen icon. */
export function NavEntryIcon({ entry }: { entry: NavSwitcherEntry }) {
	if (entry.kind === "builtin" && entry.view === "inbox") {
		// The badge sits on the entry's button, which is `relative` everywhere.
		return (
			<>
				<NavViewIcon view="inbox" />
				<InboxBadge />
			</>
		);
	}
	return entry.kind === "builtin" ? (
		<NavViewIcon view={entry.view} />
	) : (
		<SavedViewIconGlyph icon={entry.icon} />
	);
}

export function navEntryLabel(entry: NavSwitcherEntry): string {
	return entry.kind === "builtin" ? NAV_VIEW_LABEL[entry.view] : entry.name;
}
