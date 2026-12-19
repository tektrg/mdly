import { getMe, requestEmailSignInLink } from "@mdly/cloudflare-client";
import { router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, View } from "react-native";
import { useSession } from "../lib/appState";
import { describe } from "../lib/errors";
import { DEFAULT_SERVER, savePendingServer } from "../lib/session";
import { isDeviceToken, normalizeServerUrl } from "../model/deepLink";
import { Button, useTextStyles } from "../ui/components";
import { Text, TextInput } from "../ui/Text";
import { useTheme } from "../ui/theme";

type Phase =
	| { kind: "idle" }
	| { kind: "sending" }
	| { kind: "sent"; email: string }
	| { kind: "error"; message: string };

/**
 * Email magic link (the link opens the web page, which hands the token to
 * this app via mdly://auth), or paste a device token minted on the Mac/web
 * Members screen.
 */
export default function SignIn() {
	const theme = useTheme();
	const t = useTextStyles();
	const { signIn } = useSession();
	const [server, setServer] = useState(DEFAULT_SERVER);
	const [email, setEmail] = useState("");
	const [token, setToken] = useState("");
	const [phase, setPhase] = useState<Phase>({ kind: "idle" });

	const input = {
		borderWidth: 1,
		borderColor: theme.color.border,
		borderRadius: theme.radius.md,
		padding: theme.space["3"],
		color: theme.color.text,
		backgroundColor: theme.color.raised,
		fontSize: 16,
	};

	async function sendLink() {
		const baseUrl = normalizeServerUrl(server);
		if (!baseUrl)
			return setPhase({
				kind: "error",
				message: "Enter a valid https server address.",
			});
		if (!/^\S+@\S+\.\S+$/.test(email.trim()))
			return setPhase({
				kind: "error",
				message: "Enter a valid email address.",
			});
		setPhase({ kind: "sending" });
		try {
			await savePendingServer(baseUrl);
			await requestEmailSignInLink(baseUrl, email.trim(), "mobile");
			setPhase({ kind: "sent", email: email.trim() });
		} catch (error) {
			setPhase({ kind: "error", message: describe(error) });
		}
	}

	async function useToken() {
		const baseUrl = normalizeServerUrl(server);
		if (!baseUrl)
			return setPhase({
				kind: "error",
				message: "Enter a valid https server address.",
			});
		if (!isDeviceToken(token))
			return setPhase({
				kind: "error",
				message: "That doesn't look like a device token (mdly_dt_…).",
			});
		setPhase({ kind: "sending" });
		try {
			const me = await getMe({
				baseUrl,
				auth: { kind: "bearer", token: token.trim() },
			});
			await signIn({ baseUrl, token: token.trim(), user: me.user });
			router.replace("/workspaces");
		} catch (error) {
			setPhase({ kind: "error", message: describe(error) });
		}
	}

	return (
		<KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
			<ScrollView
				keyboardShouldPersistTaps="handled"
				contentContainerStyle={{
					padding: theme.space["5"],
					gap: theme.space["4"],
				}}
			>
				<Text style={t.title}>mdly Mobile</Text>
				<Text style={t.meta}>Read your team's workspaces, offline too.</Text>
				<View style={{ gap: theme.space["2"] }}>
					<Text style={t.meta}>Server</Text>
					<TextInput
						value={server}
						onChangeText={setServer}
						autoCapitalize="none"
						autoCorrect={false}
						keyboardType="url"
						style={input}
						accessibilityLabel="Server address"
					/>
				</View>
				<View style={{ gap: theme.space["2"] }}>
					<Text style={t.meta}>Email</Text>
					<TextInput
						value={email}
						onChangeText={setEmail}
						autoCapitalize="none"
						autoComplete="email"
						keyboardType="email-address"
						placeholder="you@example.com"
						placeholderTextColor={theme.color.textFaint}
						style={input}
						accessibilityLabel="Email"
					/>
					<Button
						label={
							phase.kind === "sending" ? "Sending…" : "Email me a sign-in link"
						}
						onPress={sendLink}
						disabled={phase.kind === "sending"}
					/>
				</View>
				{phase.kind === "sent" ? (
					<Text style={t.body}>
						Check {phase.email} on this iPhone and tap the link. It opens this
						app.
					</Text>
				) : null}
				{phase.kind === "error" ? (
					<Text style={{ color: theme.color.need }}>{phase.message}</Text>
				) : null}
				<View style={{ gap: theme.space["2"], marginTop: theme.space["6"] }}>
					<Text style={t.meta}>
						Or paste a device token (Members screen on Mac or web)
					</Text>
					<TextInput
						value={token}
						onChangeText={setToken}
						autoCapitalize="none"
						autoCorrect={false}
						secureTextEntry
						placeholder="mdly_dt_…"
						placeholderTextColor={theme.color.textFaint}
						style={input}
						accessibilityLabel="Device token"
					/>
					<Button
						label="Use token"
						kind="plain"
						onPress={useToken}
						disabled={phase.kind === "sending"}
					/>
				</View>
			</ScrollView>
		</KeyboardAvoidingView>
	);
}
