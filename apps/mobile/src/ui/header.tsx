import {
	DarkTheme,
	DefaultTheme,
	ThemeProvider as NavThemeProvider,
	router,
} from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { useMemo } from "react";
import { Pressable } from "react-native";
import { resolveFont } from "../model/fonts";
import { hitSlopFor, MIN_TARGET } from "../model/touch";
import { useLoadedFaces } from "./fontAssets";
import { Text } from "./Text";
import { useTheme } from "./theme";

/**
 * The ONE header treatment for every screen, themed or not: transparent (no
 * bar colour, shadow or hairline; the native iOS 26 buttons keep their own
 * glass), the title lives in the list as a large title so the bar holds only
 * back + actions, the theme's heading font for a screen that does show one.
 * The edge fade under it is `ui/EdgeFade.tsx`, drawn by `Screen`.
 * Same options in the root and workspace stacks.
 */
export function useStackOptions() {
	const theme = useTheme();
	const loaded = useLoadedFaces();
	return useMemo(() => {
		const heading = resolveFont(theme.fonts, "heading", 600, loaded);
		return {
			headerShown: true,
			headerTransparent: true,
			headerTitle: "",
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

/**
 * The back chip for the first screen of the workspace stack: the stack has no
 * history of its own, so "back" leaves it for the Workspaces screen. The
 * native header wraps it like any bar item.
 */
export function BackToWorkspaces() {
	const theme = useTheme();
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel="Workspaces"
			hitSlop={hitSlopFor(MIN_TARGET, MIN_TARGET)}
			onPress={() =>
				router.canGoBack() ? router.back() : router.replace("/workspaces")
			}
			style={{ flexDirection: "row", alignItems: "center" }}
		>
			<ChevronLeft size={20} color={theme.color.text} />
			<Text type="label" style={{ color: theme.color.text }}>
				Workspaces
			</Text>
		</Pressable>
	);
}
