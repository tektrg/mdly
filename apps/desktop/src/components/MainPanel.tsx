import {
	MARGIN_COMMENTS_MEDIA_QUERY,
	useMediaQuery,
} from "@mdly/workspace-kit";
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
	getPendingRenameTarget,
	handleExternalFileChange,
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
import {
	commentsOpenFor,
	mountedDocsStore,
	rememberCommentsOpen,
	unmountAll,
} from "../tabs/mountedDocs";
import { TabStrip } from "../tabs/TabStrip";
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
				data-window-stack
				// relative: the tab strip floats over the note (index.css band-row).
				className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
			>
				{/* Tabs sit over the note only (owner 2026-12-13), as chips in the drag band beside the ⋯ pill (2026-12-14). */}
				<TabStrip />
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
			{/* Always mounted: warm tabs' editors must survive a loading or failed open. */}
			<ReadyDocument
				isSingleFile={isSingleFile}
				hasWorkspaceSidecar={hasWorkspaceSidecar}
				currentPath={status === "ready" ? currentPath : null}
				notionDatabaseRefreshToken={notionDatabaseRefreshToken}
				onScrollContainerChange={onScrollContainerChange}
				historyOpen={historyOpen}
				onHistoryOpenChange={onHistoryOpenChange}
				commentsOpen={commentsOpen}
				onCommentsOpenChange={onCommentsOpenChange}
				viewingRevision={viewingRevision}
				onViewingRevisionChange={onViewingRevisionChange}
			/>
		</>
	);
}

