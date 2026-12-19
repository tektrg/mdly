import {
	authorLabel,
	type CommentAuthor,
	type CommentThread,
	eventTime,
	type OutboxStatus,
	relativeTime,
	reviewTone,
} from "@mdly/team-view";
import { useEffect, useRef, useState } from "react";
import { FlatList, Modal, Pressable, View } from "react-native";
import { loadDraft, saveDraft } from "../lib/cache";
import { Button, Chip, useTextStyles } from "./components";
import { Text, TextInput } from "./Text";
import { useTheme } from "./theme";

/** One line under a pending write: sending / waiting / failed+retry. */
export function WriteStatus({
	status,
	onRetry,
	onDiscard,
}: {
	status: OutboxStatus;
	onRetry: () => void;
	onDiscard: () => void;
}) {
	const t = useTextStyles();
	const theme = useTheme();
	if (status.state === "sending") return <Text style={t.meta}>Sending…</Text>;
	if (status.state === "queued")
		return (
			<Text style={t.meta}>
				{status.lastError ? "Waiting to send (will retry)" : "Waiting to send"}
			</Text>
		);
	if (status.state === "failed")
		return (
			<View
				style={{
					flexDirection: "row",
					gap: theme.space["3"],
					alignItems: "center",
					flexWrap: "wrap",
				}}
			>
				<Text style={[t.meta, { color: theme.color.need }]}>
					Not sent: {status.error}
				</Text>
				<Pressable accessibilityRole="button" onPress={onRetry} hitSlop={8}>
					<Text style={{ color: theme.color.accentText, fontWeight: "600" }}>
						Retry
					</Text>
				</Pressable>
				<Pressable accessibilityRole="button" onPress={onDiscard} hitSlop={8}>
					<Text style={{ color: theme.color.textSecondary }}>Discard</Text>
				</Pressable>
			</View>
		);
	return null;
}

/**
 * Comment text box whose draft survives leaving the screen, app restarts and
 * failed sends: saved per `draftKey` as typed, cleared only once queued.
 */
export function Composer({
	draftKey,
	placeholder,
	onSend,
	disabled,
}: {
	draftKey: string;
	placeholder: string;
	/** Return false to keep the text (the send was refused). */
	onSend: (text: string) => boolean | undefined;
	disabled?: boolean;
}) {
	const theme = useTheme();
	const [text, setText] = useState("");
	const loaded = useRef(false);
	useEffect(() => {
		loaded.current = false;
		void loadDraft(draftKey).then((d) => {
			setText((cur) => (cur === "" ? d : cur));
			loaded.current = true;
		});
	}, [draftKey]);
	function change(next: string) {
		setText(next);
		if (loaded.current) void saveDraft(draftKey, next);
	}
	const trimmed = text.trim();
	return (
		<View
			style={{
				flexDirection: "row",
				gap: theme.space["2"],
				alignItems: "flex-end",
			}}
		>
			<TextInput
				value={text}
				onChangeText={change}
				placeholder={placeholder}
				placeholderTextColor={theme.color.textFaint}
				multiline
				style={{
					flex: 1,
					minHeight: 40,
					maxHeight: 140,
					color: theme.color.text,
					backgroundColor: theme.color.sunken,
					borderRadius: theme.radius.button,
					paddingHorizontal: theme.space["3"],
					paddingVertical: theme.space["2"],
					fontSize: 16,
				}}
			/>
			<Button
				label="Send"
				disabled={disabled || trimmed === ""}
				onPress={() => {
					if (onSend(trimmed) === false) return;
					setText("");
					void saveDraft(draftKey, "");
				}}
			/>
		</View>
	);
}

