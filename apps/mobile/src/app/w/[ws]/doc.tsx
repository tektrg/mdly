import {
	anchorForUniqueQuote,
	buildCommentEvent,
	type DocView,
	docView,
	fieldOptions,
	noteTitle,
	pendingFieldChange,
	REVIEW_FIELD_KEY,
	readFieldValue,
	type ThreadAction,
} from "@mdly/team-view";
import NetInfo from "@react-native-community/netinfo";
import { Stack, useLocalSearchParams } from "expo-router";
import { MessageSquare, Pin, PinOff } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, useWindowDimensions, View } from "react-native";
import { useOutbox, useSession, useWorkspaceSync } from "../../../lib/appState";
import { docBody, markOpened, setPinned } from "../../../lib/cache";
import {
	newEventId,
	phoneAuthor,
	phoneMe,
	useDocComments,
} from "../../../lib/docComments";
import { describe } from "../../../lib/errors";
import { markThreadRead } from "../../../lib/inboxRead";
import { authOf } from "../../../lib/session";
import { SCHEMA_PATH } from "../../../lib/workspaceSync";
import { openPlan } from "../../../model/cachePolicy";
import { commentSummary } from "../../../model/commentSummary";
import { threadKey } from "../../../model/inboxReadState";
import {
	blockText,
	docPlainText,
	findQuoteBlock,
	parseBlocks,
} from "../../../model/markdownBlocks";
import { scaledWidth } from "../../../model/typeScale";
import {
	CommentsSheet,
	NewThreadSheet,
	ReviewControl,
	ThreadCard,
} from "../../../ui/comments";
import { Button, Empty, Screen, SyncBanner } from "../../../ui/components";
import { MarkdownBlock } from "../../../ui/MarkdownBlock";
import { Text } from "../../../ui/Text";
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
 * as properties; `review:` is a control (set it from the workspace's
 * options). Comments open from the header's comment button (a sheet): reply, resolve, reopen; long-press
 * a passage to start a thread. Every write goes through the outbox (works
 * offline, optimistic). `quote` (from the Inbox) scrolls to the passage.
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
	const { fontScale } = useWindowDimensions();
	const [load, setLoad] = useState<Load>({ kind: "loading" });
	const [pinned, setPinnedState] = useState(false);
	const list = useRef<FlatList>(null);
	const { outbox, outboxState } = useOutbox();
	const comments = useDocComments(ws, path, dataVersion, outboxState);
	const [schemaText, setSchemaText] = useState<string | null>(null);
	const [sheetBlock, setSheetBlock] = useState<string | null>(null);
	const [commentsOpen, setCommentsOpen] = useState(false);
	const summary = useMemo(
		() => commentSummary(comments?.threads ?? []),
		[comments],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: dataVersion is the "cache changed" signal; re-read on it
	useEffect(() => {
		let live = true;
		void docBody(ws, SCHEMA_PATH).then((row) => {
			if (live) setSchemaText(row?.content ?? null);
		});
		return () => {
			live = false;
		};
	}, [ws, dataVersion]);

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

	const now = Date.now();
	const reader = useMemo(
		() =>
			session ? { baseUrl: session.baseUrl, auth: authOf(session) } : null,
		[session],
	);

	const me = useMemo(
		() => (session ? phoneAuthor(session.user) : null),
		[session],
	);
	// "Is this mine" also matches the Mac's old device ids; writes use `me`.
	const viewer = useMemo(
		() => (session ? phoneMe(session.user) : null),
		[session],
	);
	const reviewOp = pendingFieldChange(outboxState, ws, path, REVIEW_FIELD_KEY);
	const fileReview =
		load.kind === "ready"
			? readFieldValue(load.content, REVIEW_FIELD_KEY)
			: null;
	const shownReview =
		reviewOp && reviewOp.status.state !== "conflict"
			? reviewOp.value
			: fileReview;
	const reviewOptions = useMemo(() => fieldOptions(schemaText), [schemaText]);

	function pickReview(value: string) {
		if (!outbox) return;
		outbox.enqueue({
			id: `f-${newEventId()}`,
			ws,
			kind: "field",
			path,
			key: REVIEW_FIELD_KEY,
			baseValue: shownReview,
			value,
			createdAt: Date.now(),
		});
	}

	function commentAction(action: ThreadAction): boolean {
		const docId = comments?.docId;
		if (!outbox || !me || !docId) return false;
		const event = buildCommentEvent(action, comments.events, me, newEventId);
		outbox.enqueue({
			id: `c-${event.id}`,
			ws,
			kind: "comment",
			docId,
			path,
			event,
			createdAt: Date.now(),
		});
		return true;
	}

	function startThread(quote: string, text: string): string | null {
		if (!comments?.docId)
			return "Comments on this note start on the Mac first.";
		const result = anchorForUniqueQuote(docPlainText(blocks), quote);
		if (!result.ok) return result.message;
		commentAction({ kind: "open", anchor: result.anchor, text });
		return null;
	}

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
			<ReviewControl
				value={shownReview}
				options={reviewOptions}
				status={reviewOp?.status ?? null}
				onPick={pickReview}
				onKeepMine={() =>
					reviewOp && outbox?.dispatch({ type: "keepMine", id: reviewOp.id })
				}
				onUseTheirs={() =>
					reviewOp && outbox?.dispatch({ type: "discard", id: reviewOp.id })
				}
				onRetry={() =>
					reviewOp && outbox?.dispatch({ type: "retry", id: reviewOp.id })
				}
				onDiscard={() =>
					reviewOp && outbox?.dispatch({ type: "discard", id: reviewOp.id })
				}
			/>
			{view.properties.map((p) => (
				<View
					key={p.key}
					style={{ flexDirection: "row", gap: theme.space["3"] }}
				>
					<Text
						type="meta"
						style={{ width: scaledWidth(110, "meta", fontScale) }}
						numberOfLines={1}
					>
						{p.key}
					</Text>
					<Text type="label" style={{ flex: 1 }}>
						{p.value}
					</Text>
				</View>
			))}
			{view.invalidFrontMatter ? (
				<Text type="meta" font="code">
					{view.invalidFrontMatter}
				</Text>
			) : null}
			{load.kind === "ready" && load.stale ? (
				<Text type="meta">Showing saved copy, updating…</Text>
			) : null}
			{quote && target < 0 ? (
				<Text type="meta">The commented text is no longer in this note.</Text>
			) : null}
		</View>
	) : null;

	return (
		<Screen>
			<Stack.Screen
				options={{
					title: noteTitle(path),
					headerRight: () => (
						<View
							style={{
								flexDirection: "row",
								alignItems: "center",
								gap: theme.space["4"],
							}}
						>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={summary.label}
								hitSlop={12}
								onPress={() => setCommentsOpen(true)}
								style={{
									flexDirection: "row",
									alignItems: "center",
									gap: theme.space["1"],
								}}
							>
								<MessageSquare
									size={20}
									color={
										summary.open ? theme.color.accentText : theme.color.text
									}
								/>
								{summary.open ? (
									<Text
										style={{
											color: theme.color.accentText,
											fontWeight: "600",
										}}
									>
										{summary.open}
									</Text>
								) : null}
							</Pressable>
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
						</View>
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
					keyboardShouldPersistTaps="handled"
					automaticallyAdjustKeyboardInsets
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
						<Pressable
							onLongPress={() => {
								const text = blockText(item);
								if (text.trim()) setSheetBlock(text);
							}}
							accessibilityHint="Long-press to comment on this passage"
						>
							<MarkdownBlock
								block={item}
								notePath={path}
								ws={ws}
								reader={reader}
								highlight={index === target}
							/>
						</Pressable>
					)}
					ListFooterComponent={
						me ? (
							<View style={{ padding: theme.space["4"] }}>
								<Button
									kind="plain"
									label={`${summary.label} ›`}
									onPress={() => setCommentsOpen(true)}
								/>
							</View>
						) : undefined
					}
				/>
			) : null}
			<CommentsSheet
				visible={commentsOpen}
				threads={comments?.threads ?? []}
				hint={
					comments && comments.docId === null
						? "Comments on this note start once it has been opened on a Mac."
						: "Long-press a passage in the note to start a thread."
				}
				onClose={() => setCommentsOpen(false)}
				renderThread={(th) => (
					<ThreadCard
						thread={th}
						me={viewer ?? me ?? th.opener.by}
						now={now}
						pending={comments?.pending ?? new Map()}
						draftKey={`reply:${ws}:${th.id}`}
						onReply={(text) => {
							const sent = commentAction({
								kind: "reply",
								threadId: th.id,
								text,
							});
							if (sent && comments?.docId)
								markThreadRead(ws, threadKey(comments.docId, th.id));
							return sent;
						}}
						onResolve={() =>
							commentAction({ kind: "resolve", threadId: th.id })
						}
						onReopen={() => commentAction({ kind: "reopen", threadId: th.id })}
						onRetry={(id) => outbox?.dispatch({ type: "retry", id })}
						onDiscard={(id) => outbox?.dispatch({ type: "discard", id })}
					/>
				)}
			/>
			<NewThreadSheet
				blockText={sheetBlock}
				draftKey={`new:${ws}:${path}`}
				onClose={() => setSheetBlock(null)}
				onSubmit={startThread}
			/>
		</Screen>
	);
}
