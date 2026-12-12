import { stepTarget } from "../documentTable/viewReorderDrag";
import { loadPath } from "../store/actions";
import { closeDocumentToTable } from "../store/closeDocument";
import { viewerStore } from "../store/state";
import { dropMounted } from "./mountedDocs";
import { activeTab, newTabId, type TabAction } from "./tabModel";
import {
	dispatchTab,
	receiveTabs,
	type TabsPayload,
	tabsEnabled,
	tabsStore,
} from "./tabStore";

/**
 * The tab gestures, glued to the one document viewer: a tab switch is
 * `loadPath(tab.path)`; closing the last tab returns to the list.
 */

function documentShowing(): boolean {
	return viewerStore.get().requestedPath !== null;
}

/** Shows the current tab's note (or the list when no tab is left). */
function showCurrentTab() {
	const tab = activeTab(tabsStore.get());
	if (tab) void loadPath(tab.path, { fromTab: true });
	else if (documentShowing()) void closeDocumentToTable();
}

/** Switch-type actions show the new current tab. */
function switchTo(action: TabAction) {
	const before = tabsStore.get().activeId;
	const after = dispatchTab(action).activeId;
	if (after !== before || !documentShowing()) showCurrentTab();
}

export function activateTab(id: string) {
	switchTo({ type: "activate", id });
}

export function activateTabIndex(index: number) {
	switchTo({ type: "activateIndex", index });
}

export function cycleTab(delta: 1 | -1) {
	if (tabsStore.get().tabs.length < 2) return;
	switchTo({ type: "cycle", delta });
}

export function reopenClosedTab() {
	if (tabsStore.get().closed.length === 0) return;
	switchTo({ type: "restoreClosed" });
}

export function closeTab(id: string) {
	const state = tabsStore.get();
	const wasCurrent = state.activeId === id;
	const closing = state.tabs.find((t) => t.id === id);
	dispatchTab({ type: "close", id });
	// A closed background tab's warm editor goes too (unless another tab or
	// the screen still shows that note).
	const path = closing?.path;
	if (
		path &&
		path !== viewerStore.get().currentPath &&
		!tabsStore.get().tabs.some((t) => t.path === path)
	) {
		dropMounted(path);
	}
	// Closing a background tab, or the current one while the list is showing,
	// leaves the screen alone.
	if (wasCurrent && documentShowing()) showCurrentTab();
}

export function closeOtherTabs(id: string) {
	switchTo({ type: "closeOthers", id });
}

/** ⌘W: closes the current tab when a note is showing. False = nothing to close (caller closes the window). */
export function closeCurrentTab(): boolean {
	const tab = activeTab(tabsStore.get());
	if (!tabsEnabled() || !tab || !documentShowing()) return false;
	closeTab(tab.id);
	return true;
}

export function moveTab(id: string, beforeId: string | null) {
	dispatchTab({ type: "reorder", id, beforeId });
}

/** Keyboard/menu twin of the strip's drag: ⌃⇧←/→ and "Move Tab Left/Right". */
export function moveTabStep(id: string, direction: -1 | 1) {
	const order = tabsStore.get().tabs.map((t) => t.id);
	const beforeId = stepTarget(order, id, direction);
	if (beforeId === undefined) return;
	moveTab(id, beforeId);
}

export function moveCurrentTabStep(direction: -1 | 1): boolean {
	const id = tabsStore.get().activeId;
	if (!tabsEnabled() || !id || !documentShowing()) return false;
	moveTabStep(id, direction);
	return true;
}

/** "Open in New Tab" from a menu: background, the screen stays as it is. */
export function openInNewTab(path: string, focus = false) {
	if (!tabsEnabled()) {
		void loadPath(path);
		return;
	}
	dispatchTab({ type: "open", path, id: newTabId(), focus });
	if (focus) void loadPath(path, { fromTab: true });
}

/** Main's echo; an agent/AppleScript switch shows the newly current note. */
export function handleTabsPayload(payload: TabsPayload) {
	receiveTabs(payload);
	if (!payload.reveal) return;
	const tab = activeTab(tabsStore.get());
	if (tab) void loadPath(tab.path, { fromTab: true });
	// An agent/script closed the last tab: back to the list.
	else if (documentShowing()) void closeDocumentToTable();
}
