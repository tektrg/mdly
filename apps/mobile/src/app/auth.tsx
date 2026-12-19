import { acceptInvite, verifyEmailSignIn } from "@mdly/cloudflare-client";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSession } from "../lib/appState";
import { describe } from "../lib/errors";
import { loadPendingServer } from "../lib/session";
import { parseAuthParams } from "../model/deepLink";
import { Button, Empty, ErrorNote, Screen } from "../ui/components";
import { useScrollerInset } from "../ui/EdgeFade";
import { Text } from "../ui/Text";
import { useTheme } from "../ui/theme";

/**
 * `mdly://auth?login=<token>` / `?invite=<token>`: redeems the single-use
 * token for a per-person device token (stored in the Keychain). Redeemed
 * once per mount, even if the screen re-renders.
 */
export default function Auth() {
	const params = useLocalSearchParams<{ login?: string; invite?: string }>();
	const link = parseAuthParams(params);
	const { signIn } = useSession();
	const theme = useTheme();
	const inset = useScrollerInset();
	const [error, setError] = useState<string | null>(
		link ? null : "This sign-in link isn't valid.",
	);
	const started = useRef(false);

	useEffect(() => {
		if (!link || started.current) return;
		started.current = true;
		void (async () => {
			try {
				const baseUrl = await loadPendingServer();
				const redeem =
					link.kind === "invite" ? acceptInvite : verifyEmailSignIn;
				const result = await redeem(
					baseUrl,
					link.token,
					"device",
					"iPhone (mdly Mobile)",
				);
				if (!result.deviceToken)
					throw new Error("The server didn't return a device token.");
				await signIn({ baseUrl, token: result.deviceToken, user: result.user });
				router.replace(
					result.workspaceId
						? { pathname: "/w/[ws]", params: { ws: result.workspaceId } }
						: "/workspaces",
				);
			} catch (e) {
				setError(describe(e));
			}
		})();
	}, [link, signIn]);

	if (!error) return <Empty text="Signing in…" busy />;
	return (
		<Screen>
			<View
				style={{
					padding: theme.space["5"],
					paddingTop: inset.top + theme.space["5"],
					gap: theme.space["4"],
				}}
			>
				<ErrorNote message={error} />
				<Text type="meta">Links work once and expire. Request a new one.</Text>
				<Button
					label="Back to sign in"
					onPress={() => router.replace("/sign-in")}
				/>
			</View>
		</Screen>
	);
}
