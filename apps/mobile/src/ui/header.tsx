import {
	DarkTheme,
	DefaultTheme,
	ThemeProvider as NavThemeProvider,
} from "expo-router";
import { useMemo } from "react";
import { resolveFont } from "../model/fonts";
import { useLoadedFaces } from "./fontAssets";
import { useTheme } from "./theme";

/**
 * The ONE header treatment for every screen, themed or not: the page colour
 * (no separate bar tone), no shadow or hairline, the theme's heading font,
 * the text colour for back/actions. Same options in the root and workspace stacks.
 */
export function useStackOptions() {
	const theme = useTheme();
	const loaded = useLoadedFaces();
	return useMemo(() => {
		const heading = resolveFont(theme.fonts, "heading", 600, loaded);
		return {
			headerShown: true,
			headerStyle: { backgroundColor: theme.color.canvas },
			headerTintColor: theme.color.text,
			headerShadowVisible: false,
			headerTitleStyle: {
				fontFamily: heading.fontFamily,
				// Bundled heading faces carry their own weight.
				fontWeight: heading.fontWeight as "600" | undefined,
			},
			contentStyle: { backgroundColor: theme.color.canvas },
		};
	}, [theme, loaded]);
}

/** React Navigation's own colours from the tokens, so back-swipes and transitions never flash a light page in dark mode. */
export function NavigationTheme({ children }: { children: React.ReactNode }) {
	const theme = useTheme();
	const value = useMemo(() => {
		const base = theme.scheme === "dark" ? DarkTheme : DefaultTheme;
		return {
			...base,
			dark: theme.scheme === "dark",
			colors: {
				...base.colors,
				primary: theme.color.accentText,
				background: theme.color.canvas,
				card: theme.color.canvas,
				text: theme.color.text,
				border: theme.color.canvas,
				notification: theme.color.accent,
			},
		};
	}, [theme]);
	return <NavThemeProvider value={value}>{children}</NavThemeProvider>;
}
