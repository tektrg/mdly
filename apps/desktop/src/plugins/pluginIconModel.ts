import type { PluginIconPair, ResolvedIcon } from "@mdly/plugin-host";

/**
 * The variant to show for the current theme, or `null` for the generic plugin
 * icon. A symbol name has no artwork here (mdly has no SF Symbols), so it
 * resolves to `null` too: the generic icon, never a blank.
 */
export function pickImageIcon(
	pair: PluginIconPair | null | undefined,
	dark: boolean,
): Extract<ResolvedIcon, { kind: "image" }> | null {
	if (!pair) return null;
	const icon = dark ? pair.dark : pair.light;
	return icon.kind === "image" ? icon : null;
}
