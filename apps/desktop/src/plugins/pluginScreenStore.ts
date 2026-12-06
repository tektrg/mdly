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

export function openPluginScreen(target: PluginScreenTarget) {
	activePluginScreenStore.set({
		drillRowId: null,
		selectRowId: null,
		...target,
	});
}

export function closePluginScreen() {
	if (activePluginScreenStore.get() !== null) activePluginScreenStore.set(null);
}
