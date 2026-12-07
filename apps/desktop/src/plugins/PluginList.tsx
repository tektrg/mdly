// biome-ignore-all lint/a11y: custom virtualized grid; one focus target (the screen) drives keyboard selection, rows are mouse targets
import { useVirtualSidebarRows } from "@mdly/workspace-kit";
import type { ListDensityResult } from "@tektrg/table-core";
import { memo, type RefObject, useEffect, useRef, useState } from "react";
import MingcuteArrowDownLine from "~icons/mingcute/arrow-down-line";
import MingcuteArrowUpLine from "~icons/mingcute/arrow-up-line";
import { DocumentGroupHeader } from "../documentTable/DocumentGroupHeader";
import {
	DOCUMENT_TABLE_ROW_HEIGHT,
	documentRowHeight,
} from "../documentTable/DocumentListRow";
import { cn } from "../lib/utils";
import { type LinkTarget, LockedBadge, PluginCell } from "./PluginCells";
import type {
	ScreenColumn,
	ScreenRowData,
	SortState,
} from "./pluginScreenEngine";
import {
	headingColumn,
	type ListItem,
	lockedReason,
	placeScreenDetails,
	screenColumnWidths,
} from "./pluginScreenModel";

/** Row height for a list shape: one line in the table shape, the document list's stacked heights otherwise. */
export function pluginRowHeight(density: ListDensityResult): number {
	return density.layout === "row"
		? DOCUMENT_TABLE_ROW_HEIGHT
		: documentRowHeight("list", density.tier);
}

interface RowCallbacks {
	onSelect: (id: string) => void;
	onActivate: (row: ScreenRowData, openFile: boolean) => void;
	onLink: (link: LinkTarget) => void;
}

