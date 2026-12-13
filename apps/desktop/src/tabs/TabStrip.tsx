import { useShallow, useStoreValue } from "@simplestack/store/react";
import {
	memo,
	type MouseEvent as ReactMouseEvent,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import MingcuteCloseLine from "~icons/mingcute/close-line";
import MingcuteDownLine from "~icons/mingcute/down-line";
import {
	AnchoredPropertyMenu,
	type MenuAnchor,
	PropertyMenuItem,
	pointerAnchor,
} from "../documentTable/properties/PropertyMenu";
import {
	dropIndicatorClass,
	useViewReorderDrag,
} from "../documentTable/viewReorderDrag";
import { WINDOW_CHROME_INSET_CLASS } from "../documentTable/windowChromeInset";
import { cn } from "../lib/utils";
import { viewerStore } from "../store/state";
import {
	activateTab,
	closeOtherTabs,
	closeTab,
	moveTab,
	moveTabStep,
	reopenClosedTab,
} from "./tabActions";
import type { Tab } from "./tabModel";
import { tabsEnabledStore, tabsStore } from "./tabStore";

/** Below this strip width tabs go compact: close button only on hover/current. */
const COMPACT_WIDTH = 520;

type TabMenu = { tab: Tab; anchor: MenuAnchor; open: boolean };

/**
 * The tab strip: top of the document pane only (MainPanel), never above the
 * list column; hidden with no note pane (Inbox, plugin screens, the table) while
 * tabs stay in state. Shown once a note is open.
 * Drag to reorder; twins: ⌃⇧←/→ and the tab menu's Move Left/Right.
 */
export function TabStrip() {
	const enabled = useStoreValue(tabsEnabledStore);
	const { tabs, activeId, closedCount } = useStoreValue(
		tabsStore,
		useShallow((s) => ({
			tabs: s.tabs,
			activeId: s.activeId,
			closedCount: s.closed.length,
		})),
	);
	const { requestedPath, dirty } = useStoreValue(
		viewerStore,
		useShallow((d) => ({
			requestedPath: d.requestedPath,
			dirty: d.status === "ready" && d.content !== d.diskContent,
		})),
	);
	const scrollRef = useRef<HTMLDivElement | null>(null);
	const [compact, setCompact] = useState(false);
	const [overflowing, setOverflowing] = useState(false);
	const [menu, setMenu] = useState<TabMenu | null>(null);
	const [listMenu, setListMenu] = useState<MenuAnchor | null>(null);
	const ids = tabs.map((t) => t.id);
	const { dragId, dropBefore, itemProps } = useViewReorderDrag({
		axis: "x",
		savedIds: ids,
		onReorder: moveTab,
	});
	// Always shown once a note is open (owner 2026-12-12): one tab is still a tab, so tabs are discoverable.
	const visible = enabled && tabs.length > 0;

	// biome-ignore lint/correctness/useExhaustiveDependencies: tab count changes the scroll width without resizing the strip, so it re-measures.
	useLayoutEffect(() => {
		const el = scrollRef.current;
		if (!el || !visible) return;
		const measure = () => {
			setCompact(el.clientWidth < COMPACT_WIDTH);
			setOverflowing(el.scrollWidth > el.clientWidth + 1);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, [visible, tabs.length]);

	// Keep the current tab in view (⌃Tab through a long strip).
	useEffect(() => {
		if (!visible || !activeId) return;
		scrollRef.current
			?.querySelector<HTMLElement>(
				`[data-reorder-id="${CSS.escape(activeId)}"]`,
			)
			?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [visible, activeId]);

	if (!visible) return null;
	// A tab looks current only while its note is on screen (the list can be showing).
	const shownId =
		requestedPath !== null
			? (tabs.find((t) => t.path === requestedPath)?.id ?? null)
			: null;

	return (
		<div
			// The window's top band is the drag strip + traffic lights: a strip
			// painted there loses every click to window dragging. Sit below it,
			// the same rule every other top header follows (windowChromeInset.ts).
			className={cn(
				"flex shrink-0 items-end gap-1 border-b border-border/60 px-2 [min-block-size:2.25rem]",
				WINDOW_CHROME_INSET_CLASS,
			)}
			data-tab-strip
			data-window-no-drag
		>
			<div
				ref={scrollRef}
				role="tablist"
				aria-label="Open notes"
				data-reorder-root
				className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto [scrollbar-width:none]"
			>
				{tabs.map((tab, index) => (
					<TabButton
						key={tab.id}
						tab={tab}
						index={index}
						current={tab.id === shownId}
						dirty={dirty && tab.id === shownId}
						compact={compact}
						dragging={dragId === tab.id}
						dropClass={dropIndicatorClass("x", tab.id, ids, dragId, dropBefore)}
						itemProps={itemProps(tab.id)}
						onMenu={(event) => {
							event.preventDefault();
							setMenu({
								tab,
								anchor: pointerAnchor(event.clientX, event.clientY),
								open: true,
							});
						}}
					/>
				))}
			</div>
			{overflowing ? (
				<button
					type="button"
					aria-label="All tabs"
					title="All tabs"
					className="mb-1 inline-flex size-6 shrink-0 items-center justify-center rounded-mdly-control text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20"
					onClick={(event) => setListMenu(event.currentTarget)}
				>
					<MingcuteDownLine aria-hidden="true" className="size-3.5" />
				</button>
			) : null}
			<AnchoredPropertyMenu
				anchor={listMenu}
				open={listMenu !== null}
				label="All tabs"
				onClose={() => setListMenu(null)}
			>
				{tabs.map((tab, index) => (
					<PropertyMenuItem
						key={tab.id}
						checked={tab.id === shownId}
						hint={index < 8 ? `⌘${index + 1}` : undefined}
						onClick={() => activateTab(tab.id)}
					>
						{tab.title}
					</PropertyMenuItem>
				))}
			</AnchoredPropertyMenu>
			<AnchoredPropertyMenu
				anchor={menu?.anchor ?? null}
				open={menu?.open ?? false}
				label={menu ? `Tab ${menu.tab.title}` : "Tab"}
				align="start"
				onClose={() =>
					setMenu((current) => (current ? { ...current, open: false } : null))
				}
			>
				{menu ? (
					<>
						<PropertyMenuItem onClick={() => closeTab(menu.tab.id)} hint="⌘W">
							Close Tab
						</PropertyMenuItem>
						<PropertyMenuItem onClick={() => closeOtherTabs(menu.tab.id)}>
							Close Other Tabs
						</PropertyMenuItem>
						<PropertyMenuItem
							disabled={ids[0] === menu.tab.id}
							onClick={() => moveTabStep(menu.tab.id, -1)}
							hint="⌃⇧←"
						>
							Move Tab Left
						</PropertyMenuItem>
						<PropertyMenuItem
							disabled={ids[ids.length - 1] === menu.tab.id}
							onClick={() => moveTabStep(menu.tab.id, 1)}
							hint="⌃⇧→"
						>
							Move Tab Right
						</PropertyMenuItem>
						<PropertyMenuItem
							disabled={closedCount === 0}
							onClick={reopenClosedTab}
							hint="⌘⇧T"
						>
							Reopen Closed Tab
						</PropertyMenuItem>
					</>
				) : null}
			</AnchoredPropertyMenu>
		</div>
	);
}

const TabButton = memo(function TabButton({
	tab,
	index,
	current,
	dirty,
	compact,
	dragging,
	dropClass,
	itemProps,
	onMenu,
}: {
	tab: Tab;
	index: number;
	current: boolean;
	dirty: boolean;
	compact: boolean;
	dragging: boolean;
	dropClass: string;
	itemProps: ReturnType<ReturnType<typeof useViewReorderDrag>["itemProps"]>;
	onMenu: (event: ReactMouseEvent<HTMLElement>) => void;
}) {
	const label = tab.deleted ? `${tab.title} (deleted)` : tab.title;
	return (
		<div
			{...itemProps}
			role="tab"
			tabIndex={current ? 0 : -1}
			aria-selected={current}
			title={`${label}${index < 8 ? ` (⌘${index + 1})` : ""}\n${tab.path}`}
			className={cn(
				"group/tab relative flex h-7 min-w-16 max-w-52 flex-1 basis-40 cursor-default select-none items-center gap-1 rounded-t-mdly-control ps-3 pe-1 text-[12px] outline-hidden transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 motion-reduce:transition-none",
				current
					? "bg-background text-foreground shadow-[0_1px_0_var(--background)]"
					: "text-muted-foreground hover:bg-accent hover:text-foreground",
				compact && "min-w-12 ps-2",
				dragging && "opacity-60",
				dropClass,
			)}
			onClick={() => activateTab(tab.id)}
			onKeyDown={(event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					activateTab(tab.id);
				}
			}}
			onAuxClick={(event) => {
				if (event.button !== 1) return;
				event.preventDefault();
				closeTab(tab.id);
			}}
			onMouseDown={(event) => {
				// Middle-click must not start Chromium's autoscroll.
				if (event.button === 1) event.preventDefault();
			}}
			onContextMenu={onMenu}
		>
			<span
				className={cn(
					"min-w-0 flex-1 truncate",
					tab.deleted && "line-through decoration-muted-foreground/60",
				)}
			>
				{tab.title}
			</span>
			<span className="relative inline-flex size-5 shrink-0 items-center justify-center">
				{dirty ? (
					<span
						role="img"
						aria-label="Unsaved changes"
						className="size-1.5 rounded-full bg-current group-hover/tab:hidden"
					/>
				) : null}
				<button
					type="button"
					aria-label={`Close ${tab.title}`}
					title="Close Tab (⌘W)"
					tabIndex={-1}
					className={cn(
						"absolute inset-0 inline-flex items-center justify-center rounded-mdly-control text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground",
						// Chrome on intent: the × shows on the current tab and on hover.
						dirty
							? "hidden group-hover/tab:inline-flex"
							: current && !compact
								? "opacity-100"
								: "opacity-0 group-hover/tab:opacity-100",
					)}
					onPointerDown={(event) => event.stopPropagation()}
					onClick={(event) => {
						event.stopPropagation();
						closeTab(tab.id);
					}}
				>
					<MingcuteCloseLine aria-hidden="true" className="size-3" />
				</button>
			</span>
		</div>
	);
});
