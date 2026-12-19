import type {
	ViewColumn,
	ViewGroup,
	ViewResult,
	ViewRow,
} from "@mdly/saved-views";
import { noteTitle } from "@mdly/team-view";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import {
	FlatList,
	Pressable,
	ScrollView,
	useWindowDimensions,
	View,
} from "react-native";
import { useWorkspaceSync } from "../../../lib/appState";
import { useViewResult } from "../../../lib/savedViews";
import { scaledWidth } from "../../../model/typeScale";
import { Empty, Screen, SyncBanner } from "../../../ui/components";
import { LargeTitle, TopInset } from "../../../ui/EdgeFade";
import { Text } from "../../../ui/Text";
import { type Theme, useTheme } from "../../../ui/theme";

const NAME_WIDTH = 200;
const CELL_WIDTH = 140;

type Line =
	| { kind: "section"; key: string; label: string; count: number }
	| { kind: "row"; key: string; row: ViewRow }
	| { kind: "unsynced"; key: string; path: string };

function openNote(ws: string, path: string) {
	router.push({ pathname: "/w/[ws]/doc", params: { ws, path } });
}

/** One saved view, read-only: a table (scrolls sideways) or a board (swipe columns). */
export default function SavedView() {
	const { ws, id } = useLocalSearchParams<{ ws: string; id: string }>();
	const { sync, state } = useWorkspaceSync(ws);
	const view = useViewResult(ws, id);

	return (
		<Screen>
			<Stack.Screen
				options={{
					title:
						view.kind === "ready" || view.kind === "unsupported"
							? view.name
							: "View",
				}}
			/>
			<TopInset />
			<LargeTitle>
				{view.kind === "ready" || view.kind === "unsupported"
					? view.name
					: "View"}
			</LargeTitle>
			<SyncBanner state={state} onRetry={() => sync?.refresh()} />
			{view.kind === "loading" ? <Empty text="Opening…" busy /> : null}
			{view.kind === "missing" ? (
				<Empty text="This view was deleted on the Mac." />
			) : null}
			{view.kind === "unsupported" ? (
				<Empty
					text={`${view.viewType} views are not supported on phone yet.`}
				/>
			) : null}
			{view.kind === "ready" ? (
				view.viewType === "board" ? (
					<Board ws={ws} result={view.result} filling={view.filling} />
				) : (
					<Table ws={ws} result={view.result} filling={view.filling} />
				)
			) : null}
		</Screen>
	);
}

function Status({ result, filling }: { result: ViewResult; filling: boolean }) {
	const theme = useTheme();
	const parts = [
		`${result.rows.length} note${result.rows.length === 1 ? "" : "s"}`,
	];
	if (result.unsynced.length)
		parts.push(`${result.unsynced.length} not on this phone yet`);
	if (filling) parts.push("updating…");
	return (
		<Text
			type="meta"
			style={{
				paddingHorizontal: theme.space["4"],
				paddingVertical: theme.space["2"],
			}}
		>
			{parts.join(" · ")}
		</Text>
	);
}

function tableLines(result: ViewResult): Line[] {
	const lines: Line[] = [];
	const pushRows = (rows: ViewRow[], prefix: string) => {
		for (const row of rows)
			lines.push({ kind: "row", key: `${prefix}${row.path}`, row });
	};
	if (result.groups) {
		for (const g of result.groups) {
			lines.push({
				kind: "section",
				key: `s:${g.label}`,
				label: g.label,
				count: g.rows.length,
			});
			pushRows(g.rows, `${g.label}:`);
		}
	} else pushRows(result.rows, "");
	if (result.unsynced.length) {
		lines.push({
			kind: "section",
			key: "s:unsynced",
			label: "Not on this phone yet",
			count: result.unsynced.length,
		});
		for (const path of result.unsynced)
			lines.push({ kind: "unsynced", key: `u:${path}`, path });
	}
	return lines;
}

function cellStyle(theme: Theme, width: number) {
	return {
		width,
		paddingHorizontal: theme.space["3"],
		paddingVertical: theme.space["3"],
	};
}

