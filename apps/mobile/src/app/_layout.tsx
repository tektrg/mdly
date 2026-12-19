import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SessionProvider } from "../lib/appState";
import { NavigationTheme, useStackOptions } from "../ui/header";
import { PersonalFontsProvider } from "../ui/ThemeProvider";
import { useTheme } from "../ui/theme";

function Navigator() {
	const theme = useTheme();
	const options = useStackOptions();
	return (
		<NavigationTheme>
			<StatusBar style={theme.scheme === "dark" ? "light" : "dark"} />
			<Stack screenOptions={options}>
				<Stack.Screen name="index" options={{ headerShown: false }} />
				<Stack.Screen name="sign-in" options={{ title: "Sign in" }} />
				<Stack.Screen name="auth" options={{ title: "Signing in" }} />
				<Stack.Screen name="workspaces" options={{ title: "Workspaces" }} />
				{/* The workspace stack draws its own header; a second one here showed the raw route name. */}
				<Stack.Screen name="w/[ws]" options={{ headerShown: false }} />
			</Stack>
		</NavigationTheme>
	);
}

export default function RootLayout() {
	return (
		<SafeAreaProvider>
			<SessionProvider>
				<PersonalFontsProvider>
					<Navigator />
				</PersonalFontsProvider>
			</SessionProvider>
		</SafeAreaProvider>
	);
}
