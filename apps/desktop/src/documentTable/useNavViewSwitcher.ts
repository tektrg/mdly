import { useSidebarSwipeNav } from "@mdly/workspace-kit";
import { useStoreValue } from "@simplestack/store/react";
import { type WheelEvent as ReactWheelEvent, useCallback, useRef } from "react";
import {
	activePluginScreenStore,
	closePluginScreen,
	inboxScreenOpenStore,
	openInboxScreen,
} from "../plugins/pluginScreenStore";
import { workspacePathStore, workspaceStore } from "../store/state";
import {
	documentTableViewStore,
	selectBuiltInView,
	selectSavedView,
} from "./documentTableStore";
import { savedViewsStore } from "./documentViewsFileStore";
import {
	groupByToViewId,
	NAV_ENTRY_IDS,
	type NavEntryId,
	type NavViewOption,
	setNavHiddenViewToggled,
} from "./navHiddenViews";
import {
	builtInEntries,
	type NavSwitcherEntry,
	type NavSwitcherKey,
	savedEntries,
	savedViewKey,
} from "./navSwitcherEntries";
import type { SavedDocumentView } from "./properties/documentViews";
import { useNavNewEntries } from "./useNavNewEntries";
import { viewPickAction } from "./viewPick";

/** Stable empty for the hidden-views selector (see below). */
const NO_HIDDEN_VIEWS: NavViewOption[] = [];
const NO_SAVED_VIEWS: SavedDocumentView[] = [];

/**
 * The one place that knows which nav views exist, which are visible, which is
 * active, and how to move between them — shared by the header's switcher (inline
 * buttons / Rail dots) and the swipe region over the list, so neither keeps its
 * own copy of that logic.
 */
