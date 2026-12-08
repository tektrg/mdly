import { useState } from "react";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "../components/ui/tooltip";
import { cn } from "../lib/utils";
import { PluginScreenNav } from "../plugins/PluginScreenNav";
import { reorderSavedViews } from "./documentTableStore";
import { NavEntryIcon, navEntryLabel } from "./NavViewIcon";
import { SavedViewNameInput } from "./SavedViewControls";
import { NewEntryDot, newEntryLabelSuffix } from "./useNavNewEntries";
import { useNavViewSwitcher } from "./useNavViewSwitcher";
import { useSavedViewMenus } from "./useSavedViewMenus";
import { dropIndicatorClass, useViewReorderDrag } from "./viewReorderDrag";
import { WINDOW_CHROME_INSET_CLASS } from "./windowChromeInset";

/** Short: icons carry no text, so the name should appear almost at once. */
const NAV_TOOLTIP_DELAY_MS = 300;

/**
 * Settings → Appearance "Show views as a left bar": every view (visible
 * built-ins, then saved views in file order) as an icon button down the
 * window's left edge, in every layout. Same entries, selection and right-click
 * behaviour as the list header's switcher, which hides while this is shown.
 * Saved views drag to reorder; built-ins keep their fixed order.
 */
export function NavViewBar() {
	// Every built-in shows (hidden ones dimmed): the bar replaces the strip, so
	// it must also be where a hidden view is restored (select it).
	const {
		activeKey,
		hidden,
		inlineEntries: entries,
		isEntryNew,
		selectEntry,
		selectInline,
		toggleHidden,
	} = useNavViewSwitcher();
	const { openSavedViewMenu, renaming, menus } = useSavedViewMenus(entries);
	const [renameAnchor, setRenameAnchor] = useState<DOMRect | null>(null);

	const savedIds = entries.flatMap((entry) =>
		entry.kind === "saved" ? [entry.id] : [],
	);
	const { dragId, dropBefore, itemProps } = useViewReorderDrag({
		axis: "y",
		savedIds,
		onReorder: reorderSavedViews,
	});

	return (
		<nav
			aria-label="Views"
			data-nav-view-bar
			data-reorder-root
			className={cn(
				"flex w-11 shrink-0 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-e border-border/60 bg-sidebar [padding-block-end:0.5rem]",
				WINDOW_CHROME_INSET_CLASS,
			)}
		>
			{entries.map((entry) => {
				const isActive = activeKey === entry.key;
				const label = navEntryLabel(entry);
				const entryIsNew = isEntryNew(entry);
				const saved = entry.kind === "saved" ? entry : null;
				const isHidden =
					entry.kind === "builtin" &&
					entry.view !== "recent" &&
					hidden.includes(entry.view);
				const tip = isHidden ? `${label} (hidden — click to restore)` : label;
				return (
					<Tooltip key={entry.key}>
						<TooltipTrigger
							delay={NAV_TOOLTIP_DELAY_MS}
							render={
								<button
									type="button"
									data-nav-view-bar-option={entry.key}
									aria-pressed={isActive}
									aria-label={`${label} view${newEntryLabelSuffix(entryIsNew)}`}
									{...(saved ? itemProps(saved.id) : {})}
									className={cn(
										"relative flex size-8 shrink-0 items-center justify-center rounded-mdly-control outline-hidden transition-[background-color,color] duration-150 ease-snappy focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 motion-reduce:transition-none",
										isActive
											? "bg-selected text-selected-foreground"
											: "text-muted-foreground hover:bg-accent hover:text-foreground",
										saved && dragId === saved.id && "opacity-50",
										isHidden && !isActive && "opacity-50",
										saved &&
											dropIndicatorClass(
												"y",
												saved.id,
												savedIds,
												dragId,
												dropBefore,
											),
									)}
									onClick={() =>
										entry.kind === "builtin"
											? selectInline(entry.view)
											: selectEntry(entry)
									}
									onContextMenu={(event) => {
										event.preventDefault();
										if (saved) {
											setRenameAnchor(
												event.currentTarget.getBoundingClientRect(),
											);
											openSavedViewMenu(saved.id, event.currentTarget);
										} else if (
											entry.kind === "builtin" &&
											entry.view !== "recent"
										) {
											toggleHidden(entry.view);
										}
									}}
								>
									<NavEntryIcon entry={entry} />
									<NewEntryDot show={entryIsNew} />
								</button>
							}
						/>
						<TooltipContent side="right">{tip}</TooltipContent>
					</Tooltip>
				);
			})}
			{renaming ? (
				// No room in a 44px bar: the name box floats beside the renamed icon.
				<div
					className="fixed z-50 w-56 rounded-mdly-control bg-popover p-1 shadow-overlay"
					style={{
						insetInlineStart: (renameAnchor?.right ?? 44) + 4,
						insetBlockStart: renameAnchor?.top ?? 48,
					}}
				>
					<SavedViewNameInput
						className="flex min-w-0 flex-col"
						fill
						initialName={renaming.name}
						onCommit={renaming.commit}
						onCancel={renaming.cancel}
					/>
				</div>
			) : null}
			<PluginScreenNav variant="rail" />
			{menus}
		</nav>
	);
}
