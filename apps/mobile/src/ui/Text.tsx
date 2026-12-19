import {
	Text as RNText,
	TextInput as RNTextInput,
	StyleSheet,
	type TextInputProps,
	type TextProps,
	type TextStyle,
} from "react-native";
import { type FontRole, resolveFont, weightOf } from "../model/fonts";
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

/**
 * react-native's Text, in the workspace theme's font. `font` picks which of
 * the theme's three fonts: body (default, notes and UI), heading, or code.
 */
export function Text({
	font: fontRole = "body",
	style,
	...props
}: TextProps & { font?: FontRole }) {
	const font = useFontStyle(style, fontRole);
	return <RNText {...props} style={[style, font]} />;
}

export function TextInput({ style, ...props }: TextInputProps) {
	const font = useFontStyle(style as TextProps["style"], "body");
	return <RNTextInput {...props} style={[style, font]} />;
}
