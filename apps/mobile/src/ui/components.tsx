import type { SyncState } from "@mdly/team-view";
import { syncBanner } from "@mdly/team-view";
import { CircleAlert, CloudOff, RefreshCw } from "lucide-react-native";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import type { EmptyView } from "../model/listState";
import { IconButton, Pill } from "./controls";
import { EdgeFade } from "./EdgeFade";
import { Text } from "./Text";
import { type Tone, toneColors, useTheme } from "./theme";

/** Status chip: the shared status meanings (need/run/park…), never decoration. */
export function Chip({ label, tone }: { label: string; tone: Tone }) {
	const theme = useTheme();
	const { fg, bg } = toneColors(theme, tone);
	return (
		<View
			style={{
				alignSelf: "flex-start",
				backgroundColor: bg,
				borderRadius: theme.radius.full,
				paddingHorizontal: theme.space["2"],
				paddingVertical: theme.space["1"] / 2,
			}}
		>
			<Text type="caption" style={{ color: fg }}>
				{label}
			</Text>
		</View>
	);
}

/** Offline / retrying / stale / signed-out banner from the sync state; re-evaluates each 30s. */
export function SyncBanner({
	state,
	onRetry,
}: {
	state: SyncState;
	onRetry?: () => void;
}) {
	const theme = useTheme();
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const t = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(t);
	}, []);
	const banner = syncBanner(state, now);
	if (!banner) return null;
	const { fg, bg } = toneColors(theme, banner.tone);
	return (
		<View
			accessibilityRole="alert"
			style={{
				flexDirection: "row",
				alignItems: "center",
				gap: theme.space["2"],
				backgroundColor: bg,
				paddingHorizontal: theme.space["4"],
				paddingVertical: theme.space["2"],
			}}
		>
			<CloudOff size={16} color={fg} />
			<Text type="meta" style={{ color: fg, flex: 1 }}>
				{banner.text}
			</Text>
			{onRetry && state.status === "waiting" ? (
				<IconButton
					icon={RefreshCw}
					label="Retry now"
					color={fg}
					onPress={onRetry}
				/>
			) : null}
		</View>
	);
}

/** A screen: the page colour, content full height, and the top edge fade over it (under the native header buttons). */
export function Screen({ children }: { children: React.ReactNode }) {
	const theme = useTheme();
	return (
		<View style={{ flex: 1, backgroundColor: theme.color.canvas }}>
			{children}
			<EdgeFade />
		</View>
	);
}

export function Empty({ text, busy }: { text: string; busy?: boolean }) {
	const theme = useTheme();
	return (
		<View
			style={{
				padding: theme.space["8"],
				alignItems: "center",
				gap: theme.space["3"],
			}}
		>
			{busy ? <ActivityIndicator color={theme.color.textMuted} /> : null}
			<Text
				type="body"
				style={{ color: theme.color.textMuted, textAlign: "center" }}
			>
				{text}
			</Text>
		</View>
	);
}

export function Button({
	label,
	onPress,
	kind = "primary",
	disabled,
}: {
	label: string;
	onPress: () => void;
	kind?: "primary" | "plain";
	disabled?: boolean;
}) {
	const theme = useTheme();
	const primary = kind === "primary";
	return (
		<Pressable
			accessibilityRole="button"
			disabled={disabled}
			onPress={onPress}
			style={({ pressed }) => ({
				backgroundColor: primary ? theme.color.accent : "transparent",
				borderRadius: theme.radius.button,
				paddingVertical: theme.space["3"],
				paddingHorizontal: theme.space["4"],
				alignItems: "center",
				opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
			})}
		>
			<Text
				type="button"
				style={{
					color: primary ? theme.color.onAccent : theme.color.accentText,
				}}
			>
				{label}
			</Text>
		</Pressable>
	);
}

/** An error message: the feedback.negative fill, normal text on it (feedback.negative is a soft tone, never the text colour), never a status colour. */
export function ErrorNote({
	message,
	title,
	onRetry,
}: {
	message: string;
	title?: string;
	onRetry?: () => void;
}) {
	const theme = useTheme();
	return (
		<View
			accessibilityRole="alert"
			style={{
				margin: theme.space["3"],
				padding: theme.space["4"],
				gap: theme.space["2"],
				borderRadius: theme.radius.lg,
				backgroundColor: theme.color.negativeBg,
			}}
		>
			<View
				style={{
					flexDirection: "row",
					alignItems: "center",
					gap: theme.space["2"],
				}}
			>
				<CircleAlert size={20} color={theme.color.negative} />
				{title ? (
					<Text type="title" style={{ flex: 1, color: theme.color.text }}>
						{title}
					</Text>
				) : null}
			</View>
			<Text type="body" style={{ color: theme.color.text }}>
				{message}
			</Text>
			{onRetry ? (
				<View style={{ alignSelf: "flex-start" }}>
					<Pill label="Retry" selected onPress={onRetry} />
				</View>
			) : null}
		</View>
	);
}

/**
 * What an empty list shows (model/listState.ts): loading, empty, no match,
 * a real error with Retry, or offline (calm, not an error).
 */
export function EmptyState({
	view,
	onRetry,
	noMatchText = "No notes match.",
}: {
	view: EmptyView;
	onRetry?: () => void;
	noMatchText?: string;
}) {
	const theme = useTheme();
	switch (view.kind) {
		case "loading":
			return <Empty busy text={view.text} />;
		case "empty":
			return <Empty text={view.text} />;
		case "noMatch":
			return <Empty text={noMatchText} />;
		case "error":
			return (
				<ErrorNote
					title="Couldn't load"
					message={view.message}
					onRetry={onRetry}
				/>
			);
		case "offline":
			return (
				<View
					style={{
						padding: theme.space["8"],
						alignItems: "center",
						gap: theme.space["3"],
					}}
				>
					<CloudOff size={24} color={theme.color.textMuted} />
					<Text
						type="body"
						style={{ color: theme.color.textMuted, textAlign: "center" }}
					>
						You're offline. Notes load as soon as you reconnect.
					</Text>
				</View>
			);
		case "removed":
			return <Empty text="You no longer have access to this workspace." />;
	}
}