export function useNavViewSwitcher() {
	// The built-in the list is grouped by (sort, hide fallback): a saved view
	// shows with no nav grouping, so it reads as "recent" here.
	const activeView = useStoreValue(documentTableViewStore, (view) =>
		groupByToViewId(view.groupBy),
	);
	const activeSavedId = useStoreValue(
		documentTableViewStore,
		(view) => view.activeSavedViewId,
	);
	const workspacePath = useStoreValue(workspacePathStore) ?? null;
	const savedViews = useStoreValue(savedViewsStore, (all) =>
		workspacePath
			? (all[workspacePath]?.views ?? NO_SAVED_VIEWS)
			: NO_SAVED_VIEWS,
	);
	// Baseline/prune only from a settled read: a corrupt or unreadable file
	// shows stale views, and loading shows none.
	const savedViewsSettled = useStoreValue(savedViewsStore, (all) => {
		const status = workspacePath ? all[workspacePath]?.status : undefined;
		return status === "ok" || status === "missing";
	});
	const newViews = useNavNewEntries(
		"views",
		savedViewsSettled ? savedViews.map((view) => view.id) : null,
		activeSavedId ?? null,
	);
	/** Saved views only; built-ins never get a "new" dot. */
	const isEntryNew = (entry: NavSwitcherEntry) =>
		entry.kind === "saved" && newViews.isNew(entry.id);
	// The fallback is a module constant, not a literal: the selector must
	// return a stable reference or the external-store snapshot never settles.
	const hidden = useStoreValue(workspaceStore, (workspace) =>
		workspacePath
			? (workspace.navHiddenViews[workspacePath] ?? NO_HIDDEN_VIEWS)
			: NO_HIDDEN_VIEWS,
	) as readonly NavViewOption[];
	const inboxOpen = useStoreValue(inboxScreenOpenStore);
	// `recent` is never in `hidden`, so it is always visible.
	const visible = NAV_ENTRY_IDS.filter(
		(view) => view === "recent" || !hidden.includes(view),
	);
	const saved = savedEntries(savedViews);
	/**
	 * Dots and swipe: visible list views, then saved views (R1). The Inbox is
	 * a screen, not a list view: like plugin screens it stays out of the swipe
	 * (swiping into it would replace the list being swiped, with no way back).
	 */
	const entries: NavSwitcherEntry[] = [
		...builtInEntries(visible.filter((view) => view !== "inbox")),
		...saved,
	];
	/** Inline buttons: every built-in (hidden ones dimmed), then saved views. */
	const inlineEntries: NavSwitcherEntry[] = [
		...builtInEntries(NAV_ENTRY_IDS),
		...saved,
	];
	// Only a loaded saved view counts as active; during the brief first paint
	// before the file is read, no icon is pressed (the selection is kept).
	const activeKey: NavSwitcherKey | null = inboxOpen
		? "inbox"
		: activeSavedId
			? savedViews.some((view) => view.id === activeSavedId)
				? savedViewKey(activeSavedId)
				: null
			: activeView;

	// A plugin screen covers the document area while the view underneath stays
	// "active": picking any view must leave the screen, even the active one.
	const pick = (key: string, apply: () => void) => {
		const action = viewPickAction(
			key,
			activeKey,
			activePluginScreenStore.get() !== null || inboxScreenOpenStore.get(),
		);
		if (action === "ignore") return;
		closePluginScreen();
		if (action === "select") apply();
	};

	const select = (view: NavEntryId) =>
		pick(view, () =>
			view === "inbox" ? openInboxScreen() : selectBuiltInView(view),
		);

	const selectEntry = (entry: NavSwitcherEntry) => {
		if (entry.kind === "builtin") select(entry.view);
		else {
			newViews.markSeen(entry.id);
			pick(entry.key, () => selectSavedView(entry.id));
		}
	};

	const toggleHidden = (view: NavViewOption) => {
		const next = setNavHiddenViewToggled(workspacePath, view);
		// Hiding the active view falls back to recent, so the list can never sit
		// on a hidden view. Anything else stays put.
		if (next?.includes(view) && (view === activeKey || view === activeView)) {
			select("recent");
		}
	};

	// A hidden view is restored by selecting it at a wider tier — the Rail
	// strip has no room for a restore target of its own.
	const selectInline = (view: NavEntryId) => {
		if (view !== "recent" && hidden.includes(view)) {
			setNavHiddenViewToggled(workspacePath, view);
		}
		select(view);
	};

	const { onWheel } = useSidebarSwipeNav({
		activePage: Math.max(
			0,
			entries.findIndex((entry) => entry.key === activeKey),
		),
		pageCount: entries.length,
		onPageChange: (page) => {
			// First paint (remembered saved view not loaded yet): paging from a
			// guessed page 0 would replace the remembered view (R3).
			if (activeKey === null) return;
			const entry = entries[page];
			if (entry !== undefined) selectEntry(entry);
		},
	});

	// React attaches `wheel` as a passive listener, so `preventDefault` in
	// `onWheel` is ignored. A scrollable list would then scroll sideways AND flip
	// the view; a native non-passive listener lets the swipe claim the gesture.
	// The handler is read through a ref so the listener is attached once per
	// element, not re-attached on every render.
	const onWheelRef = useRef(onWheel);
	onWheelRef.current = onWheel;
	const detachSwipeRef = useRef<(() => void) | null>(null);
	const swipeRef = useCallback((element: HTMLElement | null) => {
		detachSwipeRef.current?.();
		detachSwipeRef.current = null;
		if (!element) return;
		// The handler only reads deltaX/deltaY and calls preventDefault, which
		// native and React wheel events share.
		const handler = (event: WheelEvent) => {
			// A list widened past its container scrolls sideways with the same
			// gesture; the swipe only claims lists with nothing to scroll.
			if (element.scrollWidth > element.clientWidth) return;
			onWheelRef.current(event as unknown as ReactWheelEvent<HTMLElement>);
		};
		element.addEventListener("wheel", handler, { passive: false });
		detachSwipeRef.current = () =>
			element.removeEventListener("wheel", handler);
	}, []);

	return {
		activeView,
		activeKey,
		hidden,
		visible,
		entries,
		inlineEntries,
		isEntryNew,
		select,
		selectEntry,
		selectInline,
		toggleHidden,
		onWheel,
		swipeRef,
	};
}
