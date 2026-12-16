import { Button } from "@hubble.md/ui";
import { useFlipOnChange, useResponsiveRowLayout } from "@mdly/workspace-kit";
import { type RefObject, useCallback, useRef } from "react";
import MingcuteArrowLeftLine from "~icons/mingcute/arrow-left-line";
import MingcuteHistoryLine from "~icons/mingcute/history-line";
import { cn } from "../lib/utils";
import { DocumentFilterInput } from "./DocumentFilterInput";
import {
	DOCUMENT_TABLE_GRID_TEMPLATE,
	DocumentRowList,
} from "./DocumentRowList";
import type { DocumentRowListMenu } from "./DocumentRowMenu";
import { COLUMN_LABELS } from "./DocumentTable";
import type { DocumentListingState } from "./documentListingState";
import {
	narrowGridStyleFor,
	useDocumentTableLayout,
} from "./documentTableLayout";
import type { DocumentTableRow, DocumentTableView } from "./documentTableView";
import { FilterEmptyMessage } from "./FilterEmptyMessage";
import { NavFooterStrip } from "./NavFooterStrip";
import { ListShapeMenu } from "./ListShapeMenu";
import { NavListHeader, NavSortButton } from "./NavListHeader";
import {
	columnsForTier,
	NAV_TABLE_MIN_WIDTH,
	type NavDensityTier,
	navLockedMinWidth,
} from "./navDensity";
import { PEEK_LIST_DEFAULT_WIDTH } from "./peekListWidth";
import { usePropertyScanStatus } from "./properties/usePropertyModel";
import { useCurrentDocumentView } from "./useDocumentTableRows";
import { useHeaderScrollSync } from "./useHeaderScrollSync";
import { DocumentBoard } from "./views/DocumentBoard";
import { WINDOW_CHROME_INSET_CLASS } from "./windowChromeInset";

export type DocumentNarrowListProps = {
	rows: DocumentTableRow[];
	view: DocumentTableView;
	listing: DocumentListingState;
	onOpenDocument: (row: DocumentTableRow) => void;
	onFilterChange: (filter: string) => void;
	onShowAllDocuments: () => void;
	onRetryListing: () => void;
	/** Measured by `useNavContainerWidth` in the peek split; drives the tier. */
	listRef?: RefObject<HTMLDivElement | null>;
	/** R9 tier for the measured list width. Defaults to "list" unmeasured. */
	navTier?: NavDensityTier;
	/** The view locked its shape (`listDensity`): a locked Table never squeezes, it scrolls sideways. */
	navTierLocked?: boolean;
	/** Rendered list inline-size; defaults to the pre-resize `w-64`. */
	listInlineSize?: number;
	/** Title menu; omitted in tests that only exercise the list. */
	rowMenu?: DocumentRowListMenu;
};

/**
 * Narrowest the grid rows (and their header track) get under a LOCKED Table
 * shape; a narrower list scrolls sideways instead of squeezing the columns.
 * Same shared rule as every locked tier (`navLockedMinWidth`).
 */
export const LOCKED_TABLE_MIN_INLINE_SIZE = navLockedMinWidth("table");

/**
 * Column labels over the grid rows. Marked `data-flip-enter` so the kit's
 * FLIP fades it in after the cells start gliding, and ghosts it out on the
 * way back to the stacked list.
 */
