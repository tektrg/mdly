import {
	authorLabel,
	buildInboxRows,
	buildWorkspaceInbox,
	emptyLabel,
	type InboxRow,
	type InboxStateFilter,
	isNotePath,
	relativeTime,
	visibleInboxRows,
} from "@mdly/team-view";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useWorkspaceSync } from "../../../lib/appState";
import { listFileMeta, sidecars } from "../../../lib/cache";
import {
	Chip,
	Empty,
	Screen,
	SyncBanner,
	useTextStyles,
} from "../../../ui/components";
import { useTheme } from "../../../ui/theme";

const FILTERS: { key: InboxStateFilter; label: string }[] = [
	{ key: "open", label: "Open" },
	{ key: "resolved", label: "Resolved" },
	{ key: "all", label: "All" },
];

/** Every comment thread in the workspace (same rules as the Mac Inbox), recent first. Read-only. */
export default function InboxScreen() {
	const { ws } = useLocalSearchParams<{ ws: string }>();
	const { sync, state, dataVersion } = useWorkspaceSync(ws);
	const theme = useTheme();
	const t = useTextStyles();
	const [rows, setRows] = useState<InboxRow[] | null>(null);
	const [filter, setFilter] = useState<InboxStateFilter>("open");

	// biome-ignore lint/correctness/useExhaustiveDependencies: dataVersion is the "cache changed" signal; re-read on it
	useEffect(() => {
		let live = true;
		void (async () => {
			const [side, meta] = await Promise.all([sidecars(ws), listFileMeta(ws)]);
			const docs = await buildWorkspaceInbox(
				side,
				new Set(meta.map((m) => m.path).filter(isNotePath)),
			);
			if (live) setRows(buildInboxRows(docs));
		})();
		return () => {
			live = false;
		};
	}, [ws, dataVersion]);

	const prefs = useMemo(
		() => ({
			sort: "recent" as const,
			state: filter,
			author: "anyone" as const,
			// Read/unread (team-view/inboxRead.ts) isn't wired here yet: the phone
			// has no comment identity ("me") or per-workspace local store for it.
			read: "all" as const,
		}),
		[filter],
	);
	const visible = useMemo(
		() => visibleInboxRows(rows ?? [], prefs, null),
		[rows, prefs],
	);
	const now = Date.now();

	return (
		<Screen>
			<Stack.Screen options={{ title: "Inbox" }} />
			<SyncBanner state={state} onRetry={() => sync?.refresh()} />
			<View
				style={{
					flexDirection: "row",
					gap: theme.space["2"],
					padding: theme.space["3"],
				}}
			>
				{FILTERS.map((f) => (
					<Pressable
						key={f.key}
						accessibilityRole="button"
						accessibilityState={{ selected: filter === f.key }}
						onPress={() => setFilter(f.key)}
						style={{
							paddingHorizontal: theme.space["3"],
							paddingVertical: theme.space["2"],
							borderRadius: theme.radius.full,
							backgroundColor:
								filter === f.key ? theme.color.accentSoft : theme.color.sunken,
						}}
					>
						<Text
							style={{
								color:
									filter === f.key
										? theme.color.accentText
										: theme.color.textSecondary,
								fontWeight: "600",
							}}
						>
							{f.label}
						</Text>
					</Pressable>
				))}
			</View>
			<FlatList
				data={visible}
				keyExtractor={(r) => r.key}
				ListEmptyComponent={
					<Empty
						busy={rows === null}
						text={rows === null ? "" : emptyLabel(prefs)}
					/>
				}
				renderItem={({ item }) => (
					<Pressable
						disabled={item.path === null}
						onPress={() =>
							item.path &&
							router.push({
								pathname: "/w/[ws]/doc",
								params: { ws, path: item.path, quote: item.quote },
							})
						}
						style={({ pressed }) => ({
							padding: theme.space["4"],
							gap: theme.space["1"],
							backgroundColor: pressed ? theme.color.sunken : "transparent",
							borderBottomWidth: 1,
							borderBottomColor: theme.color.borderSubtle,
							// Resolved threads stay listed below the open ones, faded.
							opacity: item.state === "resolved" && !pressed ? 0.5 : 1,
						})}
					>
						<View
							style={{
								flexDirection: "row",
								alignItems: "center",
								gap: theme.space["2"],
							}}
						>
							<Text style={[t.title, { flex: 1 }]} numberOfLines={1}>
								{item.title}
							</Text>
							{item.state === "resolved" ? (
								<Chip label="Resolved" tone="park" />
							) : null}
						</View>
						{item.quote ? (
							<Text style={[t.meta, { fontStyle: "italic" }]} numberOfLines={1}>
								“{item.quote}”
							</Text>
						) : null}
						<Text style={t.body} numberOfLines={2}>
							<Text style={{ fontWeight: "600" }}>
								{authorLabel(item.latest.by, null)}:{" "}
							</Text>
							{item.latest.text}
						</Text>
						<Text style={t.meta}>
							{[
								relativeTime(item.lastActivity, now),
								item.replyCount ? `${item.replyCount} replies` : null,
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
