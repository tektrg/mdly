import {
	authorLabel,
	emptyLabel,
	type InboxReadFilter,
	type InboxRow,
	type InboxStateFilter,
	relativeTime,
	visibleInboxRows,
} from "@mdly/team-view";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Alert, FlatList, Pressable, View } from "react-native";
import { useWorkspaceSync } from "../../../lib/appState";
import { useInbox } from "../../../lib/inboxRead";
import {
	Chip,
	Empty,
	Screen,
	SyncBanner,
	useTextStyles,
} from "../../../ui/components";
import { Text } from "../../../ui/Text";
import { useTheme } from "../../../ui/theme";

const FILTERS: { key: InboxStateFilter; label: string }[] = [
	{ key: "open", label: "Open" },
	{ key: "resolved", label: "Resolved" },
	{ key: "all", label: "All" },
];

const READ_FILTERS: { key: InboxReadFilter; label: string }[] = [
	{ key: "all", label: "All" },
	{ key: "unread", label: "Unread" },
];

function FilterPill({
	label,
	selected,
	onPress,
}: {
	label: string;
	selected: boolean;
	onPress: () => void;
}) {
	const theme = useTheme();
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityState={{ selected }}
			onPress={onPress}
			style={{
				paddingHorizontal: theme.space["3"],
				paddingVertical: theme.space["2"],
				borderRadius: theme.radius.full,
				backgroundColor: selected ? theme.color.accentSoft : theme.color.sunken,
			}}
		>
			<Text
				style={{
					color: selected ? theme.color.accentText : theme.color.textSecondary,
					fontWeight: "600",
				}}
			>
				{label}
			</Text>
		</Pressable>
	);
}

/**
 * Every comment thread in the workspace (same rules as the Mac Inbox), recent
 * first, with read/unread (team-view inboxRead.ts): opening a thread marks it
 * read, long-press toggles it.
 */
export default function InboxScreen() {
	const { ws } = useLocalSearchParams<{ ws: string }>();
	const { sync, state } = useWorkspaceSync(ws);
	const theme = useTheme();
	const t = useTextStyles();
	const inbox = useInbox(ws);
	const { rows, me, unread } = inbox;
	const [filter, setFilter] = useState<InboxStateFilter>("open");
	const [readFilter, setReadFilter] = useState<InboxReadFilter>("all");
	// Under "Unread", a row you just opened stays listed until the filter changes.
	const [keptVisible, setKeptVisible] = useState<Set<string>>(new Set());

	const prefs = useMemo(
		() => ({
			sort: "recent" as const,
			state: filter,
			author: "anyone" as const,
			read: readFilter,
		}),
		[filter, readFilter],
	);
	const visible = useMemo(() => {
		const shown = new Set([...unread, ...keptVisible]);
		return visibleInboxRows(rows ?? [], prefs, me, shown);
	}, [rows, prefs, me, unread, keptVisible]);
	const now = Date.now();

	function chooseReadFilter(next: InboxReadFilter) {
		setKeptVisible(new Set());
		setReadFilter(next);
	}

	function open(item: InboxRow) {
		if (unread.has(item.key))
			setKeptVisible((prev) => new Set(prev).add(item.key));
		inbox.markRead(item);
		// A deleted note's thread can be read here but not opened.
		if (!item.path) return;
		router.push({
			pathname: "/w/[ws]/doc",
			params: { ws, path: item.path, quote: item.quote },
		});
	}

	function showActions(item: InboxRow) {
		const isUnread = unread.has(item.key);
		Alert.alert(item.title, undefined, [
			{
				text: isUnread ? "Mark Read" : "Mark Unread",
				onPress: () =>
					isUnread ? inbox.markRead(item) : inbox.markUnread(item),
			},
			{ text: "Cancel", style: "cancel" },
		]);
	}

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
					<FilterPill
						key={f.key}
						label={f.label}
						selected={filter === f.key}
						onPress={() => setFilter(f.key)}
					/>
				))}
			</View>
			<View
				style={{
					flexDirection: "row",
					alignItems: "center",
					gap: theme.space["2"],
					paddingHorizontal: theme.space["3"],
					paddingBottom: theme.space["3"],
				}}
			>
				{READ_FILTERS.map((f) => (
					<FilterPill
						key={f.key}
						label={
							f.key === "unread" && unread.size
								? `Unread ${unread.size}`
								: f.label
						}
						selected={readFilter === f.key}
						onPress={() => chooseReadFilter(f.key)}
					/>
				))}
				<View style={{ flex: 1 }} />
				<Pressable
					accessibilityRole="button"
					disabled={unread.size === 0}
					onPress={() => inbox.markAllRead(rows ?? [])}
					hitSlop={8}
				>
					<Text
						style={{
							color:
								unread.size === 0
									? theme.color.textFaint
									: theme.color.accentText,
							fontWeight: "600",
						}}
					>
						Mark all read
					</Text>
				</Pressable>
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
				renderItem={({ item }) => {
					const isUnread = unread.has(item.key);
					return (
						<Pressable
							accessibilityHint={isUnread ? "Unread" : undefined}
							onPress={() => open(item)}
							onLongPress={() => showActions(item)}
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
								{isUnread ? (
									<View
										accessibilityLabel="Unread"
										style={{
											width: 8,
											height: 8,
											borderRadius: 4,
											backgroundColor: theme.color.accent,
										}}
									/>
								) : null}
								<Text
									style={[
										t.title,
										{ flex: 1, fontWeight: isUnread ? "800" : "500" },
									]}
									numberOfLines={1}
								>
									{item.title}
								</Text>
								{item.state === "resolved" ? (
									<Chip label="Resolved" tone="park" />
								) : null}
							</View>
							{item.quote ? (
								<Text
									style={[t.meta, { fontStyle: "italic" }]}
									numberOfLines={1}
								>
									“{item.quote}”
								</Text>
							) : null}
							<Text style={t.body} numberOfLines={2}>
								<Text style={{ fontWeight: "600" }}>
									{authorLabel(item.latest.by, me)}:{" "}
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
					);
				}}
			/>
		</Screen>
	);
}
