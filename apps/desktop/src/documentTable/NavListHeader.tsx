import { Button } from "@hubble.md/ui";
import { useStoreValue } from "@simplestack/store/react";
import type { ReactNode } from "react";
import MingcuteAzSortAscendingLettersLine from "~icons/mingcute/az-sort-ascending-letters-line";
import MingcuteSortDescendingLine from "~icons/mingcute/sort-descending-line";
import { cn } from "../lib/utils";
import { PluginScreenNav } from "../plugins/PluginScreenNav";
import { showViewBarStore, workspacePathStore } from "../store/state";
import {
	documentTableViewStore,
	reorderSavedViews,
	setDocumentTableSort,
} from "./documentTableStore";
import { DEFAULT_NAV_VIEW_SORT } from "./documentTableView";
import { savedViewsStore } from "./documentViewsFileStore";
import { ListShapeMenu } from "./ListShapeMenu";
import { NavViewDots } from "./NavViewDots";
import { NavEntryIcon, navEntryLabel } from "./NavViewIcon";
import type { NavDensityTier } from "./navDensity";
import {
	describeNavViewSort,
	setNavViewSort,
	useNavViewSort,
} from "./navViewSort";
import { SavedViewNameInput } from "./SavedViewControls";
import { NewEntryDot, newEntryLabelSuffix } from "./useNavNewEntries";
import { useNavViewSwitcher } from "./useNavViewSwitcher";
import { useSavedViewMenus } from "./useSavedViewMenus";
import { dropIndicatorClass, useViewReorderDrag } from "./viewReorderDrag";

/**
 * The strip above the list, at every density tier. Home of the sort control
 * since it moved out of the sidebar, plus the view switcher: inline buttons
 * (recent / folder / tag) everywhere except Rail, where A12 collapses it to the
 * sidebar pager's dot-tab strip — search and Pinned are never dots. The sort
 * control edits the current view's own persisted sort.
 */
