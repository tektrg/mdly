import type { SyncState } from "@mdly/team-view";
import { syncBanner } from "@mdly/team-view";
import { CloudOff, RefreshCw } from "lucide-react-native";
import { useEffect, useState } from "react";
import {
	ActivityIndicator,
	Pressable,
	type TextStyle,
	View,
} from "react-native";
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
			<Text style={{ color: fg, fontSize: 12, fontWeight: "600" }}>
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
			<Text style={{ color: fg, flex: 1, fontSize: 13 }}>{banner.text}</Text>
			{onRetry && state.status === "waiting" ? (
				<Pressable
					accessibilityLabel="Retry now"
					onPress={onRetry}
					hitSlop={12}
				>
					<RefreshCw size={16} color={fg} />
				</Pressable>
			) : null}
		</View>
	);
}

export function Screen({ children }: { children: React.ReactNode }) {
	const theme = useTheme();
	return (
		<View style={{ flex: 1, backgroundColor: theme.color.canvas }}>
			{children}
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
			<Text style={{ color: theme.color.textMuted, textAlign: "center" }}>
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
				style={{
					color: primary ? theme.color.onAccent : theme.color.accentText,
					fontWeight: "600",
					fontSize: 16,
				}}
			>
				{label}
			</Text>
		</Pressable>
	);
}

export function useTextStyles() {
	const theme = useTheme();
	const base: TextStyle = { color: theme.color.text };
	return {
		title: { ...base, fontSize: 17, fontWeight: "600" } as TextStyle,
		body: { ...base, fontSize: 16, lineHeight: 24 } as TextStyle,
		meta: { color: theme.color.textMuted, fontSize: 13 } as TextStyle,
	};
}
