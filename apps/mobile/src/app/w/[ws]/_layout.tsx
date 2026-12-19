import { Stack, useLocalSearchParams } from "expo-router";
import { useContext } from "react";
import { resolveFont } from "../../../model/fonts";
import { useLoadedFaces } from "../../../ui/fontAssets";
import { WorkspaceThemeProvider } from "../../../ui/ThemeProvider";
import { ThemeOverrideContext, useTheme } from "../../../ui/theme";

function WorkspaceStack() {
	const theme = useTheme();
	const loaded = useLoadedFaces();
	const themed = useContext(ThemeOverrideContext) !== null;
	// No workspace theme: the stack looks exactly as it did before themes existed.
	if (!themed) return <Stack screenOptions={{ headerShown: true }} />;
	const heading = resolveFont(theme.fonts, "heading", 600, loaded);
	return (
		<Stack
			screenOptions={{
				headerShown: true,
				headerStyle: { backgroundColor: theme.color.raised },
				headerTintColor: theme.color.text,
				headerShadowVisible: false,
				headerTitleStyle: {
					fontFamily: heading.fontFamily,
					// Bundled heading faces carry their own weight.
					fontWeight: heading.fontWeight as "600" | undefined,
				},
				contentStyle: { backgroundColor: theme.color.canvas },
			}}
		/>
	);
}

export default function WorkspaceLayout() {
	const { ws } = useLocalSearchParams<{ ws: string }>();
	return (
		<WorkspaceThemeProvider ws={ws}>
			<WorkspaceStack />
		</WorkspaceThemeProvider>
	);
}
