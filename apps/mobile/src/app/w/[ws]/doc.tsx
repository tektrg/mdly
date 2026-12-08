import { type DocView, docView, noteTitle } from "@mdly/team-view";
import NetInfo from "@react-native-community/netinfo";
import { Stack, useLocalSearchParams } from "expo-router";
import { Pin, PinOff } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useSession, useWorkspaceSync } from "../../../lib/appState";
import { docBody, markOpened, setPinned } from "../../../lib/cache";
import { describe } from "../../../lib/errors";
import { authOf } from "../../../lib/session";
import { openPlan } from "../../../model/cachePolicy";
import { findQuoteBlock, parseBlocks } from "../../../model/markdownBlocks";
import {
	Chip,
	Empty,
	Screen,
	SyncBanner,
	useTextStyles,
} from "../../../ui/components";
import { MarkdownBlock } from "../../../ui/MarkdownBlock";
import { useTheme } from "../../../ui/theme";

type Load =
	| { kind: "loading" }
	| { kind: "ready"; content: string; stale: boolean }
	| { kind: "unavailable" }
	| { kind: "gone" }
	| { kind: "error"; message: string };

/**
 * One note, rendered. Shows the cached body instantly; fetches only when it
 * has none (or refreshes a stale one in the background). Front matter shows
 * as properties, `review:` as a status chip. `quote` (from the Inbox)
 * scrolls to and highlights the commented passage.
 */
export default function Doc() {
	const { ws, path, quote } = useLocalSearchParams<{
		ws: string;
		path: string;
		quote?: string;
	}>();
	const { session } = useSession();
	const { sync, state, dataVersion } = useWorkspaceSync(ws);
	const theme = useTheme();
	const t = useTextStyles();
	const [load, setLoad] = useState<Load>({ kind: "loading" });
	const [pinned, setPinnedState] = useState(false);
	const list = useRef<FlatList>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: dataVersion is the "cache changed" signal; re-read on it
	useEffect(() => {
		let live = true;
		void (async () => {
			const row = await docBody(ws, path);
			if (!live) return;
			setPinnedState(row?.pinned ?? false);
			const online = (await NetInfo.fetch()).isConnected !== false;
			const plan = openPlan(row, online);
			if (plan.kind === "show" && row?.content != null) {
				setLoad({ kind: "ready", content: row.content, stale: plan.stale });
				void markOpened(ws, path);
				if (!plan.stale) return;
			} else if (plan.kind === "unavailable") {
				setLoad({ kind: "unavailable" });
				return;
			}
			try {
				const content = await sync?.fetchBody(path);
				if (!live) return;
				if (content == null) setLoad({ kind: "gone" });
				else setLoad({ kind: "ready", content, stale: false });
			} catch (e) {
				if (live)
					setLoad((prev) =>
						prev.kind === "ready"
							? prev
							: { kind: "error", message: describe(e) },
					);
			}
		})();
		return () => {
			live = false;
		};
	}, [ws, path, sync, dataVersion]);

	const view: DocView | null = useMemo(
		() => (load.kind === "ready" ? docView(load.content) : null),
		[load],
	);
	const blocks = useMemo(() => (view ? parseBlocks(view.body) : []), [view]);
	const target = useMemo(
		() => (quote ? findQuoteBlock(blocks, quote) : -1),
		[blocks, quote],
	);

	useEffect(() => {
		if (target < 0) return;
		const id = setTimeout(
			() =>
				list.current?.scrollToIndex({
					index: target,
					viewPosition: 0.3,
					animated: true,
				}),
			250,
		);
		return () => clearTimeout(id);
	}, [target]);

	const reader = useMemo(
		() =>
			session ? { baseUrl: session.baseUrl, auth: authOf(session) } : null,
		[session],
	);

	async function togglePin() {
		const next = !pinned;
		setPinnedState(next);
		await setPinned(ws, path, next);
		if (next) sync?.refresh();
	}

	const header = view ? (
		<View
			style={{
				padding: theme.space["4"],
				gap: theme.space["2"],
				borderBottomWidth: 1,
				borderBottomColor: theme.color.borderSubtle,
			}}
		>
			{view.review ? (
				<Chip label={`Review: ${view.review.value}`} tone={view.review.tone} />
			) : null}
			{view.properties.map((p) => (
				<View
					key={p.key}
					style={{ flexDirection: "row", gap: theme.space["3"] }}
				>
					<Text style={[t.meta, { width: 110 }]} numberOfLines={1}>
						{p.key}
					</Text>
					<Text style={[t.body, { flex: 1, fontSize: 14 }]}>{p.value}</Text>
				</View>
			))}
			{view.invalidFrontMatter ? (
				<Text style={[t.meta, { fontFamily: "Menlo" }]}>
					{view.invalidFrontMatter}
				</Text>
			) : null}
			{load.kind === "ready" && load.stale ? (
				<Text style={t.meta}>Showing saved copy, updating…</Text>
			) : null}
			{quote && target < 0 ? (
				<Text style={t.meta}>
					The commented text is no longer in this note.
				</Text>
			) : null}
		</View>
	) : null;

	return (
		<Screen>
			<Stack.Screen
				options={{
					title: noteTitle(path),
					headerRight: () => (
						<Pressable
							accessibilityLabel={
								pinned ? "Stop keeping offline" : "Keep offline"
							}
							hitSlop={12}
							onPress={() => void togglePin()}
						>
							{pinned ? (
								<PinOff size={20} color={theme.color.accentText} />
							) : (
								<Pin size={20} color={theme.color.text} />
							)}
						</Pressable>
					),
				}}
			/>
			<SyncBanner state={state} onRetry={() => sync?.refresh()} />
			{load.kind === "loading" ? <Empty text="Opening…" busy /> : null}
			{load.kind === "unavailable" ? (
				<Empty text="This note isn't saved on this phone yet. Connect to open it, or pin notes to keep them offline." />
			) : null}
			{load.kind === "gone" ? (
				<Empty text="This note was deleted or moved." />
			) : null}
			{load.kind === "error" ? <Empty text={load.message} /> : null}
			{load.kind === "ready" && reader ? (
				<FlatList
					ref={list}
					data={blocks}
					keyExtractor={(_, i) => `${i}`}
					ListHeaderComponent={header ?? undefined}
					initialNumToRender={Math.max(30, target + 10)}
					windowSize={9}
					onScrollToIndexFailed={(info) =>
						setTimeout(
							() =>
								list.current?.scrollToIndex({
									index: info.index,
									animated: true,
								}),
							300,
						)
					}
					contentContainerStyle={{ paddingBottom: theme.space["16"] }}
					renderItem={({ item, index }) => (
						<MarkdownBlock
							block={item}
							notePath={path}
							ws={ws}
							reader={reader}
							highlight={index === target}
						/>
					)}
				/>
			) : null}
		</Screen>
	);
}
