import {
	agoLabel,
	type DocMeta,
	noteFolder,
	noteTitle,
	visibleDocs,
} from "@mdly/team-view";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Inbox, LayoutGrid, Pin } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { useWorkspaceSync } from "../../../lib/appState";
import { listFileMeta } from "../../../lib/cache";
import { useInbox } from "../../../lib/inboxRead";
import {
	Empty,
	Screen,
	SyncBanner,
	useTextStyles,
} from "../../../ui/components";
import { Text, TextInput } from "../../../ui/Text";
import { useTheme } from "../../../ui/theme";

/** Document list: metadata only (bodies fetched on open), recent first, search. Renders from cache instantly. */
export default function Docs() {
	const { ws } = useLocalSearchParams<{ ws: string }>();
	const { sync, state, dataVersion } = useWorkspaceSync(ws);
	const theme = useTheme();
	const t = useTextStyles();
	const [docs, setDocs] = useState<DocMeta[] | null>(null);
	const [query, setQuery] = useState("");

	// biome-ignore lint/correctness/useExhaustiveDependencies: dataVersion is the "cache changed" signal; re-read on it
	useEffect(() => {
		let live = true;
		void listFileMeta(ws).then((rows) => {
			if (!live) return;
			setDocs(
				rows.map((r) => ({
					path: r.path,
					updatedAt: r.updatedAt,
					size: r.size,
					updatedByName: r.updatedByName,
					cached: r.cached === 1,
					pinned: r.pinned === 1,
				})),
			);
		});
		return () => {
			live = false;
		};
	}, [ws, dataVersion]);

	const rows = useMemo(() => visibleDocs(docs ?? [], query), [docs, query]);
	const syncing = state.status === "syncing";
	const unreadCount = useInbox(ws).unread.size;

	return (
		<Screen>
			<Stack.Screen
				options={{
					title: ws,
					headerRight: () => (
						<View
							style={{
								flexDirection: "row",
								alignItems: "center",
								gap: theme.space["5"],
							}}
						>
							<Pressable
								accessibilityLabel="Views"
								hitSlop={12}
								onPress={() =>
									router.push({ pathname: "/w/[ws]/views", params: { ws } })
								}
							>
								<LayoutGrid size={20} color={theme.color.text} />
							</Pressable>
							<Pressable
								accessibilityLabel={
									unreadCount ? `Inbox, ${unreadCount} unread` : "Inbox"
								}
								hitSlop={12}
								onPress={() =>
									router.push({ pathname: "/w/[ws]/inbox", params: { ws } })
								}
							>
								<Inbox size={20} color={theme.color.text} />
								{unreadCount > 0 ? (
									<View
										style={{
											position: "absolute",
											top: -6,
											right: -10,
											minWidth: 16,
											height: 16,
											borderRadius: 8,
											paddingHorizontal: 4,
											alignItems: "center",
											justifyContent: "center",
											backgroundColor: theme.color.accent,
										}}
									>
										<Text
											style={{
												color: theme.color.onAccent,
												fontSize: 11,
												fontWeight: "700",
											}}
										>
											{unreadCount > 99 ? "99+" : unreadCount}
										</Text>
									</View>
								) : null}
							</Pressable>
						</View>
					),
				}}
			/>
			<SyncBanner state={state} onRetry={() => sync?.refresh()} />
			<TextInput
				value={query}
				onChangeText={setQuery}
				placeholder="Search notes"
				placeholderTextColor={theme.color.textFaint}
				autoCorrect={false}
				clearButtonMode="while-editing"
				style={{
					margin: theme.space["3"],
					padding: theme.space["3"],
					borderRadius: theme.radius.md,
					backgroundColor: theme.color.sunken,
					color: theme.color.text,
					fontSize: 16,
				}}
			/>
			<FlatList
				data={rows}
				keyExtractor={(d) => d.path}
				initialNumToRender={20}
				windowSize={7}
				refreshControl={
					<RefreshControl
						refreshing={syncing}
						onRefresh={() => sync?.refresh()}
					/>
				}
				ListEmptyComponent={
					<Empty
						busy={docs === null || (docs.length === 0 && syncing)}
						text={
							docs && docs.length > 0
								? "No notes match."
								: syncing
									? "Downloading the note list…"
									: "No notes yet."
						}
					/>
				}
				renderItem={({ item }) => (
					<Pressable
						onPress={() =>
							router.push({
								pathname: "/w/[ws]/doc",
								params: { ws, path: item.path },
							})
						}
						style={({ pressed }) => ({
							paddingHorizontal: theme.space["4"],
							paddingVertical: theme.space["3"],
							backgroundColor: pressed ? theme.color.sunken : "transparent",
							gap: theme.space["1"],
						})}
					>
						<View
							style={{
								flexDirection: "row",
								alignItems: "center",
								gap: theme.space["2"],
							}}
						>
							{item.pinned ? (
								<Pin size={14} color={theme.color.accentText} />
							) : null}
							<Text style={[t.title, { flex: 1 }]} numberOfLines={1}>
								{noteTitle(item.path)}
							</Text>
						</View>
						<Text style={t.meta} numberOfLines={1}>
							{[
								noteFolder(item.path),
								agoLabel(Date.now() - item.updatedAt),
								item.updatedByName,
								item.cached ? "offline" : null,
							]
								.filter(Boolean)
								.join(" · ")}
						</Text>
					</Pressable>
				)}
			/>
		</Screen>
	);
}
