import { useStoreValue } from "@simplestack/store/react";
import MingcutePlugin2Line from "~icons/mingcute/plugin-2-line";
import { cn } from "../lib/utils";
import {
	activePluginScreenStore,
	closePluginScreen,
	openPluginScreen,
} from "./pluginScreenStore";
import { usePluginScreens } from "./usePluginScreens";

/**
 * One entry per sidebar screen an enabled plugin contributes. Zero
 * plugin-specific code: titles come from the manifest. Renders nothing when no
 * plugin contributes a screen.
 */
export function PluginScreenNav({ variant }: { variant: "list" | "rail" }) {
	const screens = usePluginScreens();
	const active = useStoreValue(activePluginScreenStore);
	if (screens.length === 0) return null;
	return (
		<nav
			aria-label="Plugins"
			data-plugin-screen-nav
			className={cn(
				variant === "list"
					? "flex flex-col gap-0.5 border-t border-border/60 [padding-block:0.5rem]"
					: "flex flex-col items-center gap-1 border-t border-border/60 [padding-block-start:0.5rem]",
			)}
		>
			{screens.map(({ pluginId, pluginName, screen }) => {
				const isActive =
					active?.pluginId === pluginId && active.screenId === screen.id;
				return (
					<button
						key={`${pluginId}/${screen.id}`}
						type="button"
						aria-pressed={isActive}
						aria-label={`${screen.title} (${pluginName})`}
						title={screen.title}
						onClick={() =>
							isActive
								? closePluginScreen()
								: openPluginScreen({ pluginId, screenId: screen.id })
						}
						className={cn(
							"flex items-center rounded-mdly-control text-start outline-hidden transition-[background-color,color] duration-150 ease-snappy focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 motion-reduce:transition-none",
							variant === "list"
								? "h-7 gap-2 px-2 text-[length:var(--font-size-sidebar)]"
								: "size-8 justify-center",
							isActive
								? "bg-selected text-selected-foreground"
								: "text-muted-foreground hover:bg-accent hover:text-foreground",
						)}
					>
						<MingcutePlugin2Line
							className="size-4 shrink-0"
							aria-hidden="true"
						/>
						{variant === "list" ? (
							<span className="min-w-0 truncate">{screen.title}</span>
						) : null}
					</button>
				);
			})}
		</nav>
	);
}