function Table({
	ws,
	result,
	filling,
}: {
	ws: string;
	result: ViewResult;
	filling: boolean;
}) {
	const theme = useTheme();
	const lines = useMemo(() => tableLines(result), [result]);
	// Columns grow with (capped) Dynamic Type so a cell holds the same words.
	const { fontScale } = useWindowDimensions();
	const width = (c: ViewColumn) =>
		scaledWidth(c.id === "name" ? NAME_WIDTH : CELL_WIDTH, "cell", fontScale);
	const total = result.columns.reduce((n, c) => n + width(c), 0);
	if (result.rows.length === 0 && result.unsynced.length === 0)
		return <Empty text="No notes match this view." />;
	return (
		<View style={{ flex: 1 }}>
			<Status result={result} filling={filling} />
			<ScrollView horizontal directionalLockEnabled>
				<View style={{ width: total, flex: 1 }}>
					<View
						style={{
							flexDirection: "row",
							backgroundColor: theme.color.sunken,
						}}
					>
						{result.columns.map((c) => (
							<Text
								key={c.id}
								type="cellHead"
								style={cellStyle(theme, width(c))}
								numberOfLines={1}
							>
								{c.label}
							</Text>
						))}
					</View>
					<FlatList
						data={lines}
						keyExtractor={(l) => l.key}
						initialNumToRender={30}
						windowSize={9}
						contentContainerStyle={{ paddingBottom: theme.space["16"] }}
						renderItem={({ item, index }) => {
							if (item.kind === "section")
								return (
									<Text
										type="cellHead"
										style={{
											paddingHorizontal: theme.space["3"],
											paddingTop: theme.space["4"],
											paddingBottom: theme.space["1"],
											backgroundColor: theme.color.canvas,
										}}
									>
										{item.label} · {item.count}
									</Text>
								);
							const path = item.kind === "row" ? item.row.path : item.path;
							return (
								<Pressable
									accessibilityRole="button"
									onPress={() => openNote(ws, path)}
									style={({ pressed }) => ({
										flexDirection: "row",
										backgroundColor: pressed
											? theme.color.sunken
											: index % 2
												? theme.color.raised
												: "transparent",
									})}
								>
									{item.kind === "row" ? (
										result.columns.map((c) => (
											<Text
												key={c.id}
												numberOfLines={1}
												type={c.id === "name" ? "title" : "cell"}
												style={cellStyle(theme, width(c))}
											>
												{item.row.cells[c.id] ?? ""}
											</Text>
										))
									) : (
										<Text
											type="meta"
											style={cellStyle(theme, total)}
											numberOfLines={1}
										>
											{noteTitle(path)} · connect to load its properties
										</Text>
									)}
								</Pressable>
							);
						}}
					/>
				</View>
			</ScrollView>
		</View>
	);
}

function Board({
	ws,
	result,
	filling,
}: {
	ws: string;
	result: ViewResult;
	filling: boolean;
}) {
	const theme = useTheme();
	const { width: screen } = useWindowDimensions();
	const columnWidth = Math.round(screen * 0.85);
	const groups: ViewGroup[] = result.groups ?? [];
	// Card shows the title plus the view's first two other fields.
	const fields = result.columns.filter((c) => c.id !== "name").slice(0, 2);
	if (groups.length === 0 && result.unsynced.length === 0)
		return <Empty text="No notes match this view." />;
	return (
		<View style={{ flex: 1 }}>
			<Status result={result} filling={filling} />
			<FlatList
				horizontal
				data={groups}
				keyExtractor={(g) => g.label}
				snapToInterval={columnWidth + theme.space["3"]}
				decelerationRate="fast"
				showsHorizontalScrollIndicator={false}
				contentContainerStyle={{
					paddingHorizontal: theme.space["3"],
					gap: theme.space["3"],
				}}
				renderItem={({ item: group }) => (
					<View
						style={{
							width: columnWidth,
							flex: 1,
							backgroundColor: theme.color.sunken,
							borderRadius: theme.radius.md,
						}}
					>
						<Text type="title" style={{ padding: theme.space["3"] }}>
							{group.label} <Text type="meta">{group.rows.length}</Text>
						</Text>
						<FlatList
							data={group.rows}
							keyExtractor={(r) => r.path}
							initialNumToRender={15}
							windowSize={7}
							contentContainerStyle={{
								padding: theme.space["2"],
								gap: theme.space["2"],
								paddingBottom: theme.space["16"],
							}}
							ListEmptyComponent={
								<Text type="meta" style={{ padding: theme.space["2"] }}>
									No notes
								</Text>
							}
							renderItem={({ item }) => (
								<Pressable
									accessibilityRole="button"
									onPress={() => openNote(ws, item.path)}
									style={({ pressed }) => ({
										padding: theme.space["3"],
										gap: theme.space["1"],
										borderRadius: theme.radius.button,
										backgroundColor: pressed
											? theme.color.canvas
											: theme.color.raised,
									})}
								>
									<Text type="title" numberOfLines={2}>
										{item.cells.name}
									</Text>
									{fields.map((f) =>
										item.cells[f.id] ? (
											<Text key={f.id} type="meta" numberOfLines={1}>
												{f.label}: {item.cells[f.id]}
											</Text>
										) : null,
									)}
								</Pressable>
							)}
						/>
					</View>
				)}
			/>
			{result.unsynced.length ? (
				<Text type="meta" style={{ padding: theme.space["4"] }}>
					{result.unsynced.length} note
					{result.unsynced.length === 1 ? "" : "s"} in this view aren't on this
					phone yet. Connect to load them.
				</Text>
			) : null}
		</View>
	);
}
