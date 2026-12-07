// biome-ignore-all lint/a11y: custom virtualized grid; one focus target (the container) drives keyboard selection, rows are mouse targets
import { Button } from "@hubble.md/ui";
import { Input } from "@mdly/workspace-kit";
import { useStoreValue } from "@simplestack/store/react";
import {
	type KeyboardEvent,
	memo,
	useCallback,
	useDeferredValue,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import MingcuteArrowDownLine from "~icons/mingcute/arrow-down-line";
import MingcuteArrowLeftLine from "~icons/mingcute/arrow-left-line";
import MingcuteArrowUpLine from "~icons/mingcute/arrow-up-line";
import MingcuteSearchLine from "~icons/mingcute/search-line";
import { desktopApi } from "../desktopApi";
import type { PluginScreenEntry, PluginScreenRow } from "../desktopApi/types";
import { cn } from "../lib/utils";
import { loadPath } from "../store/actions";
import { PluginIcon } from "./PluginIcon";
import {
	cellText,
	type ScreenColumn,
	ScreenTable,
	type SortState,
} from "./pluginScreenEngine";
import {
	activePluginScreenStore,
	closePluginScreen,
	openPluginScreen,
} from "./pluginScreenStore";
import { usePluginScreenData } from "./usePluginScreenData";
import { usePluginScreens } from "./usePluginScreens";

const ROW_HEIGHT = 28;
const OVERSCAN = 8;

/** The main area while a plugin screen is open: finds the screen's manifest entry and shows the list or the drill-down. */
export function PluginScreen() {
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
		/>
	);
}

function Notice({ text, action }: { text: string; action?: React.ReactNode }) {
	return (
		<div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
			<p>{text}</p>
			{action}
		</div>
	);
}

function columnTrack(column: ScreenColumn, index: number): string {
	if (column.type === "number" || column.type === "bytes") return "5.5rem";
	if (column.type === "date") return "7.5rem";
	if (column.type === "badge") return "6.5rem";
	return index === 0 ? "minmax(10rem, 2fr)" : "minmax(7rem, 1fr)";
}

