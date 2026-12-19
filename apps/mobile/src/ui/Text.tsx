import {
	Text as RNText,
	TextInput as RNTextInput,
	StyleSheet,
	type TextInputProps,
	type TextProps,
	type TextStyle,
} from "react-native";
import { type FontRole, resolveFont, weightOf } from "../model/fonts";
import { TYPE_SCALE, type TypeRole } from "../model/typeScale";
import { useLoadedFaces } from "./fontAssets";
import { useTheme } from "./theme";

/** Style props that make `style` follow the workspace theme's font for `role`. */
export function useFontStyle(
	style: TextProps["style"],
	role: FontRole = "body",
): TextStyle {
	const theme = useTheme();
	const loaded = useLoadedFaces();
	const flat = StyleSheet.flatten(style) ?? {};
	// An explicit family (e.g. a caller's own) wins over the theme.
	if (flat.fontFamily) return {};
	const resolved = resolveFont(
		theme.fonts,
		role,
		weightOf(flat.fontWeight),
		loaded,
	);
	return {
		fontFamily: resolved.fontFamily,
		fontWeight: (resolved.fontWeight ?? "normal") as TextStyle["fontWeight"],
	};
}

/** Size, line height, weight of a type-scale role as style. */
function roleStyle(type: TypeRole | undefined): TextStyle | undefined {
	if (!type) return undefined;
	const { fontSize, lineHeight, fontWeight } = TYPE_SCALE[type];
	return { fontSize, lineHeight, ...(fontWeight ? { fontWeight } : {}) };
}

/**
 * react-native's Text, in the workspace theme's font. `font` picks which of
 * the theme's three fonts: body (default, notes and UI), heading, or code.
 * `type` picks the type-scale role: its size and its Dynamic Type cap.
 */
export function Text({
	font: fontRole = "body",
	type,
	style,
	...props
}: TextProps & { font?: FontRole; type?: TypeRole }) {
	const theme = useTheme();
	// Default to the theme's text colour: RN's own default is black, which is
	// unreadable on the dark canvas. A caller's `style.color` still wins.
	const merged = [{ color: theme.color.text }, roleStyle(type), style];
	const font = useFontStyle(merged, fontRole);
	return (
		<RNText
			maxFontSizeMultiplier={
				type ? TYPE_SCALE[type].maxFontSizeMultiplier : undefined
			}
			{...props}
			style={[merged, font]}
		/>
	);
}

export function TextInput({
	style,
	type = "input",
	...props
}: TextInputProps & { type?: TypeRole }) {
	const theme = useTheme();
	const merged = [{ color: theme.color.text }, roleStyle(type), style];
	const font = useFontStyle(merged as TextProps["style"], "body");
	return (
		<RNTextInput
			maxFontSizeMultiplier={TYPE_SCALE[type].maxFontSizeMultiplier}
			{...props}
			style={[merged, font]}
		/>
	);
}