export function ThreadCard({
	thread,
	me,
	now,
	pending,
	draftKey,
	onReply,
	onResolve,
	onReopen,
	onRetry,
	onDiscard,
}: {
	thread: CommentThread;
	me: CommentAuthor;
	now: number;
	pending: Map<string, { status: OutboxStatus; outboxId: string }>;
	draftKey: string;
	onReply: (text: string) => boolean | undefined;
	onResolve: () => void;
	onReopen: () => void;
	onRetry: (outboxId: string) => void;
	onDiscard: (outboxId: string) => void;
}) {
	const theme = useTheme();
	const t = useTextStyles();
	const resolved = thread.state === "resolved";
	return (
		<View
			style={{
				padding: theme.space["4"],
				gap: theme.space["2"],
				borderBottomWidth: 1,
				borderBottomColor: theme.color.borderSubtle,
				opacity: resolved ? 0.75 : 1,
			}}
		>
			<View
				style={{
					flexDirection: "row",
					alignItems: "center",
					gap: theme.space["2"],
				}}
			>
				<Text
					style={[t.meta, { flex: 1, fontStyle: "italic" }]}
					numberOfLines={2}
				>
					“{thread.opener.anchor.quote}”
				</Text>
				{resolved ? <Chip label="Resolved" tone="park" /> : null}
			</View>
			{thread.events.map((e) => {
				const p = pending.get(e.id);
				const label =
					e.kind === "thread-opened" || e.kind === "replied"
						? null
						: e.kind === "resolved"
							? "resolved this"
							: e.kind === "reopened"
								? "reopened this"
								: "deleted this";
				return (
					<View key={e.id} style={{ gap: theme.space["1"] }}>
						<Text style={t.meta}>
							<Text
								style={{ fontWeight: "600", color: theme.color.textSecondary }}
							>
								{authorLabel(e.by, me)}
							</Text>
							{label ? ` ${label}` : ""} ·{" "}
							{p ? "now" : relativeTime(eventTime(e.id), now)}
						</Text>
						{"text" in e && e.text ? (
							<Text style={t.body}>{e.text}</Text>
						) : null}
						{p ? (
							<WriteStatus
								status={p.status}
								onRetry={() => onRetry(p.outboxId)}
								onDiscard={() => onDiscard(p.outboxId)}
							/>
						) : null}
					</View>
				);
			})}
			<Composer draftKey={draftKey} placeholder="Reply" onSend={onReply} />
			<View style={{ flexDirection: "row" }}>
				<Button
					kind="plain"
					label={resolved ? "Reopen" : "Resolve"}
					onPress={resolved ? onReopen : onResolve}
				/>
			</View>
		</View>
	);
}

/**
 * The note's `review:` value as a tappable chip; tap → the workspace's
 * options. Shows the unsent value at once (optimistic) with its write
 * status, and a "changed by someone else" choice on a real conflict.
 */
export function ReviewControl({
	value,
	options,
	status,
	onPick,
	onKeepMine,
	onUseTheirs,
	onRetry,
	onDiscard,
}: {
	value: string | null;
	options: string[];
	status: OutboxStatus | null;
	onPick: (value: string) => void;
	onKeepMine: () => void;
	onUseTheirs: () => void;
	onRetry: () => void;
	onDiscard: () => void;
}) {
	const theme = useTheme();
	const t = useTextStyles();
	const [open, setOpen] = useState(false);
	const all = value && !options.includes(value) ? [value, ...options] : options;
	return (
		<View style={{ gap: theme.space["2"] }}>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={`Review status: ${value ?? "not set"}. Change`}
				onPress={() => setOpen((o) => !o)}
				hitSlop={8}
			>
				{value ? (
					<Chip label={`Review: ${value} ▾`} tone={reviewTone(value)} />
				) : (
					<Text style={{ color: theme.color.accentText, fontWeight: "600" }}>
						Set review status ▾
					</Text>
				)}
			</Pressable>
			{open ? (
				<View
					style={{
						flexDirection: "row",
						flexWrap: "wrap",
						gap: theme.space["2"],
					}}
				>
					{all.map((o) => (
						<Pressable
							key={o}
							accessibilityRole="button"
							accessibilityState={{ selected: o === value }}
							onPress={() => {
								setOpen(false);
								if (o !== value) onPick(o);
							}}
							style={{
								paddingHorizontal: theme.space["3"],
								paddingVertical: theme.space["2"],
								borderRadius: theme.radius.full,
								backgroundColor:
									o === value ? theme.color.accentSoft : theme.color.sunken,
							}}
						>
							<Text
								style={{
									color:
										o === value ? theme.color.accentText : theme.color.text,
								}}
							>
								{o}
							</Text>
						</Pressable>
					))}
				</View>
			) : null}
			{status?.state === "conflict" ? (
				<View
					style={{
						gap: theme.space["1"],
						backgroundColor: theme.color.warnBg,
						padding: theme.space["3"],
						borderRadius: theme.radius.button,
					}}
				>
					<Text style={[t.body, { color: theme.color.warn }]}>
						Changed by someone else to “{status.theirValue ?? "nothing"}”.
					</Text>
					<View style={{ flexDirection: "row", gap: theme.space["2"] }}>
						<Button kind="plain" label="Keep mine" onPress={onKeepMine} />
						<Button kind="plain" label="Use theirs" onPress={onUseTheirs} />
					</View>
				</View>
			) : status ? (
				<WriteStatus status={status} onRetry={onRetry} onDiscard={onDiscard} />
			) : null}
		</View>
	);
}