function NarrowGridHeader({
	minInlineSize,
	sync,
}: {
	minInlineSize?: number;
	sync: ReturnType<typeof useHeaderScrollSync>;
}) {
	const { columns } = useDocumentTableLayout();
	return (
		<div
			role="rowgroup"
			data-flip-enter=""
			className="shrink-0 overflow-hidden"
			onFocus={sync.onHeaderFocus}
		>
			<div
				ref={sync.setTrack}
				data-header-track=""
				role="row"
				aria-rowindex={1}
				tabIndex={-1}
				style={{
					...narrowGridStyleFor(columns),
					...(minInlineSize ? { minInlineSize } : {}),
				}}
				className={cn(
					DOCUMENT_TABLE_GRID_TEMPLATE,
					"mx-1 h-7 [padding-inline:var(--row-pad-inline)]",
				)}
			>
				{columns.map((column, i) => (
					<div
						key={column}
						role="columnheader"
						aria-colindex={i + 1}
						tabIndex={-1}
						className="flex min-w-0 items-center gap-1 text-[11px] uppercase text-muted-foreground"
					>
						{column === "modified" ? (
							<MingcuteHistoryLine
								aria-hidden="true"
								className="size-3 shrink-0"
							/>
						) : null}
						<span className="min-w-0 truncate">{COLUMN_LABELS[column]}</span>
					</div>
				))}
			</div>
		</div>
	);
}

const NARROW_MESSAGE_CLASS =
	"m-0 text-[length:var(--font-size-sidebar)] text-muted-foreground";

/**
 * R8's three states, at sidebar width: a scan still running, a scan that failed,
 * and a folder that genuinely holds nothing must stay three different sentences.
 *
 * The failed state carries the same "Try again" the full-width table offers
 * (`DocumentTable.tsx`). Without it, a user with a document open had no way to
 * re-list a folder that blipped short of refocusing the window.
 */
function NarrowListEmptyState({
	listing,
	filter,
	onRetryListing,
	onClearFilter,
}: {
	listing: DocumentListingState;
	filter: string;
	onClearFilter: () => void;
	onRetryListing: () => void;
}) {
	if (listing.kind === "scanning") {
		return <p className={NARROW_MESSAGE_CLASS}>Looking for documents…</p>;
	}

	if (listing.kind === "failed") {
		return (
			<div className="flex flex-col items-start gap-2">
				<p className="m-0 text-[length:var(--font-size-sidebar)] text-destructive">
					This folder could not be read.
				</p>
				<Button size="sm" variant="outline" onClick={onRetryListing}>
					Try again
				</Button>
			</div>
		);
	}

	if (filter.length > 0) {
		return (
			<FilterEmptyMessage
				filter={filter}
				onClearFilter={onClearFilter}
				className={NARROW_MESSAGE_CLASS}
			/>
		);
	}

	return (
		<p className={NARROW_MESSAGE_CLASS}>No documents in this workspace yet.</p>
	);
}

/**
 * The table after a document takes the stage. Resizable through the peek
 * divider — the inline size comes from the clamped desired width, and the R9
 * density tier from the measured list width.
 *
 * Stays mounted and clickable through a slow or failed open (R5): loading and
 * error are states of the document pane next to it, never of this list.
 */
