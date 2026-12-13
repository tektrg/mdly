// biome-ignore-all lint/a11y: the screen root is the one focus target; it drives keyboard selection for the list/board, rows are mouse targets
import { Button } from "@hubble.md/ui";
import { Input } from "@mdly/workspace-kit";
import { useStoreValue } from "@simplestack/store/react";
import {
	type KeyboardEvent,
	type ReactNode,
	useCallback,
	useDeferredValue,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import MingcuteArrowLeftLine from "~icons/mingcute/arrow-left-line";
import MingcuteLayoutGridLine from "~icons/mingcute/layout-grid-line";
import MingcuteSearchLine from "~icons/mingcute/search-line";
import { desktopApi } from "../desktopApi";
import type { PluginScreenEntry, PluginScreenRow } from "../desktopApi/types";
import { LIST_SHAPE_OPTIONS } from "../documentTable/ListShapeMenu";
import {
	clampPeekListWidth,
	type NavDensityMode,
	resolveNavDensity,
} from "../documentTable/navDensity";
import { PeekListDivider } from "../documentTable/PeekListDivider";
import { PEEK_LIST_DEFAULT_WIDTH } from "../documentTable/peekListWidth";
import {
	AnchoredPropertyMenu,
	type MenuAnchor,
	PropertyMenu,
	PropertyMenuItem,
	PropertyMenuLabel,
	pointerAnchor,
} from "../documentTable/properties/PropertyMenu";
import { useNavContainerWidth } from "../documentTable/useNavContainerWidth";
import { WINDOW_CHROME_INSET_CLASS } from "../documentTable/windowChromeInset";
import { PEEK_DOCUMENT_MIN_WIDTH } from "../lib/navLayout";
import { cn } from "../lib/utils";
import { loadPath } from "../store/actions";
import { openInNewTab } from "../tabs/tabActions";
import { PluginBoard } from "./PluginBoard";
import {
	type PluginDocumentPaneProps,
	PluginEditorPane,
} from "./PluginEditorPane";
import { PluginIcon } from "./PluginIcon";
import { PluginList } from "./PluginList";
import { PluginScreenDetail } from "./PluginScreenDetail";
import {
	type ScreenColumn,
	ScreenTable,
	type SortState,
} from "./pluginScreenEngine";
import {
	actionConfirmText,
	boardMove,
	buildBoardModel,
	buildListModel,
	childFilePath,
	childKey,
	type DisplayItem,
	displayItemKey,
	initialSort,
	lockedReason,
	previewPlan,
	reconcileSelection,
	stepDisplayItem,
	stepRow,
	withExpandedChildren,
} from "./pluginScreenModel";
import {
	activePluginScreenStore,
	closePluginScreen,
	openPluginScreen,
} from "./pluginScreenStore";
import {
	usePluginRowChildren,
	usePluginScreenData,
} from "./usePluginScreenData";
import { usePluginScreens } from "./usePluginScreens";

/** The main area while a plugin screen is open: finds the screen's manifest entry and shows the list or the drill-down. */
export function PluginScreen({
	documentPane,
}: {
	/** The document view's shared state (history/comments panels), so the editor beside the list is the real one. */
	documentPane: PluginDocumentPaneProps;
}) {
	const target = useStoreValue(activePluginScreenStore);
	const screens = usePluginScreens();
	if (!target) return null;
	const entry = screens.find(
		(s) => s.pluginId === target.pluginId && s.screen.id === target.screenId,
	);
	if (!entry) {
		return (
			<Notice
				text="This screen is not available. Its plugin may have been turned off."
				action={
					<Button size="sm" variant="outline" onClick={closePluginScreen}>
						Back to documents
					</Button>
				}
			/>
		);
	}
	const level =
		target.drillRowId != null && entry.screen.open ? "open" : "list";
	return (
		<ScreenLevel
			key={`${target.pluginId}/${target.screenId}/${level}/${target.drillRowId ?? ""}`}
			entry={entry}
			level={level}
			drillRowId={target.drillRowId ?? null}
			selectRowId={target.selectRowId ?? null}
			documentPane={documentPane}
		/>
	);
}

function Notice({ text, action }: { text: string; action?: ReactNode }) {
	return (
		<div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
			<p>{text}</p>
			{action}
		</div>
	);
}

/** Events from inside the editor (typing, its own shortcuts) or a text box never drive the list. */
function isForeignKeyTarget(target: EventTarget | null): boolean {
	const el = target as HTMLElement | null;
	if (!el || typeof el.closest !== "function") return false;
	return (
		el.tagName === "INPUT" ||
		el.tagName === "TEXTAREA" ||
		el.isContentEditable ||
		el.closest("[data-plugin-editor-pane]") !== null
	);
}

function ScreenLevel({
	entry,
	level,
	drillRowId,
	selectRowId,
	documentPane,
}: {
	entry: PluginScreenEntry;
	level: "list" | "open";
	drillRowId: string | null;
	selectRowId: string | null;
	documentPane: PluginDocumentPaneProps;
}) {
	const { pluginId, screen, icon } = entry;
	const spec = level === "open" && screen.open ? screen.open : screen.list;
	const columns = spec.columns as ScreenColumn[];
	// `view` shapes the list level only; a drill-down is always the plain table.
	const view = level === "list" ? entry.view : { type: "table" as const };
	const { state, reload } = usePluginScreenData(
		pluginId,
		screen.id,
		level,
		drillRowId,
	);
	const rows = state.status === "ready" ? state.rows : null;

	const table = useMemo(
		() => (rows ? new ScreenTable(rows, columns) : null),
		[rows, columns],
	);
	// The index is built in time slices after the first paint; a filter typed
	// meanwhile applies as soon as it is ready.
	const [indexedTable, setIndexedTable] = useState<ScreenTable | null>(null);
	useEffect(() => {
		if (!table) {
			setIndexedTable(null);
			return;
		}
		const signal = { aborted: false };
		void table.index(signal).then(() => {
			if (!signal.aborted) setIndexedTable(table);
		});
		return () => {
			signal.aborted = true;
		};
	}, [table]);
	const indexing = table !== null && indexedTable !== table;

	const [filter, setFilter] = useState("");
	const deferredFilter = useDeferredValue(filter);
	const [sort, setSort] = useState<SortState | null>(() => initialSort(view));
	// biome-ignore lint/correctness/useExhaustiveDependencies: indexedTable re-runs the query once indexing ends
	const order = useMemo(
		() => (table ? table.order(deferredFilter, sort) : new Uint32Array(0)),
		[table, indexedTable, deferredFilter, sort],
	);

	const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
	const toggleGroup = useCallback(
		(id: string) =>
			setCollapsed((prev) => {
				const next = new Set(prev);
				if (!next.delete(id)) next.add(id);
				return next;
			}),
		[],
	);

	const isBoard = view.type === "board" && view.boardBy !== undefined;
	const listModel = useMemo(
		() =>
			table
				? buildListModel(table.rows, columns, order, view.groupBy, collapsed)
				: { items: [], visibleRows: [] },
		[table, columns, order, view.groupBy, collapsed],
	);
	const lanes = useMemo(
		() =>
			table && isBoard && view.boardBy
				? buildBoardModel(table.rows, columns, order, view.boardBy)
				: [],
		[table, columns, order, isBoard, view.boardBy],
	);

	// Rows of a screen with an `open` level expand inline (table/list only, never the board).
	const expandable = level === "list" && screen.open !== undefined && !isBoard;
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
	const rowChildren = usePluginRowChildren(
		pluginId,
		screen.id,
		expanded,
		expandable,
	);
	const setRowExpanded = useCallback((id: string, open: boolean) => {
		setExpanded((prev) => {
			if (prev.has(id) === open) return prev;
			const next = new Set(prev);
			if (open) next.add(id);
			else next.delete(id);
			return next;
		});
	}, []);
	const toggleExpand = useCallback(
		(id: string) =>
			setExpanded((prev) => {
				const next = new Set(prev);
				if (!next.delete(id)) next.add(id);
				return next;
			}),
		[],
	);
	const displayItems = useMemo(
		() =>
			table && expandable
				? withExpandedChildren(
						listModel.items,
						table.rows,
						expanded,
						rowChildren.children,
					)
				: listModel.items,
		[table, expandable, listModel.items, expanded, rowChildren.children],
	);
	// A selected child: its parent's id + the child row (cleared when it leaves the list).
	const [selectedChild, setSelectedChild] = useState<{
		parentId: string;
		row: PluginScreenRow;
	} | null>(null);
	useEffect(() => {
		setSelectedChild((c) => {
			if (!c) return c;
			const load = rowChildren.children.get(c.parentId);
			if (!expanded.has(c.parentId) || load?.status !== "ready") return null;
			return (load.rows.find((r) => r.id === c.row.id) ?? null) ? c : null;
		});
	}, [expanded, rowChildren.children]);

	const [selectedId, setSelectedIdRaw] = useState<string | null>(selectRowId);
	const setSelectedId = useCallback((id: string | null) => {
		setSelectedChild(null);
		setSelectedIdRaw(id);
	}, []);
	const selectChild = useCallback((parentId: string, row: PluginScreenRow) => {
		setSelectedIdRaw(null);
		setSelectedChild({ parentId, row });
	}, []);
	// A reload that drops the selected row clears the selection (no ghost preview).
	useEffect(() => {
		setSelectedIdRaw((id) => reconcileSelection(id, rows));
	}, [rows]);
	const selectedRow = useMemo(
		() =>
			table && selectedId !== null
				? (table.rows.find((r) => r.id === selectedId) ?? null)
				: null,
		[table, selectedId],
	);
	const childPath = selectedChild ? childFilePath(selectedChild.row) : null;
	const previewRow: PluginScreenRow | null = selectedChild
		? { ...selectedChild.row, path: childPath ?? undefined }
		: selectedRow;
	const plan = previewPlan(
		level === "list" || selectedChild ? previewRow : null,
	);
	const editorOpen = plan.kind === "editor";

	// Shape: Auto follows the list's width beside an editor, else the full table.
	const [shape, setShape] = useState<NavDensityMode>(
		view.type === "list" ? "card" : "auto",
	);
	const splitRef = useRef<HTMLDivElement | null>(null);
	const listColRef = useRef<HTMLDivElement | null>(null);
	const { splitWidth, listWidth } = useNavContainerWidth(splitRef, listColRef);
	const [desiredListWidth, setDesiredListWidth] = useState(
		PEEK_LIST_DEFAULT_WIDTH,
	);
	const clamped = clampPeekListWidth({
		availableWidth:
			splitWidth > 0 ? splitWidth : desiredListWidth + PEEK_DOCUMENT_MIN_WIDTH,
		desiredWidth: desiredListWidth,
	}).listWidth;
	const previousTier = useRef<
		ReturnType<typeof resolveNavDensity>["tier"] | undefined
	>(undefined);
	const density = resolveNavDensity({
		width: editorOpen && listWidth > 0 ? listWidth : -1,
		previous: previousTier.current,
		mode: shape === "auto" && !editorOpen ? "table" : shape,
	});
	if (!density.locked && editorOpen && listWidth > 0)
		previousTier.current = density.tier;

	const scrollRef = useRef<HTMLDivElement | null>(null);
	const scrollToItemRef = useRef<((itemIndex: number) => void) | null>(null);
	const scrollToRow = useCallback(
		(rowIndex: number) => {
			const at = displayItems.findIndex(
				(i) => i.kind === "row" && i.rowIndex === rowIndex,
			);
			if (at >= 0) scrollToItemRef.current?.(at);
		},
		[displayItems],
	);

	// Back from a drill-down / a row link: bring the wanted row into view once rows exist.
	const scrolledTo = useRef<string | null>(null);
	useEffect(() => {
		if (!table || selectRowId === null || scrolledTo.current === selectRowId)
			return;
		const rowIndex = table.rows.findIndex((r) => r.id === selectRowId);
		if (rowIndex >= 0 && listModel.visibleRows.includes(rowIndex)) {
			scrolledTo.current = selectRowId;
			scrollToRow(rowIndex);
		}
	}, [table, listModel.visibleRows, selectRowId, scrollToRow]);

	const select = useCallback(
		(rowIndex: number | null) => {
			if (!table || rowIndex === null) return;
			const row = table.rows[rowIndex];
			if (!row) return;
			setSelectedId(row.id);
			if (isBoard) {
				requestAnimationFrame(() =>
					document
						.querySelector(
							`[data-plugin-board] [data-row-id="${CSS.escape(row.id)}"]`,
						)
						?.scrollIntoView({ block: "nearest", inline: "nearest" }),
				);
			} else scrollToRow(rowIndex);
		},
		[table, isBoard, scrollToRow, setSelectedId],
	);

	const openPath = useCallback(async (row: PluginScreenRow) => {
		if (typeof row.path !== "string") return;
		try {
			const result = await desktopApi.openPluginPath(row.path);
			if (result.opened === "editor") {
				// An explicit "open full size": loadPath leaves the plugin screen, then opens the note.
				await loadPath(result.path);
			} else if (result.opened === "none") {
				toast.error("That file is no longer there");
			}
		} catch {
			toast.error("Could not open the file");
		}
	}, []);

	const drillInto = useCallback(
		(id: string) =>
			openPluginScreen({
				pluginId,
				screenId: screen.id,
				drillRowId: id,
				selectRowId: id,
			}),
		[pluginId, screen.id],
	);

	const goToLink = useCallback(
		(link: { id: string; screen?: string }) => {
			openPluginScreen({
				pluginId,
				screenId: link.screen ?? screen.id,
				drillRowId: link.id,
				selectRowId: link.id,
			});
		},
		[pluginId, screen.id],
	);

	const activate = useCallback(
		(row: PluginScreenRow, openFile: boolean) => {
			const drills = level === "list" && screen.open !== undefined;
			if (drills && !openFile) drillInto(row.id);
			else if (typeof row.path === "string") void openPath(row);
		},
		[level, screen.open, drillInto, openPath],
	);

	// Tabs: ⌘-click (⌘⇧ = focused) and the row menu open a row's note in a new tab.
	const [rowTabMenu, setRowTabMenu] = useState<{
		path: string;
		anchor: MenuAnchor;
	} | null>(null);
	const rowAt = (target: EventTarget | null) => {
		const id = (target as HTMLElement | null)
			?.closest?.("[data-row-id]")
			?.getAttribute("data-row-id");
		const row = id ? table?.rows.find((r) => r.id === id) : undefined;
		return row && typeof row.path === "string" ? { path: row.path } : null;
	};
	const openRowInNewTab = useCallback(async (path: string, focus: boolean) => {
		try {
			const result = await desktopApi.openPluginPath(path);
			if (result.opened === "editor") openInNewTab(result.path, focus);
			else if (result.opened === "none")
				toast.error("That file is no longer there");
		} catch {
			toast.error("Could not open the file");
		}
	}, []);

	const activateChild = useCallback(
		(row: PluginScreenRow) => {
			const path = childFilePath(row);
			if (path) void openPath({ ...row, path });
		},
		[openPath],
	);

	const back = useCallback(() => {
		if (level === "open") {
			openPluginScreen({
				pluginId,
				screenId: screen.id,
				selectRowId: drillRowId,
			});
		} else closePluginScreen();
	}, [level, pluginId, screen.id, drillRowId]);

	const selectedRowIndex =
		table && selectedId !== null
			? table.rows.findIndex((r) => r.id === selectedId)
			: -1;

	const selectItemAt = (at: number | null) => {
		if (!table || at === null) return false;
		const item = displayItems[at] as DisplayItem | undefined;
		if (item?.kind === "row") select(item.rowIndex);
		else if (item?.kind === "child") {
			selectChild(item.parentId, item.row);
			scrollToItemRef.current?.(at);
		} else return false;
		return true;
	};

	/** Keys of the expandable list: arrows walk rows and children, Right/Left expand/collapse. */
	const onExpandableKey = (event: KeyboardEvent<HTMLDivElement>): boolean => {
		if (!table) return false;
		const key = selectedChild
			? childKey(selectedChild.parentId, selectedChild.row.id)
			: selectedId;
		const at =
			key === null
				? -1
				: displayItems.findIndex((i) => displayItemKey(i, table.rows) === key);
		const item = at >= 0 ? displayItems[at] : undefined;
		const move = (next: number | null) => {
			event.preventDefault();
			selectItemAt(next);
			return true;
		};
		switch (event.key) {
			case "ArrowDown":
				return move(stepDisplayItem(displayItems, at, "down"));
			case "ArrowUp":
				return move(stepDisplayItem(displayItems, at, "up"));
			case "Home":
				return move(stepDisplayItem(displayItems, at, "first"));
			case "End":
				return move(stepDisplayItem(displayItems, at, "last"));
			case "ArrowRight":
				if (item?.kind !== "row") return false;
				event.preventDefault();
				if (selectedId !== null && !expanded.has(selectedId))
					setRowExpanded(selectedId, true);
				else if (displayItems[at + 1]?.kind === "child") selectItemAt(at + 1);
				return true;
			case "ArrowLeft":
				if (item?.kind === "child") {
					event.preventDefault();
					select(item.parentRowIndex);
					return true;
				}
				if (item?.kind === "row" && selectedId !== null) {
					event.preventDefault();
					setRowExpanded(selectedId, false);
					return true;
				}
				return false;
			case "Enter":
				if (selectedChild) {
					event.preventDefault();
					activateChild(selectedChild.row);
					return true;
				}
				return false;
		}
		return false;
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (!table || isForeignKeyTarget(event.target)) return;
		if (expandable && onExpandableKey(event)) return;
		const current = selectedRowIndex >= 0 ? selectedRowIndex : null;
		const arrow = (next: number | null) => {
			if (next === null) return;
			event.preventDefault();
			select(next);
		};
		switch (event.key) {
			case "ArrowDown":
			case "ArrowUp":
			case "ArrowLeft":
			case "ArrowRight":
				if (isBoard) arrow(boardMove(lanes, current, event.key));
				else if (event.key === "ArrowDown")
					arrow(stepRow(listModel.visibleRows, current, "down"));
				else if (event.key === "ArrowUp")
					arrow(stepRow(listModel.visibleRows, current, "up"));
				break;
			case "Home":
				if (!isBoard) arrow(stepRow(listModel.visibleRows, current, "first"));
				break;
			case "End":
				if (!isBoard) arrow(stepRow(listModel.visibleRows, current, "last"));
				break;
			case "Enter":
				if (selectedRow) {
					event.preventDefault();
					activate(selectedRow, event.metaKey || event.ctrlKey);
				}
				break;
			case "Escape":
				event.preventDefault();
				back();
				break;
		}
	};

	const toggleSort = (key: string) =>
		setSort((s) =>
			s?.key !== key
				? { key, dir: "asc" }
				: s.dir === "asc"
					? { key, dir: "desc" }
					: null,
		);

	const title =
		level === "open"
			? ((state.status === "ready" ? state.title : undefined) ?? screen.title)
			: screen.title;
	const actions = spec.actions ?? [];
	const locked = lockedReason(selectedRow);

	const runAction = async (actionId: string) => {
		const action = actions.find((a) => a.id === actionId);
		if (!action || !selectedRow || lockedReason(selectedRow)) return;
		const ask = actionConfirmText(action);
		if (ask && !window.confirm(ask)) return;
		const outcome = await desktopApi.runPluginAction({
			pluginId,
			screenId: screen.id,
			level,
			actionId,
			ids: [selectedRow.id],
			openId: drillRowId ?? undefined,
		});
		if (outcome.message) {
			(outcome.ok ? toast.success : toast.error)(outcome.message);
		}
		reload();
	};

	const emptyText =
		state.status === "ready" && order.length === 0
			? filter && rows && rows.length > 0
				? "No items match this filter."
				: "Nothing here yet."
			: null;

	const listPane = isBoard ? (
		emptyText ? (
			<p className="m-0 p-4 text-sm text-muted-foreground">{emptyText}</p>
		) : table ? (
			<PluginBoard
				rows={table.rows}
				columns={columns}
				lanes={lanes}
				cardTitle={view.cardTitle}
				cardFields={view.cardFields}
				selectedId={selectedId}
				onSelect={setSelectedId}
				onActivate={activate}
				onLink={goToLink}
				compact={editorOpen}
			/>
		) : null
	) : table ? (
		<PluginList
			rows={table.rows}
			columns={columns}
			items={displayItems}
			expandable={expandable}
			expanded={expanded}
			onToggleExpand={toggleExpand}
			childColumns={(screen.open?.columns ?? []) as ScreenColumn[]}
			selectedChildKey={
				selectedChild
					? childKey(selectedChild.parentId, selectedChild.row.id)
					: null
			}
			onSelectChild={selectChild}
			onActivateChild={activateChild}
			onRetryChildren={rowChildren.retry}
			density={density}
			cardTitle={view.cardTitle}
			selectedId={selectedId}
			sort={sort}
			onToggleSort={toggleSort}
			onToggleGroup={toggleGroup}
			scrollRef={scrollRef}
			scrollToRowRef={scrollToItemRef}
			emptyText={emptyText}
			onSelect={setSelectedId}
			onActivate={activate}
			onLink={goToLink}
		/>
	) : null;

	return (
		<div
			className="flex h-full min-h-0 flex-1 flex-col outline-hidden"
			data-plugin-screen={`${pluginId}/${screen.id}`}
			tabIndex={0}
			onKeyDown={onKeyDown}
		>
			<header
				className={cn(
					"flex shrink-0 items-center gap-2 border-b border-border/60 [padding-block-end:0.5rem] [padding-inline:0.75rem]",
					WINDOW_CHROME_INSET_CLASS,
				)}
			>
				{level === "open" ? (
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label="Back"
						title="Back (Esc)"
						onClick={back}
					>
						<MingcuteArrowLeftLine />
					</Button>
				) : null}
				{level === "list" ? (
					<span className="text-muted-foreground">
						<PluginIcon icon={icon} />
					</span>
				) : null}
				<h2 className="min-w-0 truncate text-sm font-semibold">{title}</h2>
				<span className="text-[11px] text-muted-foreground" aria-live="polite">
					{state.status === "loading"
						? "Loading"
						: rows
							? order.length === rows.length
								? `${rows.length.toLocaleString()} items`
								: `${order.length.toLocaleString()} of ${rows.length.toLocaleString()}`
							: ""}
					{indexing && rows && rows.length > 0 ? " · indexing" : ""}
					{state.status === "ready" && state.refreshing ? " · updating" : ""}
				</span>
				{state.status === "ready" && state.refreshError ? (
					<button
						type="button"
						className="shrink-0 truncate text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
						title={state.refreshError}
						onClick={reload}
					>
						Couldn't refresh · Retry
					</button>
				) : null}
				<div className="relative ms-auto w-56">
					<MingcuteSearchLine
						aria-hidden="true"
						className="pointer-events-none absolute start-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground/70"
					/>
					<Input
						type="text"
						aria-label={`Filter ${screen.title}`}
						placeholder="Filter"
						value={filter}
						onChange={(event) => setFilter(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Escape" && filter) {
								event.preventDefault();
								event.stopPropagation();
								setFilter("");
							}
						}}
						className="h-7 w-full rounded-full bg-mdly-control ps-7 text-[length:var(--font-size-sidebar)]"
					/>
				</div>
				{isBoard ? null : (
					<PropertyMenu
						trigger={
							<MingcuteLayoutGridLine aria-hidden="true" className="size-3.5" />
						}
						triggerClassName="inline-flex size-6 shrink-0 items-center justify-center rounded-mdly-control text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20"
						triggerLabel={`Shape: ${LIST_SHAPE_OPTIONS.find((o) => o.mode === shape)?.label ?? "Auto"}`}
					>
						<PropertyMenuLabel>Shape</PropertyMenuLabel>
						{LIST_SHAPE_OPTIONS.map((option) => (
							<PropertyMenuItem
								key={option.mode}
								checked={option.mode === shape}
								onClick={() => setShape(option.mode)}
							>
								{option.label}
							</PropertyMenuItem>
						))}
					</PropertyMenu>
				)}
				{actions.map((action) => (
					<Button
						key={action.id}
						size="sm"
						variant={action.destructive ? "destructive" : "outline"}
						disabled={!selectedRow || locked !== null}
						title={locked ? `Locked: ${locked}` : undefined}
						onClick={() => void runAction(action.id)}
					>
						{action.title}
					</Button>
				))}
				<Button
					size="sm"
					variant="ghost"
					onClick={() => {
						rowChildren.reset();
						reload();
					}}
				>
					Refresh
				</Button>
			</header>

			{state.status === "error" ? (
				<Notice
					text={state.error}
					action={
						<Button size="sm" variant="outline" onClick={reload}>
							Try again
						</Button>
					}
				/>
			) : (
				<div
					ref={splitRef}
					data-peek-split={editorOpen ? "" : undefined}
					className="flex min-h-0 flex-1 overflow-hidden"
				>
					<div
						ref={listColRef}
						className="flex min-h-0 min-w-0 flex-col"
						style={
							editorOpen
								? { inlineSize: clamped, flex: "none" }
								: { flex: "1 1 0%" }
						}
						onClickCapture={(event) => {
							if (!event.metaKey || event.altKey) return;
							const row = rowAt(event.target);
							if (!row) return;
							event.stopPropagation();
							void openRowInNewTab(row.path, event.shiftKey);
						}}
						onContextMenu={(event) => {
							const row = rowAt(event.target);
							if (!row) return;
							event.preventDefault();
							setRowTabMenu({
								path: row.path,
								anchor: pointerAnchor(event.clientX, event.clientY),
							});
						}}
					>
						{listPane}
						<AnchoredPropertyMenu
							anchor={rowTabMenu?.anchor ?? null}
							open={rowTabMenu !== null}
							label="Row actions"
							align="start"
							onClose={() => setRowTabMenu(null)}
						>
							{rowTabMenu ? (
								<>
									<PropertyMenuItem
										onClick={() =>
											void openPath({
												id: "",
												path: rowTabMenu.path,
											} as PluginScreenRow)
										}
									>
										Open
									</PropertyMenuItem>
									<PropertyMenuItem
										onClick={() => void openRowInNewTab(rowTabMenu.path, false)}
										hint="⌘-click"
									>
										Open in New Tab
									</PropertyMenuItem>
								</>
							) : null}
						</AnchoredPropertyMenu>
					</div>
					{plan.kind === "editor" && previewRow ? (
						<>
							<PeekListDivider
								splitRef={splitRef}
								listWidth={clamped}
								onResize={setDesiredListWidth}
							/>
							<PluginEditorPane
								path={plan.path}
								detail={
									typeof previewRow.detail === "string"
										? previewRow.detail
										: undefined
								}
								pane={documentPane}
							/>
						</>
					) : selectedChild ? (
						<PluginScreenDetail
							row={previewRow ?? selectedChild.row}
							columns={(screen.open?.columns ?? []) as ScreenColumn[]}
							locked={lockedReason(selectedChild.row)}
							filePath={plan.kind === "file" ? plan.path : null}
							onOpenPath={openPath}
							canDrill={false}
							onDrill={drillInto}
						/>
					) : selectedRow ? (
						<PluginScreenDetail
							row={selectedRow}
							columns={columns}
							cardTitle={view.cardTitle}
							locked={locked}
							filePath={plan.kind === "file" ? plan.path : null}
							onOpenPath={openPath}
							canDrill={level === "list" && screen.open !== undefined}
							onDrill={drillInto}
						/>
					) : null}
				</div>
			)}
		</div>
	);
}
