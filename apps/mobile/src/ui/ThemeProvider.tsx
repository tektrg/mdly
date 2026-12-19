import { useEffect, useMemo, useState } from "react";
import { useWorkspaceSync } from "../lib/appState";
import { docBody, themeTextSync } from "../lib/cache";
import { THEME_PATH } from "../lib/workspaceSync";
import { facesToLoad } from "../model/fonts";
import { themeOverrideFrom } from "../model/workspaceTheme";
import { ensureFaces } from "./fontAssets";
import { ThemeOverrideContext } from "./theme";

/**
 * Applies the open workspace's Mac theme (synced `.hubble/theme.json`) to
 * everything below it. The first render reads the cached file synchronously
 * so there is no default-colour flash; later changes arrive through the
 * sync's data version. A deleted file (row gone) returns the phone to the
 * defaults; a row whose body is still being fetched keeps what is showing.
 */
export function WorkspaceThemeProvider({
	ws,
	children,
}: {
	ws: string;
	children: React.ReactNode;
}) {
	const { dataVersion } = useWorkspaceSync(ws);
	const [text, setText] = useState<string | null>(() => themeTextSync(ws));
	// biome-ignore lint/correctness/useExhaustiveDependencies: dataVersion is the "cache changed" signal; re-read on it
	useEffect(() => {
		let live = true;
		void docBody(ws, THEME_PATH).then((row) => {
			if (!live) return;
			if (!row) setText(null);
			else if (row.content !== null) setText(row.content);
		});
		return () => {
			live = false;
		};
	}, [ws, dataVersion]);
	const override = useMemo(() => themeOverrideFrom(text), [text]);
	useEffect(() => {
		if (override) ensureFaces(facesToLoad(override.fonts));
	}, [override]);
	return (
		<ThemeOverrideContext.Provider value={override}>
			{children}
		</ThemeOverrideContext.Provider>
	);
}
