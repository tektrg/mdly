import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SessionProvider } from "../lib/appState";
import { useTheme } from "../ui/theme";

function Navigator() {
	const theme = useTheme();
	return (
		<>
			<StatusBar style={theme.scheme === "dark" ? "light" : "dark"} />
			<Stack
				screenOptions={{
					headerStyle: { backgroundColor: theme.color.raised },
					headerTintColor: theme.color.text,
					headerShadowVisible: false,
					contentStyle: { backgroundColor: theme.color.canvas },
				}}
			>
				<Stack.Screen name="index" options={{ headerShown: false }} />
				<Stack.Screen name="sign-in" options={{ title: "Sign in" }} />
				<Stack.Screen name="auth" options={{ title: "Signing in" }} />
				<Stack.Screen name="workspaces" options={{ title: "Workspaces" }} />
			</Stack>
		</>
	);
}

export default function RootLayout() {
	return (
		<SafeAreaProvider>
			<SessionProvider>
				<Navigator />
			</SessionProvider>
		</SafeAreaProvider>
	);
}