export function PluginList({
	rows,
	columns,
	items,
	density,
	cardTitle,
	selectedId,
	sort,
	onToggleSort,
	onToggleGroup,
	scrollRef,
	scrollToRowRef,
	emptyText,
	...callbacks
}: {
	rows: readonly ScreenRowData[];
	columns: readonly ScreenColumn[];
	items: readonly ListItem[];
	density: ListDensityResult;
	cardTitle?: string;
	selectedId: string | null;
	sort: SortState | null;
	onToggleSort: (key: string) => void;
	onToggleGroup: (id: string) => void;
	scrollRef: RefObject<HTMLDivElement | null>;
	/** Filled with a function that scrolls a row index (into `items`) into view. */
	scrollToRowRef: RefObject<((itemIndex: number) => void) | null>;
	emptyText: string | null;
} & RowCallbacks) {
	const rowHeight = pluginRowHeight(density);
	const heading = headingColumn(columns, cardTitle);
	const stacked = density.layout === "stacked";
	const [width, setWidth] = useState(0);
	const bodyWidth = useRef(0);
	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		const measure = () => {
			bodyWidth.current = el.clientWidth;
			setWidth(el.clientWidth);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [scrollRef]);

	const sizes = screenColumnWidths(
		columns,
		Math.max(0, (density.minWidth > width ? density.minWidth : width) - 16),
		heading.key,
	);
	const template = sizes.widths.map((w) => `${w}px`).join(" ");
	const contentWidth = Math.max(width, sizes.totalWidth + 16);

	const virtual = useVirtualSidebarRows({
		rows: items as ListItem[],
		rowHeight,
		scrollRef,
	});
	// Keep the latest scroll helper reachable by the keyboard handler.
	useEffect(() => {
		(scrollToRowRef as { current: unknown }).current = virtual.scrollToIndex;
	}, [virtual.scrollToIndex, scrollToRowRef]);

	const detailFields = columns.filter((c) => c.key !== heading.key);
	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col">
			{stacked ? null : (
				<div
					role="row"
					className="flex shrink-0 overflow-hidden border-b border-border/60 text-[11px] font-medium text-muted-foreground [padding-inline:0.5rem]"
				>
					<div
						className="grid shrink-0"
						style={{
							gridTemplateColumns: template,
							inlineSize: contentWidth - 16,
						}}
					>
						{columns.map((column) => {
							const active = sort?.key === column.key;
							return (
								<button
									key={column.key}
									type="button"
									role="columnheader"
									tabIndex={-1}
									aria-sort={
										active
											? sort?.dir === "asc"
												? "ascending"
												: "descending"
											: "none"
									}
									onClick={() => onToggleSort(column.key)}
									className={cn(
										"flex h-7 min-w-0 items-center gap-1 text-start outline-hidden hover:text-foreground focus-visible:text-foreground",
										(column.type === "number" || column.type === "bytes") &&
											"justify-end pe-2",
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
				</div>
			)}
			<div
				ref={scrollRef}
				data-plugin-list-body
				className="min-h-0 flex-1 overflow-auto [padding-inline:0.5rem]"
			>
				{emptyText ? (
					<p className="m-0 p-2 text-sm text-muted-foreground">{emptyText}</p>
				) : (
					<div
						role="grid"
						style={{
							blockSize: items.length * rowHeight,
							inlineSize: stacked ? undefined : contentWidth - 16,
							position: "relative",
						}}
					>
						{virtual.items.map(({ index, row: item }) =>
							item.kind === "group" ? (
								<DocumentGroupHeader
									key={item.id}
									label={item.label}
									count={item.count}
									depth={0}
									expanded={item.expanded}
									onToggle={() => onToggleGroup(item.id)}
									specId={null}
									groupId={item.id}
									index={index}
									ariaRowIndex={index + 1}
									rowHeight={rowHeight}
								/>
							) : (
								<PluginListRow
									key={(rows[item.rowIndex] as ScreenRowData).id}
									row={rows[item.rowIndex] as ScreenRowData}
									columns={columns}
									heading={heading}
									detailFields={detailFields}
									density={density}
									template={template}
									top={index * rowHeight}
									height={rowHeight}
									selected={
										(rows[item.rowIndex] as ScreenRowData).id === selectedId
									}
									{...callbacks}
								/>
							),
						)}
					</div>
				)}
			</div>
		</div>
	);
}

const PluginListRow = memo(function PluginListRow({
	row,
	columns,
	heading,
	detailFields,
	density,
	template,
	top,
	height,
	selected,
	onSelect,
	onActivate,
	onLink,
}: {
	row: ScreenRowData;
	columns: readonly ScreenColumn[];
	heading: ScreenColumn;
	detailFields: readonly ScreenColumn[];
	density: ListDensityResult;
	template: string;
	top: number;
	height: number;
	selected: boolean;
} & RowCallbacks) {
	const locked = lockedReason(row);
	const base = cn(
		"absolute inset-x-0 rounded-mdly-control text-[length:var(--font-size-sidebar)] [padding-inline:0.25rem]",
		selected
			? "bg-selected text-selected-foreground"
			: "text-foreground hover:bg-accent",
	);
	const common = {
		role: "row" as const,
		"aria-selected": selected,
		"data-row-id": row.id,
		onClick: () => onSelect(row.id),
		onDoubleClick: () => onActivate(row, false),
		style: { insetBlockStart: top, blockSize: height },
	};
	if (density.layout === "row") {
		return (
			<div
				{...common}
				className={cn(base, "grid items-center")}
				style={{ ...common.style, gridTemplateColumns: template }}
			>
				{columns.map((column, i) => (
					<span key={column.key} className="flex min-w-0 items-center gap-1">
						<PluginCell
							column={column}
							value={row[column.key]}
							onLink={onLink}
						/>
						{i === 0 && locked ? <LockedBadge reason={locked} /> : null}
					</span>
				))}
			</div>
		);
	}
	const placed = placeScreenDetails(row, detailFields, density.detailLimit);
	return (
		<div
			{...common}
			className={cn(base, "flex flex-col justify-center gap-0.5")}
		>
			<div className="flex min-w-0 items-baseline gap-2">
				<PluginCell
					column={heading}
					value={row[heading.key]}
					onLink={onLink}
					className="flex-1 font-medium"
				/>
				{placed.inline.map((c) => (
					<PluginCell
						key={c.key}
						column={c}
						value={row[c.key]}
						onLink={onLink}
						className="shrink-0 text-[11px] text-muted-foreground"
					/>
				))}
				{locked ? <LockedBadge reason={locked} /> : null}
			</div>
			{placed.below.length > 0 ? (
				<div className="flex min-w-0 gap-2 text-[11px] text-muted-foreground">
					{placed.below.map((c) => (
						<PluginCell
							key={c.key}
							column={c}
							value={row[c.key]}
							onLink={onLink}
						/>
					))}
				</div>
			) : null}
		</div>
	);
});