/**
 * Start a thread from a passage: the block's text in a selectable box
 * (native iOS selection handles), then the comment. The quote must be
 * unique in the note — `onSubmit` returns the refusal message otherwise.
 */
export function NewThreadSheet({
	blockText,
	draftKey,
	onClose,
	onSubmit,
}: {
	blockText: string | null;
	draftKey: string;
	onClose: () => void;
	onSubmit: (quote: string, text: string) => string | null;
}) {
	const theme = useTheme();
	const t = useTextStyles();
	const [selection, setSelection] = useState({ start: 0, end: 0 });
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		setSelection({ start: 0, end: blockText?.length ?? 0 });
		setError(null);
	}, [blockText]);
	const quote = blockText
		? blockText.slice(selection.start, selection.end)
		: "";
	return (
		<Modal
			visible={blockText !== null}
			animationType="slide"
			presentationStyle="pageSheet"
			onRequestClose={onClose}
		>
			<View
				style={{
					flex: 1,
					padding: theme.space["4"],
					gap: theme.space["3"],
					backgroundColor: theme.color.page,
				}}
			>
				<View style={{ flexDirection: "row", alignItems: "center" }}>
					<Text style={[t.title, { flex: 1 }]}>Comment on a passage</Text>
					<Button kind="plain" label="Cancel" onPress={onClose} />
				</View>
				<Text style={t.meta}>
					Select the words to comment on (the whole passage is selected).
				</Text>
				<TextInput
					value={blockText ?? ""}
					// Read-only text with native selection: edits are ignored.
					onChangeText={() => {}}
					selection={selection}
					onSelectionChange={(e) => {
						setSelection(e.nativeEvent.selection);
						setError(null);
					}}
					multiline
					caretHidden
					showSoftInputOnFocus={false}
					contextMenuHidden
					style={{
						color: theme.color.text,
						backgroundColor: theme.color.sunken,
						borderRadius: theme.radius.button,
						padding: theme.space["3"],
						fontSize: 16,
						maxHeight: 220,
					}}
				/>
				{error ? (
					<Text style={[t.meta, { color: theme.color.need }]}>{error}</Text>
				) : null}
				<Composer
					draftKey={draftKey}
					placeholder={
						quote.trim()
							? `Comment on “${quote.trim().slice(0, 40)}”`
							: "Select text first"
					}
					disabled={quote.trim() === ""}
					onSend={(text) => {
						const refusal = onSubmit(quote, text);
						if (refusal) {
							setError(refusal);
							return false; // keep what they typed
						}
						onClose();
						return true;
					}}
				/>
			</View>
		</Modal>
	);
}

/**
 * Every thread on the note, in a sheet opened from the header's comment
 * button: the one place the phone shows and acts on a note's comments
 * (reply, resolve, reopen happen inside each card).
 */
export function CommentsSheet({
	visible,
	threads,
	hint,
	onClose,
	renderThread,
}: {
	visible: boolean;
	threads: CommentThread[];
	hint: string;
	onClose: () => void;
	renderThread: (thread: CommentThread) => React.ReactElement;
}) {
	const theme = useTheme();
	const t = useTextStyles();
	const shown = threads.filter((th) => th.state !== "deleted");
	return (
		<Modal
			visible={visible}
			animationType="slide"
			presentationStyle="pageSheet"
			onRequestClose={onClose}
		>
			<View style={{ flex: 1, backgroundColor: theme.color.page }}>
				<View
					style={{
						flexDirection: "row",
						alignItems: "center",
						padding: theme.space["4"],
						borderBottomWidth: 1,
						borderBottomColor: theme.color.borderSubtle,
					}}
				>
					<Text style={[t.title, { flex: 1 }]}>
						Comments{shown.length ? ` (${shown.length})` : ""}
					</Text>
					<Button kind="plain" label="Done" onPress={onClose} />
				</View>
				<FlatList
					data={shown}
					keyExtractor={(th) => th.id}
					keyboardShouldPersistTaps="handled"
					automaticallyAdjustKeyboardInsets
					ListHeaderComponent={
						<Text
							style={[
								t.meta,
								{
									paddingHorizontal: theme.space["4"],
									paddingTop: theme.space["3"],
								},
							]}
						>
							{hint}
						</Text>
					}
					ListEmptyComponent={
						<Text style={[t.body, { padding: theme.space["4"] }]}>
							No comments yet.
						</Text>
					}
					contentContainerStyle={{ paddingBottom: theme.space["16"] }}
					renderItem={({ item }) => renderThread(item)}
				/>
			</View>
		</Modal>
	);
}
