import type { PluginIconPair } from "@mdly/plugin-host";
import { useEffect, useState } from "react";
import MingcutePlugin2Line from "~icons/mingcute/plugin-2-line";
import { cn } from "../lib/utils";
import { pickImageIcon } from "./pluginIconModel";

/** The app's resolved theme lives as a `dark` class on the root (`applyResolvedTheme`). */
function useIsDark(): boolean {
	const root =
		typeof document === "undefined" ? null : document.documentElement;
	const [dark, setDark] = useState(
		() => root?.classList.contains("dark") ?? false,
	);
	useEffect(() => {
		if (!root) return;
		const sync = () => setDark(root.classList.contains("dark"));
		sync();
		const observer = new MutationObserver(sync);
		observer.observe(root, { attributes: true, attributeFilter: ["class"] });
		return () => observer.disconnect();
	}, [root]);
	return dark;
}

/**
 * A plugin's icon in the same box as the built-in icons. Plugin artwork is
 * untrusted: it only ever appears as an `<img>` or a CSS mask over a `data:`
 * URL the main process already vetted. Monochrome (`template`) artwork takes
 * the surrounding text colour; anything else, or no usable image, shows the
 * generic plugin icon.
 */
export function PluginIcon({
	icon,
	className = "size-4 shrink-0",
}: {
	icon: PluginIconPair | null | undefined;
	className?: string;
}) {
	const dark = useIsDark();
	const image = pickImageIcon(icon, dark);
	if (!image) {
		return <MingcutePlugin2Line className={className} aria-hidden="true" />;
	}
	if (image.template) {
		const url = `url("${image.dataUrl}")`;
		return (
			<span
				aria-hidden="true"
				data-plugin-icon="template"
				className={cn("inline-block bg-current", className)}
				style={{
					maskImage: url,
					WebkitMaskImage: url,
					maskSize: "contain",
					WebkitMaskSize: "contain",
					maskRepeat: "no-repeat",
					WebkitMaskRepeat: "no-repeat",
					maskPosition: "center",
					WebkitMaskPosition: "center",
				}}
			/>
		);
	}
	return (
		<img
			src={image.dataUrl}
			alt=""
			aria-hidden="true"
			draggable={false}
			data-plugin-icon="color"
			className={cn("object-contain", className)}
		/>
	);
}
