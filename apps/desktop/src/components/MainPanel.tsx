import { useShallow, useStoreValue } from "@simplestack/store/react";
import {
	type ComponentProps,
	type CSSProperties,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import MingcuteLoading3Line from "~icons/mingcute/loading-3-line";
import { desktopApi } from "../desktopApi";
import type { HistoryRevision } from "../desktopApi/types";
import { DocumentNarrowList } from "../documentTable/DocumentNarrowList";
import type { DocumentRowListMenu } from "../documentTable/DocumentRowMenu";
import { DocumentTable } from "../documentTable/DocumentTable";
import { resolveDocumentListingState } from "../documentTable/documentListingState";
import {
	documentTableViewStore,
	setDocumentTableFilter,
	toggleDocumentTableSort,
} from "../documentTable/documentTableStore";
import type { DocumentTableRow } from "../documentTable/documentTableView";
import {
	clampPeekListWidth,
	type NavDensityTier,
	resolvePeekNavDensity,
} from "../documentTable/navDensity";
import { PeekListDivider } from "../documentTable/PeekListDivider";
import {
	PEEK_LIST_DEFAULT_WIDTH,
	setPeekListDesiredWidth,
} from "../documentTable/peekListWidth";
import { usePropertyScanSync } from "../documentTable/properties/usePropertyScanSync";
import {
	useCurrentListDensity,
	useDocumentTableRows,
} from "../documentTable/useDocumentTableRows";
import { useNavContainerWidth } from "../documentTable/useNavContainerWidth";
import { PEEK_DOCUMENT_MIN_WIDTH } from "../lib/navLayout";
import { revealFileLabel } from "../lib/revealFile";
import {
	deleteMarkdownFile,
	loadPath,
	refreshFiles,
	togglePinnedNote,
} from "../store/actions";
import { closeDocumentToTable } from "../store/closeDocument";
import {
	viewerStore,
	workspacePathStore,
	workspaceStore,
} from "../store/state";
import { openInNewTab } from "../tabs/tabActions";
import { DocumentViewer } from "./DocumentViewer";
import { RevisionHistoryPanel } from "./RevisionHistoryPanel";
import { RevisionInlineDiffView } from "./RevisionInlineDiffView";
import { WelcomeScreen } from "./WelcomeScreen";

type MainPanelProps = {
	hasWorkspace: boolean;
	/**
	 * True when the current document is backed by a granted workspace `.mdly`
	 * sidecar (either a workspace window, or a standalone file inside an
	 * already-known workspace). Defaults to `hasWorkspace`.
	 */
	hasWorkspaceSidecar?: boolean;
	onCreateFolder: () => void;
	onOpenFolder: () => void;
	/** Opens the "Move to…" destination picker for a table row's file. */
	onMoveFile: (path: string) => void;
	notionDatabaseRefreshToken: number;
	onScrollContainerChange: (el: HTMLDivElement | null) => void;
	historyOpen: boolean;
	onHistoryOpenChange: (open: boolean) => void;
	commentsOpen: boolean;
	onCommentsOpenChange: (open: boolean) => void;
	viewingRevision: HistoryRevision | null;
	onViewingRevisionChange: (revision: HistoryRevision | null) => void;
};

/**
 * The single layout switch, derived from one field:
 * `requestedPath === null` is the full-width table; anything else is the
 * narrow list plus the document pane.
 *
 * Loading and error live **inside** the document pane, never around it — that
 * is the whole of R5: a slow or failed open leaves the list on screen and
 * clickable, so another document is always one click away.
 */
export function MainPanel({
	hasWorkspace,
	hasWorkspaceSidecar = hasWorkspace,
	onCreateFolder,
	onOpenFolder,
	onMoveFile,
	notionDatabaseRefreshToken,
	onScrollContainerChange,
	historyOpen,
	onHistoryOpenChange,
	commentsOpen,
	onCommentsOpenChange,
	viewingRevision,
	onViewingRevisionChange,
}: MainPanelProps) {
	const { requestedPath, currentPath, status, error } = useStoreValue(
		viewerStore,
		useShallow((viewer) => ({
			requestedPath: viewer.requestedPath,
			currentPath: viewer.currentPath,
			status: viewer.status,
			error: viewer.error,
		})),
	);
	const listing = useStoreValue(
		workspaceStore,
		useShallow((workspace) => resolveDocumentListingState(workspace)),
	);
	// Peek split wiring. Declared before the early returns below so hook order
	// never changes; the browse branch simply never reads these values.
	const workspacePath = useStoreValue(workspacePathStore);
	const peekDesiredWidth = useStoreValue(workspaceStore, (workspace) => {
		if (!workspacePath) return PEEK_LIST_DEFAULT_WIDTH;
		const stored = workspace.peekListWidths[workspacePath];
		return typeof stored === "number" && Number.isFinite(stored) && stored > 0
			? stored
			: PEEK_LIST_DEFAULT_WIDTH;
	});
	const splitRef = useRef<HTMLDivElement | null>(null);
	const listRef = useRef<HTMLDivElement | null>(null);
	const [peekResizing, setPeekResizing] = useState(false);
	const { splitWidth, listWidth } = useNavContainerWidth(splitRef, listRef);
	const listDensity = useCurrentListDensity();
	// Last auto tier, for the shared rule's hysteresis (no flapping at an edge).
	// Reset (re-seeded from the width, no hysteresis) whenever the view or its
	// lock changes, so one view's tier never biases the next.
	const previousTierRef = useRef<NavDensityTier | undefined>(undefined);
	const densityViewKey = useStoreValue(
		documentTableViewStore,
		(view) => `${view.activeSavedViewId ?? ""}|${view.groupBy ?? "recent"}`,
	);
	const densityKeyRef = useRef("");
	const densityKey = `${workspacePath ?? ""}|${densityViewKey}|${listDensity}`;
	if (densityKeyRef.current !== densityKey) {
		densityKeyRef.current = densityKey;
		previousTierRef.current = undefined;
	}
	const handlePeekResize = useCallback(
		(rawWidth: number) => {
			const measured = splitRef.current?.getBoundingClientRect().width ?? 0;
			const availableWidth =
				measured > 0 ? measured : rawWidth + PEEK_DOCUMENT_MIN_WIDTH;
			const { listWidth: clamped } = clampPeekListWidth({
				availableWidth,
				desiredWidth: rawWidth,
			});
			setPeekListDesiredWidth(workspacePath ?? null, clamped);
		},
		[workspacePath],
	);
	const pinnedNotes = useStoreValue(
		workspaceStore,
		(workspace) => workspace.pinnedNotes,
	);
	// A document that is still loading — or that failed — is still the row the
	// user is looking at, so the list highlights `requestedPath`, not the
	// document that finished loading.
	const { rows, view } = useDocumentTableRows(
		requestedPath === null ? null : requestedPath,
	);
	// Background front-matter read for the property columns (phase 2).
	usePropertyScanSync();
	// Title-column menu: the sidebar file row's actions (minus Rename, which
	// needs inline UI the table doesn't have yet), wired to the same store
	// actions and the same failure toasts as the sidebar.
	// Memoized so the table rows and board cards (memo'd on their props) don't
	// all re-render whenever MainPanel does; `onMoveFile` is read via a ref
	// because the parent may pass a fresh closure each render.
	const onMoveFileRef = useRef(onMoveFile);
	onMoveFileRef.current = onMoveFile;
	const rowMenu = useMemo<DocumentRowListMenu>(
		() => ({
			isPinned: (path) => pinnedNotes.includes(path),
			revealLabel: revealFileLabel(desktopApi.platform),
			onRevealPath: (path) => {
				void desktopApi
					.revealFile(path)
					.catch(() => toast.error("Failed to reveal file"));
			},
			onCopyPath: (path) => {
				void navigator.clipboard
					.writeText(path)
					.then(() => toast.success("File path copied"))
					.catch(() => toast.error("Failed to copy file path"));
			},
			onMovePath: (path) => onMoveFileRef.current(path),
			onTogglePin: (path) => void togglePinnedNote(path),
			onDeletePath: (path) => void deleteMarkdownFile(path),
			onOpenInNewTab: (path) => openInNewTab(path),
		}),
		[pinnedNotes],
	);

	if (!hasWorkspace && requestedPath === null) {
		return (
			<div className="flex h-full items-center justify-center p-6">
				<WelcomeScreen
					onCreateFolder={onCreateFolder}
					onOpenFolder={onOpenFolder}
				/>
			</div>
		);
	}

	// Strict single-file mode: a document open with no workspace renders the
	// document pane alone — no table, no narrow list, no sibling files.
	if (!hasWorkspace) {
		return (
			<div
				data-document-pane
				className="flex h-full min-h-0 flex-1 flex-col overflow-hidden"
			>
				<DocumentPaneBody
					isSingleFile
					hasWorkspaceSidecar={hasWorkspaceSidecar}
					status={status}
					error={error}
					currentPath={currentPath}
					notionDatabaseRefreshToken={notionDatabaseRefreshToken}
					onScrollContainerChange={onScrollContainerChange}
					historyOpen={historyOpen}
					onHistoryOpenChange={onHistoryOpenChange}
					commentsOpen={commentsOpen}
					onCommentsOpenChange={onCommentsOpenChange}
					viewingRevision={viewingRevision}
					onViewingRevisionChange={onViewingRevisionChange}
				/>
			</div>
		);
	}

	if (requestedPath === null) {
		return (
			<DocumentTable
				rows={rows}
				view={view}
				listing={listing}
				onOpenDocument={openDocumentRow}
				onFilterChange={setDocumentTableFilter}
				onToggleSort={toggleDocumentTableSort}
				onRetryListing={() => void refreshFiles()}
				rowMenu={rowMenu}
			/>
		);
	}

	// R13 at render time only: a narrow window clamps the list without
	// rewriting the persisted desire, so widening restores it (EC-30).
	const peekAvailableWidth =
		splitWidth > 0 ? splitWidth : peekDesiredWidth + PEEK_DOCUMENT_MIN_WIDTH;
	const { listWidth: clampedPeekWidth } = clampPeekListWidth({
		availableWidth: peekAvailableWidth,
		desiredWidth: peekDesiredWidth,
	});
	// R9 reads the MEASURED list only; before the observers fire it keeps the
	// previous tier (else List) and never records a guessed tier.
	const peek = resolvePeekNavDensity({
		measuredWidth: listWidth,
		previous: previousTierRef.current,
		mode: listDensity,
	});
	previousTierRef.current = peek.previous;
	const peekDensity = peek.density;
	const peekTier = peekDensity.tier;

	return (
		<div
			ref={splitRef}
			data-peek-split
			{...(peekResizing ? { "data-resizing": "" } : {})}
			className="flex h-full min-h-0 flex-1 overflow-hidden"
		>
			<DocumentNarrowList
				rows={rows}
				view={view}
				listing={listing}
				onOpenDocument={openDocumentRow}
				onFilterChange={setDocumentTableFilter}
				onShowAllDocuments={() => void closeDocumentToTable()}
				onRetryListing={() => void refreshFiles()}
				listRef={listRef}
				navTier={peekTier}
				navTierLocked={peekDensity.locked}
				listInlineSize={clampedPeekWidth}
				rowMenu={rowMenu}
			/>
			<PeekListDivider
				splitRef={splitRef}
				listWidth={clampedPeekWidth}
				onResize={handlePeekResize}
				onResizeStart={() => setPeekResizing(true)}
				onResizeEnd={() => setPeekResizing(false)}
			/>
			<div
				data-document-pane
				className="flex min-h-0 flex-1 flex-col overflow-hidden"
			>
				<DocumentPaneBody
					isSingleFile={false}
					hasWorkspaceSidecar={hasWorkspaceSidecar}
					status={status}
					error={error}
					currentPath={currentPath}
					notionDatabaseRefreshToken={notionDatabaseRefreshToken}
					onScrollContainerChange={onScrollContainerChange}
					historyOpen={historyOpen}
					onHistoryOpenChange={onHistoryOpenChange}
					commentsOpen={commentsOpen}
					onCommentsOpenChange={onCommentsOpenChange}
					viewingRevision={viewingRevision}
					onViewingRevisionChange={onViewingRevisionChange}
				/>
			</div>
		</div>
	);
}

// Shared document-pane body: loading/error/ready states shared by the
// workspace peek-split branch and the strict single-file branch, so the two
// layouts cannot drift apart.
export type DocumentPaneBodyProps = ComponentProps<typeof DocumentPaneBody>;

export function DocumentPaneBody({
	isSingleFile,
	hasWorkspaceSidecar,
	currentPath,
	status,
	error,
	notionDatabaseRefreshToken,
	onScrollContainerChange,
	historyOpen,
	onHistoryOpenChange,
	commentsOpen,
	onCommentsOpenChange,
	viewingRevision,
	onViewingRevisionChange,
}: {
	isSingleFile: boolean;
	hasWorkspaceSidecar: boolean;
	currentPath: string | null;
	status: "idle" | "loading" | "ready" | "error";
	error: string | null;
	notionDatabaseRefreshToken: number;
	onScrollContainerChange: (el: HTMLDivElement | null) => void;
	historyOpen: boolean;
	onHistoryOpenChange: (open: boolean) => void;
	commentsOpen: boolean;
	onCommentsOpenChange: (open: boolean) => void;
	viewingRevision: HistoryRevision | null;
	onViewingRevisionChange: (revision: HistoryRevision | null) => void;
}) {
	return (
		<>
			{status === "loading" ? (
				<p
					aria-live="polite"
					aria-busy="true"
					className="m-0 flex items-center gap-2 p-3 text-sm text-muted-foreground"
				>
					<MingcuteLoading3Line
						aria-hidden="true"
						className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
					/>
					Opening this document…
				</p>
			) : null}
			{status === "error" ? (
				<p aria-live="polite" className="m-0 p-3 text-sm text-destructive">
					{error ?? "Failed to open file."}
				</p>
			) : null}
			{status === "ready" && currentPath ? (
				<ReadyDocument
					isSingleFile={isSingleFile}
					hasWorkspaceSidecar={hasWorkspaceSidecar}
					currentPath={currentPath}
					notionDatabaseRefreshToken={notionDatabaseRefreshToken}
					onScrollContainerChange={onScrollContainerChange}
					historyOpen={historyOpen}
					onHistoryOpenChange={onHistoryOpenChange}
					commentsOpen={commentsOpen}
					onCommentsOpenChange={onCommentsOpenChange}
					viewingRevision={viewingRevision}
					onViewingRevisionChange={onViewingRevisionChange}
				/>
			) : null}
		</>
	);
}

// Isolates the live-content subscription so per-keystroke content updates
// re-render only the document view, not the whole App shell.
function ReadyDocument({
	isSingleFile,
	hasWorkspaceSidecar,
	currentPath,
	notionDatabaseRefreshToken,
	onScrollContainerChange,
	historyOpen,
	onHistoryOpenChange,
	commentsOpen,
	onCommentsOpenChange,
	viewingRevision,
	onViewingRevisionChange,
}: {
	isSingleFile: boolean;
	hasWorkspaceSidecar: boolean;
	currentPath: string;
	notionDatabaseRefreshToken: number;
	onScrollContainerChange: (el: HTMLDivElement | null) => void;
	historyOpen: boolean;
	onHistoryOpenChange: (open: boolean) => void;
	commentsOpen: boolean;
	onCommentsOpenChange: (open: boolean) => void;
	viewingRevision: HistoryRevision | null;
	onViewingRevisionChange: (revision: HistoryRevision | null) => void;
}) {
	const content = useStoreValue(viewerStore, (viewer) => viewer.content);

	// Only one right-edge panel is ever open at a time (R21), and every such
	// panel is a fixed overlay (SidePanel, w-80) -- without this offset it
	// covers the document's centered column instead of the document yielding
	// the space. Padding the pane by the panel width shifts the centered
	// content left so it stays fully visible while a panel is open.
	const rightPanelOpen = historyOpen || commentsOpen;

	// The history panel, the comments panel, and any revision the former is
	// showing a diff for all belong to the document they were opened for --
	// close/clear them rather than let them leak onto whatever note this
	// component next renders for (R27's per-document scoping precedent). The
	// review/conflict pill lives in the title bar (Toolbar) now and resets
	// itself the same way, keyed off its own currentPath subscription.
	// biome-ignore lint/correctness/useExhaustiveDependencies: currentPath is the reset signal, not read in the body.
	useEffect(() => {
		onHistoryOpenChange(false);
		onCommentsOpenChange(false);
		onViewingRevisionChange(null);
	}, [currentPath]);

	return (
		<div
			className="flex h-full min-h-0 flex-col transition-[padding] duration-300 ease-snappy motion-reduce:transition-none"
			style={
				rightPanelOpen
					? ({
							paddingInlineEnd: "min(20rem, calc(100vw - 2rem))",
							// Keeps the viewport-fixed TOC rail (workspace-kit)
							// usable: it reads this width to yield the same space.
							"--hubble-right-panel-inline-size":
								"min(20rem, calc(100vw - 2rem))",
						} as CSSProperties)
					: undefined
			}
		>
			{viewingRevision ? (
				<RevisionInlineDiffView
					path={currentPath}
					revision={viewingRevision}
					currentContent={content}
					onReadRevisionContent={(revisionId) =>
						desktopApi.readRevisionContent(currentPath, revisionId)
					}
					onBack={() => onViewingRevisionChange(null)}
				/>
			) : (
				<DocumentViewer
					path={currentPath}
					content={content}
					notionDatabaseRefreshToken={notionDatabaseRefreshToken}
					onScrollContainerChange={onScrollContainerChange}
					commentsOpen={commentsOpen}
					onCommentsOpenChange={onCommentsOpenChange}
					isSingleFile={isSingleFile}
					hasWorkspaceSidecar={hasWorkspaceSidecar}
				/>
			)}
			<RevisionHistoryPanel
				open={historyOpen}
				onOpenChange={(open) => {
					onHistoryOpenChange(open);
					// Nothing left to browse the diff from once the panel closes.
					if (!open) onViewingRevisionChange(null);
				}}
				path={currentPath}
				selectedRevisionId={viewingRevision?.id ?? null}
				onSelectRevision={onViewingRevisionChange}
			/>
		</div>
	);
}

/** Module-level so the table/board receive one stable `onOpenDocument`. */
function openDocumentRow(row: DocumentTableRow) {
	void loadPath(row.openPath);
}
