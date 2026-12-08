import { useStoreValue } from "@simplestack/store/react";
import { pluginScreenSeenId } from "../documentTable/navNewEntries";
import {
	NewEntryDot,
	newEntryLabelSuffix,
	useNavNewEntries,
} from "../documentTable/useNavNewEntries";
import { cn } from "../lib/utils";
import { PluginIcon } from "./PluginIcon";
import {
	activePluginScreenStore,
	closePluginScreen,
	openPluginScreen,
} from "./pluginScreenStore";
import { usePluginScreensState } from "./usePluginScreens";

/**
 * One entry per sidebar screen an enabled plugin contributes. Zero
 * plugin-specific code: titles come from the manifest. Renders nothing when no
 * plugin contributes a screen.
 */
export function PluginScreenNav({
	variant,
}: {
	variant: "list" | "rail" | "strip";
}) {
	const { screens, loaded } = usePluginScreensState();
	const active = useStoreValue(activePluginScreenStore);
	const newScreens = useNavNewEntries(
		"plugins",
		loaded
			? screens.map((entry) =>
					pluginScreenSeenId(entry.pluginId, entry.screen.id),
				)
			: null,
		active ? pluginScreenSeenId(active.pluginId, active.screenId) : null,
	);
	if (screens.length === 0) return null;
	return (
		<nav
			aria-label="Plugins"
			data-plugin-screen-nav
			className={cn(
				variant === "list" &&
					"flex flex-col gap-0.5 border-t border-border/60 [padding-block:0.5rem]",
				variant === "rail" &&
					"flex flex-col items-center gap-1 border-t border-border/60 [padding-block-start:0.5rem]",
				// Horizontal view strip: icon buttons in the same row as the views.
				variant === "strip" &&
					"flex shrink-0 items-center gap-1 border-s border-border/60 [padding-inline-start:0.25rem]",
			)}
		>
			{screens.map(({ pluginId, pluginName, screen, icon }) => {
				const isActive =
					active?.pluginId === pluginId && active.screenId === screen.id;
				const seenId = pluginScreenSeenId(pluginId, screen.id);
				const isNew = newScreens.isNew(seenId);
				return (
					<button
						key={`${pluginId}/${screen.id}`}
						type="button"
						aria-pressed={isActive}
						aria-label={`${screen.title} (${pluginName})${newEntryLabelSuffix(isNew)}`}
						title={screen.title}
						onClick={() => {
							newScreens.markSeen(seenId);
							if (isActive) closePluginScreen();
							else openPluginScreen({ pluginId, screenId: screen.id });
						}}
						className={cn(
							"relative flex items-center rounded-mdly-control text-start outline-hidden transition-[background-color,color] duration-150 ease-snappy focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 motion-reduce:transition-none",
							variant === "list"
								? "h-7 gap-2 px-2 text-[length:var(--font-size-sidebar)]"
								: "size-8 shrink-0 justify-center",
							isActive
								? "bg-selected text-selected-foreground"
								: "text-muted-foreground hover:bg-accent hover:text-foreground",
						)}
					>
						<PluginIcon icon={icon} />
						<NewEntryDot show={isNew} />
						{variant === "list" ? (
							<span className="min-w-0 truncate">{screen.title}</span>
						) : null}
					</button>
				);
			})}
		</nav>
	);
}
