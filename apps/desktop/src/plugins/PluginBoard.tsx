// biome-ignore-all lint/a11y: board is one focus target (the screen); cards are mouse targets, arrows move the selection
import { Button } from "@hubble.md/ui";
import { memo, useState } from "react";
import { BOARD_COLOR_CLASSES } from "../documentTable/views/boardColors";
import { defaultColumnColor } from "../documentTable/views/boardModel";
import { cn } from "../lib/utils";
import { type LinkTarget, LockedBadge, PluginCell } from "./PluginCells";
import type { ScreenColumn, ScreenRowData } from "./pluginScreenEngine";
import {
	BOARD_LANE_CARD_LIMIT,
	type BoardLane,
	headingColumn,
	lockedReason,
} from "./pluginScreenModel";

/** Read-only board: lanes by a column's value, cards from the screen's own rows (no drag: a plugin owns its data). */
export function PluginBoard({
	rows,
	columns,
	lanes,
	cardTitle,
	cardFields,
	selectedId,
	onSelect,
	onActivate,
	onLink,
	compact,
}: {
	rows: readonly ScreenRowData[];
	columns: readonly ScreenColumn[];
	lanes: readonly BoardLane[];
	cardTitle?: string;
	cardFields?: readonly string[];
	selectedId: string | null;
	onSelect: (id: string) => void;
	onActivate: (row: ScreenRowData, openFile: boolean) => void;
	onLink: (link: LinkTarget) => void;
	/** Beside an open editor: narrower lanes. */
	compact: boolean;
}) {
	const title = headingColumn(columns, cardTitle);
	const fields = (cardFields ?? [])
		.map((key) => columns.find((c) => c.key === key))
		.filter((c): c is ScreenColumn => c !== undefined && c.key !== title.key);
	return (
		<div
			role="application"
			aria-label="Board"
			data-plugin-board
			className="flex min-h-0 min-w-0 flex-1 gap-2 overflow-x-auto [padding:0.5rem]"
		>
			{lanes.map((lane) => (
				<Lane
					key={lane.key}
					lane={lane}
					rows={rows}
					title={title}
					fields={fields}
					selectedId={selectedId}
					onSelect={onSelect}
					onActivate={onActivate}
					onLink={onLink}
					compact={compact}
				/>
			))}
		</div>
	);
}

const Lane = memo(function Lane({
	lane,
	rows,
	title,
	fields,
	selectedId,
	onSelect,
	onActivate,
	onLink,
	compact,
}: {
	lane: BoardLane;
	rows: readonly ScreenRowData[];
	title: ScreenColumn;
	fields: readonly ScreenColumn[];
	selectedId: string | null;
	onSelect: (id: string) => void;
	onActivate: (row: ScreenRowData, openFile: boolean) => void;
	onLink: (link: LinkTarget) => void;
	compact: boolean;
}) {
	// Cards rendered per lane: capped, "Show more" adds a page (keeps a 50k board cheap).
	const [shown, setShown] = useState(BOARD_LANE_CARD_LIMIT);
	const selectedAt = lane.rowIndexes.findIndex(
		(i) => (rows[i] as ScreenRowData).id === selectedId,
	);
	const limit = Math.max(shown, selectedAt + 1);
	const hidden = lane.total - limit;
	const color = BOARD_COLOR_CLASSES[defaultColumnColor(lane.key)];
	return (
		<section
			aria-label={`${lane.label}, ${lane.total} items`}
			data-board-lane={lane.key}
			className={cn(
				"flex h-full shrink-0 flex-col rounded-mdly-control bg-foreground/[0.04]",
				compact ? "w-52" : "w-64",
			)}
		>
			<header className="flex shrink-0 items-center gap-1.5 px-2 py-1.5 text-xs font-medium">
				<span
					aria-hidden="true"
					className={cn("size-2 shrink-0 rounded-full", color.dot)}
				/>
				<span className="min-w-0 truncate" title={lane.label}>
					{lane.label}
				</span>
				<span className="text-muted-foreground tabular-nums">{lane.total}</span>
			</header>
			<div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-1.5 pb-1.5">
				{lane.rowIndexes.slice(0, limit).map((rowIndex) => {
					const row = rows[rowIndex] as ScreenRowData;
					const locked = lockedReason(row);
					const selected = row.id === selectedId;
					return (
						<div
							key={row.id}
							role="row"
							aria-selected={selected}
							data-row-id={row.id}
							onClick={() => onSelect(row.id)}
							onDoubleClick={() => onActivate(row, false)}
							className={cn(
								"flex flex-col gap-1 rounded-mdly-control border border-border/60 [padding:0.5rem] text-[length:var(--font-size-sidebar)]",
								selected
									? "bg-selected text-selected-foreground"
									: "bg-background hover:bg-accent",
							)}
						>
							<PluginCell
								column={title}
								value={row[title.key]}
								onLink={onLink}
								className="whitespace-normal font-medium [overflow-wrap:anywhere]"
							/>
							{fields.map((c) => {
								const empty =
									row[c.key] === undefined ||
									row[c.key] === null ||
									row[c.key] === "";
								return empty ? null : (
									<PluginCell
										key={c.key}
										column={c}
										value={row[c.key]}
										onLink={onLink}
										className="text-[11px] text-muted-foreground"
									/>
								);
							})}
							{locked ? <LockedBadge reason={locked} /> : null}
						</div>
					);
				})}
				{hidden > 0 ? (
					<Button
						size="sm"
						variant="ghost"
						onClick={() => setShown(limit + BOARD_LANE_CARD_LIMIT)}
					>
						Show {Math.min(hidden, BOARD_LANE_CARD_LIMIT)} more
					</Button>
				) : null}
			</div>
		</section>
	);
});
