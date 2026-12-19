import { indieTokens } from "@tektrg/design-tokens";
import type { LucideIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { hitSlopFor, MIN_TARGET } from "../model/touch";
import { Text, TextInput } from "./Text";
import { useTheme } from "./theme";

/** The shared control sizes (indie `control.height.*`): the visual stays this big, the hit area is 44pt. */
const CONTROL = indieTokens.control.height.large;
const ICON = indieTokens.icon.size.lg;

/**
 * Icon-only button: a 32pt visual with a 44pt hit area (hitSlop), always a
 * button with an accessible name. `badge` shows a count on the corner.
 */
export function IconButton({
	icon: Icon,
	label,
	onPress,
	color,
	badge,
	disabled,
}: {
	icon: LucideIcon;
	label: string;
	onPress: () => void;
	color?: string;
	badge?: number;
	disabled?: boolean;
}) {
	const theme = useTheme();
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			disabled={disabled}
			onPress={onPress}
			hitSlop={hitSlopFor(CONTROL, CONTROL)}
			style={({ pressed }) => ({
				width: CONTROL,
				height: CONTROL,
				borderRadius: theme.radius.full,
				alignItems: "center",
				justifyContent: "center",
				backgroundColor: pressed ? theme.color.sunken : "transparent",
				opacity: disabled ? 0.5 : 1,
			})}
		>
			<Icon size={ICON} color={color ?? theme.color.text} />
			{badge ? (
				<View
					importantForAccessibility="no-hide-descendants"
					style={{
						position: "absolute",
						top: -theme.space["1"],
						end: -theme.space["1"],
						minWidth: 16,
						minHeight: 16,
						borderRadius: theme.radius.full,
						paddingHorizontal: theme.space["1"],
						alignItems: "center",
						justifyContent: "center",
						backgroundColor: theme.color.accent,
					}}
				>
					<Text type="badge" style={{ color: theme.color.onAccent }}>
						{badge > 99 ? "99+" : badge}
					</Text>
				</View>
			) : null}
		</Pressable>
	);
}

/**
 * A text control in a row: filter pill (`selected` tints it) or a plain text
 * action (`plain`: no fill). 32pt tall visual, 44pt target.
 */
export function Pill({
	label,
	onPress,
	selected,
	plain,
	disabled,
	tone = "accent",
	a11yLabel,
}: {
	label: string;
	onPress: () => void;
	selected?: boolean;
	plain?: boolean;
	disabled?: boolean;
	tone?: "accent" | "muted";
	a11yLabel?: string;
}) {
	const theme = useTheme();
	const fg = disabled
		? theme.color.textFaint
		: tone === "muted"
			? theme.color.textSecondary
			: selected || plain
				? theme.color.accentText
				: theme.color.textSecondary;
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={a11yLabel ?? label}
			accessibilityState={{ disabled: !!disabled, selected: selected ?? false }}
			disabled={disabled}
			onPress={onPress}
			hitSlop={hitSlopFor(MIN_TARGET, CONTROL)}
			style={({ pressed }) => ({
				minHeight: CONTROL,
				minWidth: MIN_TARGET,
				paddingHorizontal: theme.space["3"],
				borderRadius: theme.radius.full,
				alignItems: "center",
				justifyContent: "center",
				backgroundColor: plain
					? pressed
						? theme.color.sunken
						: "transparent"
					: selected
						? theme.color.accentSoft
						: theme.color.sunken,
			})}
		>
			<Text type="label" style={{ color: fg, fontWeight: "600" }}>
				{label}
			</Text>
		</Pressable>
	);
}

/** Search field: a solid sunken well (never glass), 44pt tall, native clear button, scrolls with the list it heads. */
export function SearchField({
	value,
	onChangeText,
	placeholder,
}: {
	value: string;
	onChangeText: (text: string) => void;
	placeholder: string;
}) {
	const theme = useTheme();
	return (
		<TextInput
			value={value}
			onChangeText={onChangeText}
			placeholder={placeholder}
			placeholderTextColor={theme.color.textFaint}
			accessibilityLabel={placeholder}
			autoCorrect={false}
			autoCapitalize="none"
			returnKeyType="search"
			clearButtonMode="while-editing"
			style={{
				height: MIN_TARGET,
				marginHorizontal: theme.space["3"],
				marginBottom: theme.space["3"],
				paddingHorizontal: theme.space["3"],
				borderRadius: theme.radius.md,
				backgroundColor: theme.color.sunken,
				color: theme.color.text,
			}}
		/>
	);
}
