import { useEffect, useState } from "react";
import { desktopApi } from "../desktopApi";
import type { PluginScreenEntry } from "../desktopApi/types";

/**
 * The sidebar screens of every ENABLED plugin. The main process re-reads
 * consent and manifests from disk (File Views shares that file), so this
 * refreshes on a change notice, when the window regains focus, and on mount.
 */
export function usePluginScreens(): PluginScreenEntry[] {
	return usePluginScreensState().screens;
}

/** Same, plus `loaded`: false until the first list arrives (no baseline before it). */
export function usePluginScreensState(): {
	screens: PluginScreenEntry[];
	loaded: boolean;
} {
	const [state, setState] = useState<{
		screens: PluginScreenEntry[];
		loaded: boolean;
	}>({ screens: [], loaded: false });
	useEffect(() => {
		let cancelled = false;
		const load = () => {
			if (typeof desktopApi?.listPluginScreens !== "function") return;
			void desktopApi
				.listPluginScreens()
				.then((next) => {
					if (!cancelled) setState({ screens: next, loaded: true });
				})
				.catch(() => {
					// A plugin problem must never break the sidebar; keep what we have.
				});
		};
		load();
		window.addEventListener("focus", load);
		const off = desktopApi?.onPluginsChanged?.(load);
		return () => {
			cancelled = true;
			window.removeEventListener("focus", load);
			off?.();
		};
	}, []);
	return state;
}
