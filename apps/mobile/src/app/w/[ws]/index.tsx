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
import { listFileMeta, workspaceNameSync } from "../../../lib/cache";
import { useInbox } from "../../../lib/inboxRead";
import { emptyView } from "../../../model/listState";
import { workspaceTitle } from "../../../model/workspaceTitle";
import { EmptyState, Screen, SyncBanner } from "../../../ui/components";
import { IconButton, SearchField } from "../../../ui/controls";
import { LargeTitle, useScrollerInset } from "../../../ui/EdgeFade";
import { BackToWorkspaces } from "../../../ui/header";
import { Text } from "../../../ui/Text";
import { useTheme } from "../../../ui/theme";

/** Document list: metadata only (bodies fetched on open), recent first, search. Renders from cache instantly. */
export default function Docs() {
	const { ws } = useLocalSearchParams<{ ws: string }>();
	const { sync, state, dataVersion } = useWorkspaceSync(ws);
	const theme = useTheme();
	const [docs, setDocs] = useState<DocMeta[] | null>(null);
	const [query, setQuery] = useState("");
	const title = useMemo(() => workspaceTitle(workspaceNameSync(ws), ws), [ws]);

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
	const emptyState = emptyView({
		cachedCount: docs?.length ?? null,
		shownCount: rows.length,
		sync: state,
		loadingText: "Downloading the note list…",
		emptyText: "No notes yet.",
	});
	const inset = useScrollerInset();
	const unreadCount = useInbox(ws).unread.size;

	return (
		<Screen>
			<Stack.Screen
				options={{
					title,
					headerLeft: () => <BackToWorkspaces />,
					headerRight: () => (
						<View
							style={{
								flexDirection: "row",
								alignItems: "center",
								gap: theme.space["3"],
							}}
						>
							<IconButton
								icon={LayoutGrid}
								label="Views"
								onPress={() =>
									router.push({ pathname: "/w/[ws]/views", params: { ws } })
								}
							/>
							<IconButton
								icon={Inbox}
								label={unreadCount ? `Inbox, ${unreadCount} unread` : "Inbox"}
								badge={unreadCount}
								onPress={() =>
									router.push({ pathname: "/w/[ws]/inbox", params: { ws } })
								}
							/>
						</View>
					),
				}}
			/>
			<FlatList
				data={rows}
				{...inset.scrollerProps}
				contentContainerStyle={{ paddingTop: inset.top }}
				keyboardDismissMode="on-drag"
				ListHeaderComponent={
					<>
						<LargeTitle>{title}</LargeTitle>
						<SyncBanner state={state} onRetry={() => sync?.refresh()} />
						<SearchField
							value={query}
							onChangeText={setQuery}
							placeholder="Search notes"
						/>
					</>
				}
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
					emptyState ? (
						<EmptyState view={emptyState} onRetry={() => sync?.refresh()} />
					) : undefined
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
							<Text type="title" style={{ flex: 1 }} numberOfLines={1}>
								{noteTitle(item.path)}
							</Text>
						</View>
						<Text type="meta" numberOfLines={1}>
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
