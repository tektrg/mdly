import { router, Stack, useLocalSearchParams } from "expo-router";
import {
	ChevronRight,
	LayoutGrid,
	SquareKanban,
	Table2,
} from "lucide-react-native";
import { FlatList, Pressable, View } from "react-native";
import { useWorkspaceSync } from "../../../lib/appState";
import { useSavedViews } from "../../../lib/savedViews";
import {
	Empty,
	Screen,
	SyncBanner,
	useTextStyles,
} from "../../../ui/components";
import { Text } from "../../../ui/Text";
import { useTheme } from "../../../ui/theme";

/** The Mac's saved views (read-only), from the synced `.hubble/views.json`. */
export default function Views() {
	const { ws } = useLocalSearchParams<{ ws: string }>();
	const { sync, state } = useWorkspaceSync(ws);
	const list = useSavedViews(ws);
	const theme = useTheme();
	const t = useTextStyles();

	return (
		<Screen>
			<Stack.Screen options={{ title: "Views" }} />
			<SyncBanner state={state} onRetry={() => sync?.refresh()} />
			{list === null ? <Empty text="Opening…" busy /> : null}
			{list?.status === "none" ||
			(list?.status === "ok" && list.views.length === 0) ? (
				<Empty text="No saved views yet. Make one on the Mac (a table or board over your notes) and it shows up here." />
			) : null}
			{list?.status === "corrupt" ? (
				<Empty text="This workspace's views file can't be read. Open the workspace on the Mac to repair it." />
			) : null}
			{list?.status === "ok" && list.views.length > 0 ? (
				<FlatList
					data={list.views}
					keyExtractor={(v) => v.id}
					renderItem={({ item }) => {
						const supported = item.kind !== "unsupported";
						const Icon =
							item.kind === "board"
								? SquareKanban
								: item.kind === "table"
									? Table2
									: LayoutGrid;
						return (
							<Pressable
								accessibilityRole="button"
								disabled={!supported}
								onPress={() =>
									router.push({
										pathname: "/w/[ws]/view",
										params: { ws, id: item.id },
									})
								}
								style={({ pressed }) => ({
									flexDirection: "row",
									alignItems: "center",
									gap: theme.space["3"],
									paddingHorizontal: theme.space["4"],
									paddingVertical: theme.space["3"],
									backgroundColor: pressed ? theme.color.sunken : "transparent",
									opacity: supported ? 1 : 0.6,
								})}
							>
								<Icon size={20} color={theme.color.textSecondary} />
								<View style={{ flex: 1, gap: theme.space["1"] }}>
									<Text style={t.title} numberOfLines={1}>
										{item.name}
									</Text>
									<Text style={t.meta}>
										{item.kind === "unsupported"
											? `${item.viewType[0]?.toUpperCase()}${item.viewType.slice(1)} view · not supported on phone yet`
											: item.kind === "board"
												? "Board"
												: "Table"}
									</Text>
								</View>
								{supported ? (
									<ChevronRight size={18} color={theme.color.textFaint} />
								) : null}
							</Pressable>
						);
					}}
				/>
			) : null}
		</Screen>
	);
}
