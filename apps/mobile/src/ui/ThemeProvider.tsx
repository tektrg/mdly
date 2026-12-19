import { useEffect, useMemo, useState } from "react";
import { useSession, useWorkspaceSync } from "../lib/appState";
import { docBody, themeTextSync } from "../lib/cache";
import { THEME_PATH } from "../lib/workspaceSync";
import { facesToLoad } from "../model/fonts";
import { personalOverrideFrom } from "../model/personalFonts";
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
	const { session, refreshFonts } = useSession();
	const personal = session?.fonts ?? null;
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
	// The sync version moving is a good moment to look for a new personal font (throttled).
	// biome-ignore lint/correctness/useExhaustiveDependencies: dataVersion is the trigger
	useEffect(() => {
		refreshFonts();
	}, [dataVersion, refreshFonts]);
	const override = useMemo(
		() => themeOverrideFrom(text, personal),
		[text, personal],
	);
	useEffect(() => {
		if (override) ensureFaces(facesToLoad(override.fonts));
	}, [override]);
	return (
		<ThemeOverrideContext.Provider value={override}>
			{children}
		</ThemeOverrideContext.Provider>
	);
}

/**
 * The person's own font choices for screens outside a workspace (workspace
 * list, sign-in). Inside a workspace, WorkspaceThemeProvider takes over and
 * lays the same choices over the workspace theme.
 */
export function PersonalFontsProvider({
	children,
}: {
	children: React.ReactNode;
}) {
	const { session } = useSession();
	const personal = session?.fonts ?? null;
	const override = useMemo(() => personalOverrideFrom(personal), [personal]);
	useEffect(() => {
		if (override) ensureFaces(facesToLoad(override.fonts));
	}, [override]);
	return (
		<ThemeOverrideContext.Provider value={override}>
			{children}
		</ThemeOverrideContext.Provider>
	);
}
