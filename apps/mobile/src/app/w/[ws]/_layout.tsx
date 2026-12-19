import { Stack, useLocalSearchParams } from "expo-router";
import { NavigationTheme, useStackOptions } from "../../../ui/header";
import { WorkspaceThemeProvider } from "../../../ui/ThemeProvider";

function WorkspaceStack() {
	const options = useStackOptions();
	return (
		<NavigationTheme>
			<Stack screenOptions={options} />
		</NavigationTheme>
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