export function NavListHeader({
	navTier = "table",
	variant = "strip",
	hasUnsavedChanges = false,
	trailing,
	end,
	controls = true,
}: {
	navTier?: NavDensityTier;
	/**
	 * `tabs`: the wide table's top toolbar row — underlined tabs, a gold dot on
	 * the active tab while it has unsaved changes, and `trailing` (save controls).
	 */
	variant?: "strip" | "tabs";
	hasUnsavedChanges?: boolean;
	trailing?: ReactNode;
	/** Tabs variant: pushed to the row's far end, before the sort button. */
	end?: ReactNode;
	/**
	 * Strip variant: render the shape + sort buttons here. The narrow list
	 * passes false because its top row (search line) already carries them.
	 */
	controls?: boolean;
}) {
	const isTabs = variant === "tabs";
	const {
		activeKey,
		hidden,
		entries,
		inlineEntries,
		isEntryNew,
		selectEntry,
		selectInline,
		toggleHidden,
		onWheel,
	} = useNavViewSwitcher();
	const { openSavedViewMenu, renaming, menus } = useSavedViewMenus(entries);
	const inlineSavedIds = inlineEntries.flatMap((entry) =>
		entry.kind === "saved" ? [entry.id] : [],
	);
	const { dragId, dropBefore, itemProps } = useViewReorderDrag({
		axis: "x",
		savedIds: inlineSavedIds,
		onReorder: reorderSavedViews,
	});
	// The left view bar (Settings → Appearance) replaces the switcher here;
	// the strip keeps its sort. The wide table drops this row entirely then
	// (DocumentTable folds its controls into the toolbar row).
	const showViewBar = useStoreValue(showViewBarStore);
	const isRail = navTier === "rail";
	const showDots = isRail && entries.length > 1;
	// Nothing left to show: the view bar owns the switcher and the caller owns
	// the controls, so drop the empty row (menus still mount for renames).
	if (!isTabs && !controls && showViewBar && !renaming) return <>{menus}</>;

	return (
		<div
			data-nav-list-header
			data-variant={variant}
			className={cn(
				"flex shrink-0 items-center gap-1",
				isTabs ? "pb-1" : "justify-between pb-1.5",
			)}
		>
			{showViewBar ? (
				<span aria-hidden="true" />
			) : renaming ? (
				<SavedViewNameInput
					className="flex min-w-0 flex-1 flex-col"
					fill
					initialName={renaming.name}
					onCommit={renaming.commit}
					onCancel={renaming.cancel}
				/>
			) : showDots ? (
				<NavViewDots
					entries={entries}
					active={activeKey}
					onSelect={selectEntry}
					onToggleHidden={toggleHidden}
					onSavedViewMenu={openSavedViewMenu}
					onWheel={onWheel}
					onReorder={reorderSavedViews}
					isNew={isEntryNew}
				/>
			) : !isRail ? (
				<div
					data-nav-view-switcher
					data-reorder-root
					className={cn(
						"flex min-w-0 items-center overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
						isTabs ? "gap-0.5" : "gap-1",
					)}
					onWheel={onWheel}
				>
					{inlineEntries.map((entry) => {
						const isActive = activeKey === entry.key;
						const label = navEntryLabel(entry);
						const entryIsNew = isEntryNew(entry);
						const isHidden =
							entry.kind === "builtin" &&
							entry.view !== "recent" &&
							hidden.includes(entry.view);
						return (
							<button
								key={entry.key}
								type="button"
								data-nav-view-option={entry.key}
								{...(entry.kind === "saved" ? itemProps(entry.id) : {})}
								aria-pressed={isActive}
								aria-label={`${label} view${newEntryLabelSuffix(entryIsNew)}`}
								title={
									entry.kind === "saved"
										? `${label} — right-click to rename, change icon or delete`
										: entry.view === "recent"
											? "Recent view"
											: isHidden
												? `${label} view (hidden from Rail — select to restore)`
												: `${label} view — right-click to hide`
								}
								className={cn(
									isTabs
										? cn(
												"relative flex h-8 min-w-0 shrink-0 items-center gap-1 rounded-mdly-control px-3 text-[12px] outline-hidden transition-colors duration-150 ease-snappy focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 motion-reduce:transition-none",
												entry.kind === "saved" && "max-w-44",
												isActive
													? "bg-mdly-control font-semibold text-mdly-strong after:absolute after:inset-x-3.5 after:bottom-0.5 after:h-0.5 after:rounded-full after:bg-mdly-ink after:content-['']"
													: "text-muted-foreground hover:bg-mdly-control/60 hover:text-foreground",
												isHidden && !isActive && "opacity-50",
											)
										: "",
									!isTabs &&
										"flex h-8 min-w-0 items-center gap-1.5 rounded-mdly-control text-start text-[length:var(--font-size-sidebar)] outline-hidden transition-[background-color,color] duration-150 ease-snappy [padding-inline:var(--row-pad-inline)] hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 motion-reduce:transition-none",
									!isTabs && entry.kind === "saved" && "max-w-40",
									// Icon-only buttons keep their size and the strip scrolls instead;
									// only the active (labelled) one may shrink to truncate its label.
									!isTabs && !isActive && "shrink-0",
									// Active one may shrink to truncate, but its highlight never
									// gets narrower than a square icon button.
									!isTabs && isActive && "min-w-14",
									!isTabs &&
										(isActive
											? "bg-selected font-medium text-selected-foreground"
											: "text-muted-foreground hover:text-foreground"),
									!isTabs && isHidden && !isActive && "opacity-50",
									!isTabs && "relative",
									entry.kind === "saved" && dragId === entry.id && "opacity-50",
									entry.kind === "saved" &&
										dropIndicatorClass(
											"x",
											entry.id,
											inlineSavedIds,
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
									if (entry.kind === "saved") {
										openSavedViewMenu(entry.id, event.currentTarget);
									} else if (entry.view !== "recent") {
										toggleHidden(entry.view);
									}
								}}
							>
								<NavEntryIcon entry={entry} />
								<NewEntryDot show={entryIsNew} />
								<span
									className={cn(
										"min-w-0 truncate",
										// Narrow list: only the active view keeps its label, the rest
										// are icon-only (the aria-label and tooltip still name them).
										!isTabs && !isActive && "sr-only",
									)}
								>
									{label}
								</span>
								{isTabs && isActive && hasUnsavedChanges ? (
									<span
										data-unsaved-dot
										role="img"
										aria-label="Unsaved changes"
										title="Unsaved changes"
										className="size-1.5 shrink-0 rounded-full bg-mdly-ink"
									/>
								) : null}
							</button>
						);
					})}
					<PluginScreenNav variant="strip" />
				</div>
			) : null}
			{isTabs ? (
				<>
					{trailing}
					<span aria-hidden="true" className="min-w-2 flex-1" />
					{end}
				</>
			) : null}
			{menus}
			{isTabs || !controls ? null : <ListShapeMenu />}
			{controls ? <NavSortButton /> : null}
		</div>
	);
}

/**
 * Toggles the current view between its default (recent) sort and name A→Z.
 * A saved view owns its sort: the button shows and edits it, never the
 * built-in view's persisted sort underneath. Lives in the list header, or in
 * the table's toolbar row when the left view bar replaces that header.
 */
export function NavSortButton() {
	const workspacePath = useStoreValue(workspacePathStore) ?? null;
	const { activeView } = useNavViewSwitcher();
	const activeSavedViewId = useStoreValue(
		documentTableViewStore,
		(view) => view.activeSavedViewId,
	);
	const savedSort = useStoreValue(savedViewsStore, (all) =>
		workspacePath && activeSavedViewId
			? all[workspacePath]?.views.find((view) => view.id === activeSavedViewId)
					?.sort
			: undefined,
	);
	const navSort = useNavViewSort(activeView);
	const sort = savedSort ?? navSort;
	const isNameSort = sort.column === "name" && sort.direction === "asc";
	const sortNext = isNameSort ? "recent" : "name";

	const toggleSortMode = () => {
		const next = isNameSort
			? DEFAULT_NAV_VIEW_SORT
			: ({ column: "name", direction: "asc" } as const);
		if (savedSort) setDocumentTableSort(next);
		else setNavViewSort(workspacePath, activeView, next);
	};

	return (
		<Button
			variant="ghost"
			size="icon-xs"
			aria-label="Sort documents"
			aria-pressed={isNameSort}
			title={`Sorted by ${describeNavViewSort(sort)} — select to sort by ${sortNext}`}
			onClick={toggleSortMode}
		>
			{isNameSort ? (
				<MingcuteAzSortAscendingLettersLine
					aria-hidden="true"
					className="size-3.5"
				/>
			) : (
				<MingcuteSortDescendingLine aria-hidden="true" className="size-3.5" />
			)}
		</Button>
	);
}
