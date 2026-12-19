import { listWorkspaces } from "@mdly/cloudflare-client";
import { agoLabel } from "@mdly/team-view";
import { router, Stack } from "expo-router";
import { ChevronRight, LogOut } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { useSession } from "../lib/appState";
import {
	listCachedWorkspaces,
	replaceWorkspaces,
	type WorkspaceRow,
} from "../lib/cache";
import { describe } from "../lib/errors";
import { authOf } from "../lib/session";
import { Empty, Screen, useTextStyles } from "../ui/components";
import { Text } from "../ui/Text";
import { useTheme } from "../ui/theme";

/** Workspaces the signed-in person belongs to: cache first, then the server's list. */
export default function Workspaces() {
	const { session, signOut } = useSession();
	const theme = useTheme();
	const t = useTextStyles();
	const [rows, setRows] = useState<WorkspaceRow[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [refreshing, setRefreshing] = useState(false);

	const load = useCallback(async () => {
		if (!session) return;
		setRows(await listCachedWorkspaces());
		setRefreshing(true);
		try {
			const list = await listWorkspaces({
				baseUrl: session.baseUrl,
				auth: authOf(session),
			});
			await replaceWorkspaces(list);
			setRows(await listCachedWorkspaces());
			setError(null);
		} catch (e) {
			setError(describe(e));
		} finally {
			setRefreshing(false);
		}
	}, [session]);

	useEffect(() => {
		void load();
	}, [load]);

	useEffect(() => {
		if (session === null) router.replace("/sign-in");
	}, [session]);

	return (
		<Screen>
			<Stack.Screen
				options={{
					headerRight: () => (
						<Pressable
							accessibilityLabel="Sign out"
							hitSlop={12}
							onPress={() => void signOut()}
						>
							<LogOut size={20} color={theme.color.textMuted} />
						</Pressable>
					),
				}}
			/>
			{error ? (
				<Text style={{ color: theme.color.warn, padding: theme.space["4"] }}>
					{error}
				</Text>
			) : null}
			<FlatList
				data={rows ?? []}
				keyExtractor={(w) => w.id}
				refreshControl={
					<RefreshControl refreshing={refreshing} onRefresh={load} />
				}
				ListEmptyComponent={
					<Empty
						busy={rows === null || refreshing}
						text={
							rows === null
								? ""
								: "No workspaces yet. Ask the owner to invite you."
						}
					/>
				}
				ItemSeparatorComponent={() => (
					<View
						style={{ height: 1, backgroundColor: theme.color.borderSubtle }}
					/>
				)}
				renderItem={({ item }) => (
					<Pressable
						onPress={() =>
							router.push({ pathname: "/w/[ws]", params: { ws: item.id } })
						}
						style={({ pressed }) => ({
							flexDirection: "row",
							alignItems: "center",
							padding: theme.space["4"],
							backgroundColor: pressed
								? theme.color.sunken
								: theme.color.raised,
						})}
					>
						<View style={{ flex: 1, gap: theme.space["1"] }}>
							<Text style={t.title}>{item.name}</Text>
							<Text style={t.meta}>
								{item.lastSyncedAt
									? `Saved on this phone, synced ${agoLabel(Date.now() - item.lastSyncedAt)}`
									: "Not downloaded yet"}
							</Text>
						</View>
						<ChevronRight size={18} color={theme.color.textFaint} />
					</Pressable>
				)}
			/>
			{session ? (
				<Text style={[t.meta, { padding: theme.space["4"] }]}>
					Signed in as {session.user.email ?? session.user.displayName}
				</Text>
			) : null}
		</Screen>
	);
}
