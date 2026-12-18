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
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "../components/ui/tooltip";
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
import {
	WINDOW_BAND_CHIP_CLASS,
	WINDOW_BAND_ROW_CLASS,
} from "../documentTable/windowChromeInset";
import { cn } from "../lib/utils";
import { viewerStore, workspaceStore } from "../store/state";
import { BAND_PILL_ATTR, tabBandInsets } from "./bandLayout";
import {
	activateTab,
	closeOtherTabs,
	closeTab,
	moveTab,
	moveTabStep,
	reopenClosedTab,
} from "./tabActions";
import { type Tab, tabPathLabel } from "./tabModel";
import { tabsEnabledStore, tabsStore } from "./tabStore";

/** Below this strip width tabs go compact: close button only on hover/current. */
const COMPACT_WIDTH = 520;
/** Same delay as the view bar tooltips (NavViewBar NAV_TOOLTIP_DELAY_MS). */
const TAB_TOOLTIP_DELAY_MS = 300;

type TabMenu = { tab: Tab; anchor: MenuAnchor; open: boolean };

/** Breathing room at the band's edges (--space-2). */
const BAND_GAP = 8;

/** Viewport x where the traffic lights end (electron/zoom.ts sets it on macOS). */
function trafficLightsEnd(): number {
	const raw = getComputedStyle(document.documentElement).getPropertyValue(
		"--hubble-traffic-light-inset",
	);
	return Number.parseFloat(raw) || 0;
}

/**
 * The tab strip: tab chips in the window's top band, on the ⋯ pill's row
 * (owner 2026-12-14), over the document pane only (MainPanel), never above the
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
	const stripRef = useRef<HTMLDivElement | null>(null);
	const scrollRef = useRef<HTMLDivElement | null>(null);
	const [insets, setInsets] = useState({ start: BAND_GAP, end: BAND_GAP });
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

	// Stay clear of the fixed ⋯ pill and the traffic lights at any window,
	// sidebar or list width, and whenever the pill grows (review/sync chips).
	useLayoutEffect(() => {
		const strip = stripRef.current;
		if (!strip || !visible) return;
		const pill = document.querySelector<HTMLElement>(`[${BAND_PILL_ATTR}]`);
		const measure = () => {
			// Measure the pane, not the strip: the strip's own end moves with the result.
			const box = (strip.parentElement ?? strip).getBoundingClientRect();
			const pillBox = pill?.getBoundingClientRect();
			const next = tabBandInsets({
				stripStart: box.left,
				stripEnd: box.right,
				lightsEnd: trafficLightsEnd(),
				pillStart: pillBox && pillBox.width > 0 ? pillBox.left : null,
				gap: BAND_GAP,
			});
			setInsets((cur) =>
				cur.start === next.start && cur.end === next.end ? cur : next,
			);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(strip);
		if (pill) observer.observe(pill);
		window.addEventListener("resize", measure);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", measure);
		};
	}, [visible]);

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
			ref={stripRef}
			// The band itself (windowChromeInset.ts): painted above the drag
			// strip, empty space drags the window, each tab chip is no-drag.
			className={cn("flex shrink-0 items-center gap-1", WINDOW_BAND_ROW_CLASS)}
			// The strip's BOX must end before the ⋯ pill, not just its tabs: it is a
			// drag region later in the DOM than the pill, so a full-width strip
			// overrode the pill's no-drag and ate its clicks (bug at 9a7e671).
			style={{ paddingInlineStart: insets.start, insetInlineEnd: insets.end }}
			data-tab-strip
		>
			<div
				ref={scrollRef}
				role="tablist"
				aria-label="Open notes"
				data-reorder-root
				// The scroll box clips on both axes: pad it past the chip shadow (0 2px 8px)
				// and pull it back with matching negative margins, so chips stay put.
				className="-mx-2 -my-3 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2 py-3 [scrollbar-width:none]"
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
					className="inline-flex size-6 shrink-0 items-center justify-center rounded-mdly-control text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20"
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
	const workspacePath = useStoreValue(workspaceStore, (w) => w.workspacePath);
	return (
		// No tooltip mid-drag (it would trail the dragged chip).
		<Tooltip disabled={dragging}>
			<TooltipTrigger
				delay={TAB_TOOLTIP_DELAY_MS}
				render={
					<div
						{...itemProps}
						role="tab"
						// Clickable inside the window's drag band.
						data-window-no-drag
						tabIndex={current ? 0 : -1}
						aria-selected={current}
						className={cn(
							// Same chip as the ⋯ pill (2rem, frosted). Shrinks to min-w-28 (7rem: a few
							// title characters + the ×), never below (owner 2026-12-14), then the row scrolls.
							"group/tab relative flex h-8 min-w-28 max-w-52 shrink cursor-default select-none items-center gap-1 ps-3 pe-1.5 text-[12px] outline-hidden transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 motion-reduce:transition-none",
							WINDOW_BAND_CHIP_CLASS,
							current
								? "bg-background font-medium text-foreground ring-1 ring-border"
								: "text-muted-foreground hover:bg-accent hover:text-foreground",
							compact && "ps-2",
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
									"absolute inset-0 inline-flex items-center justify-center rounded-full text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground",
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
				}
			/>
			<TooltipContent side="bottom">
				<div className="font-medium">
					{label}
					{index < 8 ? (
						<span className="ms-1 text-muted-foreground">⌘{index + 1}</span>
					) : null}
				</div>
				<div className="text-[10px] text-muted-foreground">
					{tabPathLabel(tab.path, workspacePath)}
				</div>
			</TooltipContent>
		</Tooltip>
	);
});