export function DocumentNarrowList({
	rows,
	view,
	listing,
	onOpenDocument,
	onFilterChange,
	onShowAllDocuments,
	onRetryListing,
	listRef,
	navTier = "list",
	navTierLocked = false,
	listInlineSize = PEEK_LIST_DEFAULT_WIDTH,
	rowMenu,
}: DocumentNarrowListProps) {
	// R9: Rail shows the title only; every tier that shows the 2nd info wraps
	// it — one line on List, two on Card, three on Table — so widening keeps
	// revealing more info.
	const showSecondary = columnsForTier(navTier).length > 1;
	// Own ref for the kit's width watcher; the host's `listRef` still gets
	// the same element for its density measurement.
	const ownRef = useRef<HTMLDivElement | null>(null);
	const setListElement = useCallback(
		(element: HTMLDivElement | null) => {
			ownRef.current = element;
			if (listRef) listRef.current = element;
		},
		[listRef],
	);
	// The kit's width watcher only writes the compact-gap CSS var now (no
	// render); the layout follows the shared tier: Table = one-line grid cells
	// under column labels (table-core `resolveListDensity`, layout "row").
	useResponsiveRowLayout(ownRef, NAV_TABLE_MIN_WIDTH);
	// A locked Table is always the grid: the user asked for columns, so the
	// secondary-info switch never silently turns it back into stacked rows.
	const isGrid = navTier === "table" && (navTierLocked || showSecondary);
	// Every locked tier keeps its own rung's width and scrolls sideways below
	// it (table-core `minWidth`); auto fits the list.
	const lockedMinInlineSize = navTierLocked
		? navLockedMinWidth(navTier) || undefined
		: undefined;
	const gridMinInlineSize = isGrid ? lockedMinInlineSize : undefined;
	const headerSync = useHeaderScrollSync();
	// Every R9 tier crossing (rail <-> list <-> card <-> table) re-renders the
	// rows anyway; FLIP across it in the same motion as the grid switch.
	useFlipOnChange(ownRef, navTier);
	// A board view stays a board when it collapses beside the open note.
	const { propertyFields, layout, propertyColumns } = useCurrentDocumentView();
	const scanStatus = usePropertyScanStatus();
	const isBoard = layout.viewType === "board";
	const gridColumnCount = useDocumentTableLayout().columns.length;
	return (
		<div
			ref={setListElement}
			data-doc-surface
			data-row-layout={isBoard ? "board" : isGrid ? "grid" : "stacked"}
			data-nav-tier={navTier}
			className="flex shrink-0 flex-col bg-sidebar"
			style={{ inlineSize: listInlineSize }}
		>
			{/* One line: back arrow, filter (takes the rest, shrinks to ~80px),
			    then the shape and sort buttons, which never shrink away. */}
			<header
				className={`flex shrink-0 items-center gap-1 px-3 [padding-block-end:0.5rem] ${WINDOW_CHROME_INSET_CLASS}`}
			>
				<button
					type="button"
					aria-label="All documents"
					title="All documents"
					className="flex size-8 shrink-0 items-center justify-center rounded-mdly-control text-muted-foreground outline-hidden transition-[background-color,color] duration-150 ease-snappy hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 motion-reduce:transition-none"
					onClick={onShowAllDocuments}
				>
					<MingcuteArrowLeftLine aria-hidden="true" className="size-3.5" />
				</button>
				<DocumentFilterInput
					value={view.filter}
					onChange={onFilterChange}
					className="min-w-20 flex-1"
				/>
				<div className="flex shrink-0 items-center gap-1">
					<ListShapeMenu />
					<NavSortButton />
				</div>
			</header>
			{isBoard ? (
				<div className="shrink-0 px-3">
					<NavListHeader navTier={navTier} controls={false} />
				</div>
			) : null}
			{isBoard ? (
				<DocumentBoard
					compact
					rows={rows}
					fields={propertyFields}
					boardField={layout.boardField}
					boardSettings={layout.board}
					propertyColumns={propertyColumns}
					rowMenu={rowMenu}
					isReadingProperties={
						scanStatus === "scanning" || scanStatus === "idle"
					}
					onOpenDocument={onOpenDocument}
				/>
			) : (
				<div
					role="grid"
					aria-label="Documents"
					aria-rowcount={isGrid ? rows.length + 1 : rows.length}
					aria-colcount={isGrid ? gridColumnCount : undefined}
					className="flex min-h-0 flex-1 flex-col px-2 pb-2"
				>
					<div className="shrink-0 px-1">
						<NavListHeader navTier={navTier} controls={false} />
					</div>
					{isGrid ? (
						<NarrowGridHeader
							minInlineSize={gridMinInlineSize}
							sync={headerSync}
						/>
					) : null}
					<DocumentRowList
						rows={rows}
						density="list"
						gridCells={isGrid}
						contentMinInlineSize={lockedMinInlineSize}
						scrollerRef={isGrid ? headerSync.setBody : undefined}
						hideSecondary={!showSecondary}
						navTier={navTier}
						view={view}
						onOpenDocument={onOpenDocument}
						menu={rowMenu}
						emptyState={
							<div className="p-2">
								<NarrowListEmptyState
									listing={listing}
									filter={view.filter}
									onClearFilter={() => onFilterChange("")}
									onRetryListing={onRetryListing}
								/>
							</div>
						}
					/>
					<NavFooterStrip />
				</div>
			)}
		</div>
	);
}