function ScreenLevel({
	entry,
	level,
	drillRowId,
	selectRowId,
}: {
	entry: PluginScreenEntry;
	level: "list" | "open";
	drillRowId: string | null;
	selectRowId: string | null;
}) {
	const { pluginId, screen, icon } = entry;
	const spec = level === "open" && screen.open ? screen.open : screen.list;
	const columns = spec.columns as ScreenColumn[];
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
	const [sort, setSort] = useState<SortState | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: indexedTable re-runs the query once indexing ends
	const order = useMemo(
		() => (table ? table.order(deferredFilter, sort) : new Uint32Array(0)),
		[table, indexedTable, deferredFilter, sort],
	);

	const [selectedId, setSelectedId] = useState<string | null>(selectRowId);
	const selectedRow = useMemo(
		() =>
			table && selectedId !== null
				? (table.rows.find((r) => r.id === selectedId) ?? null)
				: null,
		[table, selectedId],
	);

	const scrollRef = useRef<HTMLDivElement | null>(null);
	const [viewport, setViewport] = useState({ top: 0, height: 480 });
	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		const measure = () =>
			setViewport((v) => ({ ...v, height: el.clientHeight || v.height }));
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	const scrollToIndex = useCallback((position: number) => {
		const el = scrollRef.current;
		if (!el) return;
		const top = position * ROW_HEIGHT;
		if (top < el.scrollTop) el.scrollTop = top;
		else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) {
			el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
		}
	}, []);

	// Back from a drill-down / a row link: bring the wanted row into view once rows exist.
	const scrolledTo = useRef<string | null>(null);
	useEffect(() => {
		if (!table || selectRowId === null || scrolledTo.current === selectRowId)
			return;
		const position = order.findIndex((i) => table.rows[i]?.id === selectRowId);
		if (position >= 0) {
			scrolledTo.current = selectRowId;
			scrollToIndex(position);
		}
	}, [table, order, selectRowId, scrollToIndex]);

	const openPath = useCallback(async (row: PluginScreenRow) => {
		if (typeof row.path !== "string") return;
		try {
			const result = await desktopApi.openPluginPath(row.path);
			if (result.opened === "editor") {
				// loadPath leaves the plugin screen (it closes it), then opens the note.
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
			const targetScreen = link.screen ?? screen.id;
			openPluginScreen({
				pluginId,
				screenId: targetScreen,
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

	const back = useCallback(() => {
		if (level === "open") {
			openPluginScreen({
				pluginId,
				screenId: screen.id,
				selectRowId: drillRowId,
			});
		} else closePluginScreen();
	}, [level, pluginId, screen.id, drillRowId]);

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (!table) return;
		if ((event.target as HTMLElement).tagName === "INPUT") return;
		const current = selectedId
			? order.findIndex((i) => table.rows[i]?.id === selectedId)
			: -1;
		const move = (next: number) => {
			const clamped = Math.max(0, Math.min(order.length - 1, next));
			const row = table.rows[order[clamped] as number];
			if (!row) return;
			event.preventDefault();
			setSelectedId(row.id);
			scrollToIndex(clamped);
		};
		switch (event.key) {
			case "ArrowDown":
				move(current + 1);
				break;
			case "ArrowUp":
				move(current < 0 ? 0 : current - 1);
				break;
			case "Home":
				move(0);
				break;
			case "End":
				move(order.length - 1);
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

	const gridTemplate = columns.map(columnTrack).join(" ");
	const first = Math.max(0, Math.floor(viewport.top / ROW_HEIGHT) - OVERSCAN);
	const last = Math.min(
		order.length,
		Math.ceil((viewport.top + viewport.height) / ROW_HEIGHT) + OVERSCAN,
	);
	const title =
		level === "open"
			? ((state.status === "ready" ? state.title : undefined) ?? screen.title)
			: screen.title;
	const actions = spec.actions ?? [];

	const runAction = async (actionId: string) => {
		const action = actions.find((a) => a.id === actionId);
		if (!action || !selectedRow) return;
		if (action.confirm && !window.confirm(action.confirm)) return;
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

	return (
		<div
			className="flex h-full min-h-0 flex-1 flex-col outline-hidden"
			data-plugin-screen={`${pluginId}/${screen.id}`}
			tabIndex={0}
			onKeyDown={onKeyDown}
		>
			<header className="flex shrink-0 items-center gap-2 border-b border-border/60 [padding-block:0.5rem] [padding-inline:0.75rem]">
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
				</span>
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
				{actions.map((action) => (
					<Button
						key={action.id}
						size="sm"
						variant={action.destructive ? "destructive" : "outline"}
						disabled={!selectedRow}
						onClick={() => void runAction(action.id)}
					>
						{action.title}
					</Button>
				))}
				<Button size="sm" variant="ghost" onClick={reload}>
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
				<div className="flex min-h-0 flex-1">
					<div className="flex min-h-0 min-w-0 flex-1 flex-col">
						<div
							role="row"
							className="grid shrink-0 border-b border-border/60 text-[11px] font-medium text-muted-foreground [padding-inline:0.75rem]"
							style={{ gridTemplateColumns: gridTemplate }}
						>
							{columns.map((column) => {
								const active = sort?.key === column.key;
								return (
									<button
										key={column.key}
										type="button"
										role="columnheader"
										aria-sort={
											active
												? sort?.dir === "asc"
													? "ascending"
													: "descending"
												: "none"
										}
										onClick={() => toggleSort(column.key)}
										className={cn(
											"flex h-7 min-w-0 items-center gap-1 text-start outline-hidden hover:text-foreground focus-visible:text-foreground",
											(column.type === "number" || column.type === "bytes") &&
												"justify-end",
										)}
									>
										<span className="truncate">{column.title}</span>
										{active ? (
											sort?.dir === "asc" ? (
												<MingcuteArrowUpLine className="size-3 shrink-0" />
											) : (
												<MingcuteArrowDownLine className="size-3 shrink-0" />
											)
										) : null}
									</button>
								);
							})}
						</div>
						<div
							ref={scrollRef}
							className="min-h-0 flex-1 overflow-y-auto"
							onScroll={(event) => {
								const top = event.currentTarget.scrollTop;
								setViewport((v) => (v.top === top ? v : { ...v, top }));
							}}
						>
							{state.status === "ready" && order.length === 0 ? (
								<p className="p-4 text-sm text-muted-foreground">
									{filter && rows && rows.length > 0
										? "No items match this filter."
										: "Nothing here yet."}
								</p>
							) : (
								<div
									style={{
										height: order.length * ROW_HEIGHT,
										position: "relative",
									}}
								>
									{table
										? Array.from({ length: last - first }, (_, k) => {
												const position = first + k;
												const row = table.rows[order[position] as number];
												if (!row) return null;
												return (
													<ScreenRowView
														key={row.id}
														row={row}
														columns={columns}
														gridTemplate={gridTemplate}
														top={position * ROW_HEIGHT}
														selected={row.id === selectedId}
														onSelect={setSelectedId}
														onActivate={activate}
														onLink={goToLink}
													/>
												);
											})
										: null}
								</div>
							)}
						</div>
					</div>
					{selectedRow ? (
						<ScreenDetail
							row={selectedRow}
							columns={columns}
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

const ScreenRowView = memo(function ScreenRowView({
	row,
	columns,
	gridTemplate,
	top,
	selected,
	onSelect,
	onActivate,
	onLink,
}: {
	row: PluginScreenRow;
	columns: ScreenColumn[];
	gridTemplate: string;
	top: number;
	selected: boolean;
	onSelect: (id: string) => void;
	onActivate: (row: PluginScreenRow, openFile: boolean) => void;
	onLink: (link: { id: string; screen?: string }) => void;
}) {
	return (
		<div
			role="row"
			aria-selected={selected}
			data-row-id={row.id}
			onClick={() => onSelect(row.id)}
			onDoubleClick={() => onActivate(row, false)}
			className={cn(
				"absolute inset-x-0 grid items-center text-[length:var(--font-size-sidebar)] [padding-inline:0.75rem]",
				selected
					? "bg-selected text-selected-foreground"
					: "text-foreground hover:bg-accent",
			)}
			style={{ top, height: ROW_HEIGHT, gridTemplateColumns: gridTemplate }}
		>
			{columns.map((column) => (
				<ScreenCell
					key={column.key}
					column={column}
					value={row[column.key]}
					onLink={onLink}
				/>
			))}
		</div>
	);
});

type LinkValue = { label: string; id: string; screen?: string };

function asLinks(value: unknown, type?: string): LinkValue[] {
	const list = type === "links" && Array.isArray(value) ? value : [value];
	return list.filter(
		(v): v is LinkValue =>
			typeof v === "object" &&
			v !== null &&
			typeof (v as LinkValue).label === "string" &&
			typeof (v as LinkValue).id === "string",
	);
}

function ScreenCell({
	column,
	value,
	onLink,
}: {
	column: ScreenColumn;
	value: unknown;
	onLink: (link: { id: string; screen?: string }) => void;
}) {
	const numeric = column.type === "number" || column.type === "bytes";
	if (column.type === "link" || column.type === "links") {
		return (
			<span className="flex min-w-0 gap-1 truncate pe-2">
				{asLinks(value, column.type).map((link, i) => (
					<button
						key={`${link.id}-${i}`}
						type="button"
						className="truncate text-start text-primary underline-offset-2 hover:underline"
						onClick={(event) => {
							event.stopPropagation();
							onLink(link);
						}}
						onDoubleClick={(event) => event.stopPropagation()}
					>
						{link.label}
					</button>
				))}
			</span>
		);
	}
	const text = cellText(value, column.type);
	if (column.type === "badge") {
		return text ? (
			<span className="w-fit max-w-full truncate rounded-mdly-control bg-muted [padding-inline:0.375rem] text-[10px] text-muted-foreground">
				{text}
			</span>
		) : (
			<span />
		);
	}
	return (
		<span
			className={cn(
				"min-w-0 truncate pe-2",
				numeric && "text-end tabular-nums",
			)}
			title={text || undefined}
		>
			{text}
		</span>
	);
}

function ScreenDetail({
	row,
	columns,
	onOpenPath,
	canDrill,
	onDrill,
}: {
	row: PluginScreenRow;
	columns: ScreenColumn[];
	onOpenPath: (row: PluginScreenRow) => void;
	canDrill: boolean;
	onDrill: (id: string) => void;
}) {
	const headingColumn =
		columns.find((c) => !c.type || c.type === "text") ??
		(columns[0] as ScreenColumn);
	const heading =
		cellText(row[headingColumn.key], headingColumn.type) || row.id;
	const hasPath = typeof row.path === "string";
	return (
		<aside
			aria-label="Details"
			className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto border-s border-border/60 [padding:0.75rem]"
		>
			<h3 className="break-words text-sm font-semibold">{heading}</h3>
			<dl className="flex flex-col gap-1.5 text-[11px]">
				{columns
					.filter((c) => c.key !== headingColumn.key)
					.map((column) => {
						const text = cellText(row[column.key], column.type);
						if (!text) return null;
						return (
							<div key={column.key} className="flex flex-col">
								<dt className="text-muted-foreground">{column.title}</dt>
								<dd className="break-words text-foreground">{text}</dd>
							</div>
						);
					})}
			</dl>
			{typeof row.detail === "string" && row.detail ? (
				<pre className="whitespace-pre-wrap break-words font-sans text-[11px] leading-4 text-foreground">
					{row.detail}
				</pre>
			) : null}
			<div className="flex flex-wrap gap-2">
				{canDrill ? (
					<Button size="sm" variant="outline" onClick={() => onDrill(row.id)}>
						Open
					</Button>
				) : null}
				{hasPath ? (
					<Button size="sm" variant="outline" onClick={() => onOpenPath(row)}>
						{/\.(md|markdown|mdown)$/i.test(row.path as string)
							? "Open in editor"
							: "Open file"}
					</Button>
				) : null}
			</div>
		</aside>
	);
}