/**
 * The document area: the active note plus the warm tabs (the last few notes,
 * editors kept mounted and hidden — see `tabs/mountedDocs.ts`). Each note is
 * keyed by path, so switching tabs only flips which one is visible.
 */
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
	/** The note to show; null while an open is loading or failed (all hidden). */
	currentPath: string | null;
	notionDatabaseRefreshToken: number;
	onScrollContainerChange: (el: HTMLDivElement | null) => void;
	historyOpen: boolean;
	onHistoryOpenChange: (open: boolean) => void;
	commentsOpen: boolean;
	onCommentsOpenChange: (open: boolean) => void;
	viewingRevision: HistoryRevision | null;
	onViewingRevisionChange: (revision: HistoryRevision | null) => void;
}) {
	const mounted = useStoreValue(mountedDocsStore);
	const paths =
		currentPath && !mounted.paths.includes(currentPath)
			? [currentPath, ...mounted.paths]
			: mounted.paths;
	// Stable DOM order (by first mount) so a switch never reorders keyed nodes.
	const orderRef = useRef<string[]>([]);
	orderRef.current = [
		...orderRef.current.filter((p) => paths.includes(p)),
		...paths.filter((p) => !orderRef.current.includes(p)),
	];

	// Going back to the full list (this unmounts) frees every warm editor.
	useEffect(() => () => unmountAll(), []);

	useParkedDocWatchers(mounted.paths, currentPath);

	const rightPanelOpen = currentPath !== null && (historyOpen || commentsOpen);
	// Wide windows float comments in a margin inside the note's own scroll
	// container (it reserves the space itself, scrollbar at the window edge),
	// so only History or the narrow-window comments panel pads the pane.
	const commentsInMargin = useMediaQuery(MARGIN_COMMENTS_MEDIA_QUERY);
	const padForPanel = rightPanelOpen && (historyOpen || !commentsInMargin);

	// History panel and revision diff belong to the note they were opened for;
	// the comments panel is per note and comes back with its tab.
	const currentPathRef = useRef(currentPath);
	currentPathRef.current = currentPath;
	// biome-ignore lint/correctness/useExhaustiveDependencies: currentPath is the reset signal, not read in the body.
	useEffect(() => {
		onHistoryOpenChange(false);
		onViewingRevisionChange(null);
		if (currentPath) onCommentsOpenChange(commentsOpenFor(currentPath));
	}, [currentPath]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: records the flag for the note it belongs to (read via ref).
	useEffect(() => {
		const path = currentPathRef.current;
		if (path) rememberCommentsOpen(path, commentsOpen);
	}, [commentsOpen]);

	return (
		<div
			className="relative flex h-full min-h-0 flex-col transition-[padding] duration-300 ease-snappy motion-reduce:transition-none"
			style={
				rightPanelOpen
					? ({
							paddingInlineEnd: padForPanel
								? "min(20rem, calc(100vw - 2rem))"
								: undefined,
							// Keeps the viewport-fixed TOC rail (workspace-kit)
							// usable: it reads this width to yield the same space.
							"--hubble-right-panel-inline-size":
								"min(20rem, calc(100vw - 2rem))",
						} as CSSProperties)
					: undefined
			}
		>
			{currentPath && viewingRevision ? (
				<RevisionDiff
					path={currentPath}
					revision={viewingRevision}
					onBack={() => onViewingRevisionChange(null)}
				/>
			) : null}
			{orderRef.current.map((path) => {
				const visible = path === currentPath && !viewingRevision;
				return (
					<WarmDocument
						key={path}
						path={path}
						active={path === currentPath}
						visible={visible}
						isSingleFile={isSingleFile}
						hasWorkspaceSidecar={hasWorkspaceSidecar}
						notionDatabaseRefreshToken={notionDatabaseRefreshToken}
						onScrollContainerChange={onScrollContainerChange}
						commentsOpen={commentsOpen}
						onCommentsOpenChange={onCommentsOpenChange}
					/>
				);
			})}
			{currentPath ? (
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
			) : null}
		</div>
	);
}

function RevisionDiff({
	path,
	revision,
	onBack,
}: {
	path: string;
	revision: HistoryRevision;
	onBack: () => void;
}) {
	const content = useStoreValue(viewerStore, (viewer) => viewer.content);
	return (
		<RevisionInlineDiffView
			path={path}
			revision={revision}
			currentContent={content}
			onReadRevisionContent={(revisionId) =>
				desktopApi.readRevisionContent(path, revisionId)
			}
			onBack={onBack}
		/>
	);
}

/**
 * One note's editor. The active note reads the live viewer content (per
 * keystroke, isolated here so the App shell does not re-render); a hidden one
 * holds its parked text, so its editor is never reset by the switch.
 */
function WarmDocument({
	path,
	active,
	visible,
	isSingleFile,
	hasWorkspaceSidecar,
	notionDatabaseRefreshToken,
	onScrollContainerChange,
	commentsOpen,
	onCommentsOpenChange,
}: {
	path: string;
	active: boolean;
	visible: boolean;
	isSingleFile: boolean;
	hasWorkspaceSidecar: boolean;
	notionDatabaseRefreshToken: number;
	onScrollContainerChange: (el: HTMLDivElement | null) => void;
	commentsOpen: boolean;
	onCommentsOpenChange: (open: boolean) => void;
}) {
	const liveContent = useStoreValue(viewerStore, (viewer) =>
		viewer.currentPath === path ? viewer.content : null,
	);
	const parkedContent = useStoreValue(
		mountedDocsStore,
		(state) => state.parked[path]?.content ?? null,
	);
	const content = active ? liveContent : (parkedContent ?? liveContent);
	if (content === null) return null;
	return (
		<div
			data-warm-document={visible ? "visible" : "hidden"}
			className={
				visible
					? "flex min-h-0 flex-1 flex-col"
					: // Hidden but laid out: scroll position and editor state survive;
						// inert keeps focus, clicks and shortcuts away from it.
						"invisible absolute inset-0 flex min-h-0 flex-col [content-visibility:hidden]"
			}
			inert={!visible}
			aria-hidden={!visible}
		>
			<DocumentViewer
				path={path}
				content={content}
				active={active && visible}
				notionDatabaseRefreshToken={notionDatabaseRefreshToken}
				onScrollContainerChange={onScrollContainerChange}
				commentsOpen={commentsOpen}
				onCommentsOpenChange={onCommentsOpenChange}
				isSingleFile={isSingleFile}
				hasWorkspaceSidecar={hasWorkspaceSidecar}
			/>
		</div>
	);
}

/** A hidden warm tab still follows disk: an agent's edit lands in its editor at once. */
function useParkedDocWatchers(paths: string[], currentPath: string | null) {
	const key = paths.filter((p) => p !== currentPath).join("\n");
	useEffect(() => {
		if (!key) return;
		const parked = key.split("\n");
		let disposed = false;
		const unwatchers: Array<() => void> = [];
		for (const path of parked) {
			void desktopApi
				.watchPath(path, { recursive: false }, (changed) => {
					if (disposed || !changed.includes(path)) return;
					if (getPendingRenameTarget(path)) return;
					void desktopApi
						.readFileText(path)
						.then((disk) => {
							if (!disposed) handleExternalFileChange(path, disk);
						})
						.catch(() => undefined);
				})
				.then((unwatch) => {
					if (disposed) unwatch();
					else unwatchers.push(unwatch);
				})
				.catch(() => undefined);
		}
		return () => {
			disposed = true;
			for (const unwatch of unwatchers) unwatch();
		};
	}, [key]);
}

/** Module-level so the table/board receive one stable `onOpenDocument`. */
function openDocumentRow(row: DocumentTableRow) {
	void loadPath(row.openPath);
}
