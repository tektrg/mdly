/**
 * The open workspace's field settings (`.hubble/schema.json`, see
 * `fieldSettings.ts`). Read on workspace open/switch, window focus, and when
 * an agent changed the workspace's views; until a read lands (and outside the
 * desktop app) the built-in defaults apply.
 */
import { store } from "@simplestack/store";
import { workspacePathStore } from "../../store/state";
import {
	DEFAULT_FIELD_SETTINGS,
	type FieldSettings,
	parseFieldSettings,
} from "./fieldSettings";

type State = {
	scope: string | null;
	text: string | null;
	settings: FieldSettings;
};

export const fieldSettingsStore = store<State>({
	scope: null,
	text: null,
	settings: DEFAULT_FIELD_SETTINGS,
});

export async function refreshFieldSettings(
	workspacePath: string | null,
): Promise<void> {
	const read =
		typeof window !== "undefined"
			? window.desktopApi?.readFieldSettings
			: undefined;
	if (!workspacePath || !read) {
		fieldSettingsStore.set({
			scope: workspacePath,
			text: null,
			settings: DEFAULT_FIELD_SETTINGS,
		});
		return;
	}
	let text: string | null;
	try {
		text = await read(workspacePath);
	} catch {
		text = null;
	}
	if ((workspacePathStore.get() ?? null) !== workspacePath) return;
	const current = fieldSettingsStore.get();
	// Unchanged file: keep the identity so memoized fields don't rebuild.
	if (current.scope === workspacePath && current.text === text) return;
	fieldSettingsStore.set({
		scope: workspacePath,
		text,
		settings: parseFieldSettings(text),
	});
}

if (typeof window !== "undefined" && window.desktopApi?.readFieldSettings) {
	const refreshCurrent = () =>
		void refreshFieldSettings(workspacePathStore.get() ?? null);
	refreshCurrent();
	workspacePathStore.subscribe(refreshCurrent);
	if (typeof window.desktopApi.onWindowFocus === "function") {
		window.desktopApi.onWindowFocus(refreshCurrent);
	}
	window.desktopApi.onWorkspaceViewsChanged?.(refreshCurrent);
}
