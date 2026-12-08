import { store } from "@simplestack/store";

/**
 * Which plugin screen the main area shows (null = the normal document area).
 * Ephemeral navigation state, never persisted (same stance as ADR-0008 for
 * the sidebar index).
 */
export type PluginScreenTarget = {
	pluginId: string;
	screenId: string;
	/** Set = the screen's drill-down (`open`) for this row id is showing. */
	drillRowId?: string | null;
	/** Row to select and scroll to when the list loads (back from a drill-down, row links). */
	selectRowId?: string | null;
};

export const activePluginScreenStore = store<PluginScreenTarget | null>(null);

/**
 * The built-in Inbox screen (all comment threads) covers the same main area a
 * plugin screen does, so it shares this module's rule: at most one covering
 * screen, and every "leave the screen" path (`closePluginScreen`, called by
 * `loadPath` and by picking any view) leaves the Inbox too.
 */
export const inboxScreenOpenStore = store(false);

export function openInboxScreen() {
	if (activePluginScreenStore.get() !== null) activePluginScreenStore.set(null);
	inboxScreenOpenStore.set(true);
}

export function openPluginScreen(target: PluginScreenTarget) {
	if (inboxScreenOpenStore.get()) inboxScreenOpenStore.set(false);
	activePluginScreenStore.set({
		drillRowId: null,
		selectRowId: null,
		...target,
	});
}

export function closePluginScreen() {
	if (activePluginScreenStore.get() !== null) activePluginScreenStore.set(null);
	if (inboxScreenOpenStore.get()) inboxScreenOpenStore.set(false);
}
