import { listWorkspaces } from "@mdly/cloudflare-client";
import { agoLabel } from "@mdly/team-view";
import NetInfo from "@react-native-community/netinfo";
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
import type { EmptyView } from "../model/listState";
import { EmptyState, Screen } from "../ui/components";
import { IconButton } from "../ui/controls";
import { LargeTitle, useScrollerInset } from "../ui/EdgeFade";
import { Text } from "../ui/Text";
import { useTheme } from "../ui/theme";

/** Workspaces the signed-in person belongs to: cache first, then the server's list. */
export default function Workspaces() {
	const { session, signOut } = useSession();
	const theme = useTheme();
	const inset = useScrollerInset();
	const [rows, setRows] = useState<WorkspaceRow[] | null>(null);
	const [failure, setFailure] = useState<EmptyView | null>(null);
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
			setFailure(null);
		} catch (e) {
			// Offline is its own calm state; anything else is a real error.
			const net = await NetInfo.fetch().catch(() => null);
			setFailure(
				net?.isConnected === false
					? { kind: "offline" }
					: { kind: "error", message: describe(e) },
			);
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
						<IconButton
							icon={LogOut}
							label="Sign out"
							color={theme.color.textMuted}
							onPress={() => void signOut()}
						/>
					),
				}}
			/>
			<FlatList
				data={rows ?? []}
				keyExtractor={(w) => w.id}
				refreshControl={
					<RefreshControl refreshing={refreshing} onRefresh={load} />
				}
				ListEmptyComponent={
					<EmptyState
						view={
							failure ??
							(rows === null || refreshing
								? { kind: "loading", text: "" }
								: {
										kind: "empty",
										text: "No workspaces yet. Ask the owner to invite you.",
									})
						}
						onRetry={() => void load()}
					/>
				}
				{...inset.scrollerProps}
				contentContainerStyle={{
					paddingTop: inset.top,
					paddingHorizontal: theme.space["3"],
				}}
				ListHeaderComponent={
					<>
						<LargeTitle>Workspaces</LargeTitle>
						{failure && rows && rows.length > 0 ? (
							<EmptyState view={failure} onRetry={() => void load()} />
						) : null}
					</>
				}
				ItemSeparatorComponent={() => (
					<View style={{ height: theme.space["2"] }} />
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
							borderRadius: theme.radius.lg,
							backgroundColor: pressed
								? theme.color.sunken
								: theme.color.raised,
						})}
					>
						<View style={{ flex: 1, gap: theme.space["1"] }}>
							<Text type="title">{item.name}</Text>
							<Text type="meta">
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
				<Text type="meta" style={{ padding: theme.space["4"] }}>
					Signed in as {session.user.email ?? session.user.displayName}
				</Text>
			) : null}
		</Screen>
	);
}
