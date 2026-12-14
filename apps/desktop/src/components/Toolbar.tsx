import { Menu } from "@base-ui/react/menu";
import { Button } from "@hubble.md/ui";
import { useStoreValue } from "@simplestack/store/react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import MingcuteCopy2Line from "~icons/mingcute/copy-2-line";
import MingcuteDeleteLine from "~icons/mingcute/delete-line";
import MingcuteFolderOpenLine from "~icons/mingcute/folder-open-line";
import MingcuteHistoryLine from "~icons/mingcute/history-line";
import MingcuteLinkLine from "~icons/mingcute/link-line";
import MingcuteMessage3Line from "~icons/mingcute/message-3-line";
import MingcuteMore2Line from "~icons/mingcute/more-2-line";
import MingcutePinLine from "~icons/mingcute/pin-line";
import { desktopApi } from "../desktopApi";
import type { HistoryRevision } from "../desktopApi/types";
import { WINDOW_BAND_CHIP_CLASS } from "../documentTable/windowChromeInset";
import { hasMarkdownExtension } from "../lib/filePath";
import { findRecentExternalRevision } from "../lib/recentExternalChange";
import { revealFileLabel } from "../lib/revealFile";
import {
	deleteMarkdownFile,
	restoreExternalPreviousContent,
	togglePinnedNote,
	undoExternalChange,
} from "../store/actions";
import {
	closeExternalInlineReview,
	externalChangeRawDialogOpenStore,
	externalInlineReviewActivePathStore,
	externalReviewChipAction,
	requestExternalInlineReview,
} from "../store/externalChangeUi";
import {
	currentPathStore,
	viewerStore,
	workspacePathStore,
	workspaceStore,
} from "../store/state";
import { BAND_PILL_ATTR } from "../tabs/bandLayout";
import { BacklinksSubmenu } from "./BacklinksSubmenu";
import { ExternalChangeReviewDialog } from "./ExternalChangeReviewDialog";

type NotionSyncMode = "none" | "page" | "database";

// Shared segment style for the title-bar pill: flat until hovered, no border;
// text segments take the 14px control radius, icon segments are circles.
const PILL_SEGMENT_CLASS =
	"pointer-events-auto text-muted-foreground hover:bg-accent hover:text-foreground";

export function Toolbar({
	isSingleFile,
	hasWorkspaceSidecar = !isSingleFile,
	onOpenNotionPage,
	onOpenNotionInBrowser,
	onPushNotionPage,
	onRefreshNotionPage,
	onReimportDoc,
	onMoveCurrentFile,
	onOpenRevisionHistory,
	onOpenComments,
	notionSyncMode,
	docImported,
}: {
	/** Strict single-file window: no workspace, so workspace-only actions hide. */
	isSingleFile: boolean;
	/**
	 * True when the current document is backed by a granted workspace `.mdly`
	 * sidecar (either a workspace window, or a standalone file inside an
	 * already-known workspace). Controls revision history and comments.
	 */
	hasWorkspaceSidecar?: boolean;
	scrollContainer: HTMLDivElement | null;
	onOpenNotionPage: () => void;
	onOpenNotionInBrowser: () => void;
	onPushNotionPage: () => void;
	onRefreshNotionPage: () => void;
	onReimportDoc: () => void;
	onMoveCurrentFile: () => void;
	onOpenRevisionHistory: () => void;
	onOpenComments: () => void;
	notionSyncMode: NotionSyncMode;
	docImported: boolean;
}) {
	const workspacePath = useStoreValue(workspacePathStore);
	const currentPath = useStoreValue(currentPathStore);
	const reviewActivePath = useStoreValue(externalInlineReviewActivePathStore);
	const externalChange = useStoreValue(
		viewerStore,
		(viewer) => viewer.externalChange,
	);
	const currentContent = useStoreValue(viewerStore, (viewer) => viewer.content);
	const diskContent = useStoreValue(
		viewerStore,
		(viewer) => viewer.diskContent,
	);
	const hasAppliedChange = externalChange.kind === "applied";
	const [recentExternalRev, setRecentExternalRev] =
		useState<HistoryRevision | null>(null);
	const [historyPreviousContent, setHistoryPreviousContent] = useState<
		string | null
	>(null);
	const reviewOpen = useStoreValue(externalChangeRawDialogOpenStore);
	const setReviewOpen = (open: boolean) =>
		externalChangeRawDialogOpenStore.set(open);
	const [pendingSyncCount, setPendingSyncCount] = useState(0);
	// The review dialog is scoped to the document it was opened for (R27's
	// per-document scoping precedent, same as the history/comments panels in
	// App.tsx). Without this, switching to a different note while the dialog
	// is open would leave it open and silently retarget it at the new note's
	// externalChange/content -- a dialog the user never asked to open for
	// that note, potentially with an "Undo" that reverts a change they never
	// reviewed.
	// biome-ignore lint/correctness/useExhaustiveDependencies: currentPath is the reset signal, not read in the body.
	useEffect(() => {
		externalChangeRawDialogOpenStore.set(false);
	}, [currentPath]);

	// Keep "Review external change" visible for 24h after any external write
	// to this file, even across saves, note switches, or restarts.
	// biome-ignore lint/correctness/useExhaustiveDependencies: externalChange and diskContent trigger re-checks when the file updates.
	useEffect(() => {
		if (
			!currentPath ||
			!hasWorkspaceSidecar ||
			!hasMarkdownExtension(currentPath)
		) {
			setRecentExternalRev(null);
			return;
		}
		let cancelled = false;
		desktopApi
			.getRevisionHistory(currentPath)
			.then((history) => {
				if (cancelled) return;
				setRecentExternalRev(findRecentExternalRevision(history));
			})
			.catch(() => {
				if (!cancelled) setRecentExternalRev(null);
			});
		return () => {
			cancelled = true;
		};
	}, [currentPath, hasWorkspaceSidecar, externalChange, diskContent]);

	useEffect(() => {
		if (!reviewOpen || hasAppliedChange || !currentPath || !recentExternalRev) {
			setHistoryPreviousContent(null);
			return;
		}
		if (recentExternalRev.prev === null) {
			setHistoryPreviousContent("");
			return;
		}
		let cancelled = false;
		setHistoryPreviousContent(null);
		desktopApi
			.readRevisionContent(currentPath, recentExternalRev.prev)
			.then((result) => {
				if (cancelled) return;
				if (result.status === "ok") {
					setHistoryPreviousContent(result.content);
				} else {
					toast.error("Couldn't load previous version");
					externalChangeRawDialogOpenStore.set(false);
				}
			})
			.catch(() => {
				if (!cancelled) {
					toast.error("Couldn't load previous version");
					externalChangeRawDialogOpenStore.set(false);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [reviewOpen, hasAppliedChange, currentPath, recentExternalRev]);

	// Passive pending-folders badge (D-LW5): Settings is somewhere you have
	// to go look, so the main window surfaces the count. Read-only — it never
	// starts or stops sync.
	useEffect(() => {
		if (!workspacePath) {
			setPendingSyncCount(0);
			return;
		}
		let cancelled = false;
		void desktopApi
			.getCloudSyncState(workspacePath)
			.then((initial) => {
				if (!cancelled)
					setPendingSyncCount(initial.pendingFolders?.length ?? 0);
			})
			.catch(() => {});
		let unsubscribe: (() => void) | undefined;
		void desktopApi
			.onCloudSyncStatusChange(workspacePath, () => {
				if (cancelled) return;
				void desktopApi
					.getCloudSyncState(workspacePath)
					.then((next) => {
						if (!cancelled)
							setPendingSyncCount(next.pendingFolders?.length ?? 0);
					})
					.catch(() => {});
			})
			.then((fn) => {
				if (cancelled) fn();
				else unsubscribe = fn;
			});
		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, [workspacePath]);

	// Single-file windows keep the note-action pill (history, comments,
	// reveal, copy path) but none of the workspace-only chrome. With neither,
	// there is nothing to act on.
	if (!workspacePath && !currentPath) return null;

	const reviewShowing = !!currentPath && reviewActivePath === currentPath;
	const showReviewChip = hasAppliedChange || recentExternalRev !== null;
	const dialogPreviousContent =
		hasAppliedChange && externalChange.kind === "applied"
			? externalChange.previousContent
			: historyPreviousContent;

	async function handleReviewExternalChangeClick() {
		if (!currentPath) return;
		if (externalReviewChipAction(reviewActivePath, currentPath) === "close") {
			closeExternalInlineReview(currentPath);
			return;
		}
		if (hasAppliedChange && externalChange.kind === "applied") {
			requestExternalInlineReview(currentPath, externalChange.previousContent);
			return;
		}
		if (!recentExternalRev) return;
		if (recentExternalRev.prev === null) {
			requestExternalInlineReview(currentPath, "");
			return;
		}
		try {
			const result = await desktopApi.readRevisionContent(
				currentPath,
				recentExternalRev.prev,
			);
			if (result.status === "ok") {
				requestExternalInlineReview(currentPath, result.content);
			} else {
				toast.error("Couldn't load previous version");
			}
		} catch {
			toast.error("Couldn't load previous version");
		}
	}

	return (
		<>
			<div
				className="desktop-window-no-drag mdly-window-band-pill pointer-events-none fixed end-3 z-30"
				{...{ [BAND_PILL_ATTR]: "" }}
			>
				<div
					className={`pointer-events-auto flex items-center gap-0.5 p-0.5 ${WINDOW_BAND_CHIP_CLASS}`}
				>
					{showReviewChip && (
						<>
							<Button
								variant="ghost"
								size="sm"
								className={PILL_SEGMENT_CLASS}
								aria-pressed={reviewShowing}
								title={
									reviewShowing
										? "Hide external change review"
										: "Show external change review"
								}
								onClick={() => void handleReviewExternalChangeClick()}
							>
								{reviewShowing
									? "Hide external change"
									: "Review external change"}
							</Button>
							<PillDivider />
						</>
					)}
					{pendingSyncCount > 0 && (
						<>
							<span
								className={`${PILL_SEGMENT_CLASS} cursor-default rounded-mdly-control [padding-inline:0.625rem] [padding-block:0.375rem] text-[11px]`}
								title={`${pendingSyncCount} folder${pendingSyncCount === 1 ? "" : "s"} waiting for sync approval — see Settings → Cloud Sync`}
							>
								Sync: {pendingSyncCount} pending
							</span>
							<PillDivider />
						</>
					)}
					<NoteActionsMenu
						path={currentPath ?? null}
						content={currentContent}
						canMoveFile={!isSingleFile}
						hideHistoryItems={!hasWorkspaceSidecar}
						onOpenNotionPage={onOpenNotionPage}
						onOpenNotionInBrowser={onOpenNotionInBrowser}
						onPushNotionPage={onPushNotionPage}
						onRefreshNotionPage={onRefreshNotionPage}
						onReimportDoc={onReimportDoc}
						onMoveFile={onMoveCurrentFile}
						onOpenRevisionHistory={onOpenRevisionHistory}
						onOpenComments={onOpenComments}
						notionSyncMode={notionSyncMode}
						docImported={docImported}
					/>
				</div>
			</div>
			{showReviewChip && dialogPreviousContent !== null && (
				<ExternalChangeReviewDialog
					open={reviewOpen}
					onOpenChange={setReviewOpen}
					previousContent={dialogPreviousContent}
					currentContent={currentContent}
					onUndo={() => {
						if (hasAppliedChange) {
							void undoExternalChange();
						} else if (currentPath) {
							void restoreExternalPreviousContent(
								currentPath,
								dialogPreviousContent,
							);
						}
					}}
				/>
			)}
		</>
	);
}

function PillDivider() {
	return <div aria-hidden="true" className="w-0.5 shrink-0" />;
}

function NoteActionsMenu({
	path,
	canMoveFile,
	hideHistoryItems,
	onOpenNotionPage,
	onOpenNotionInBrowser,
	onPushNotionPage,
	onRefreshNotionPage,
	onReimportDoc,
	onMoveFile,
	onOpenRevisionHistory,
	onOpenComments,
	notionSyncMode,
	docImported,
	content,
}: {
	path: string | null;
	/** Open document text; counted only while the menu is open. */
	content: string;
	/** False in single-file windows: there is no workspace to move within. */
	canMoveFile: boolean;
	/**
	 * True in single-file windows: revision history and comments are
	 * unavailable there (their sidecars would have to live next to the file),
	 * so their menu entries hide instead of opening empty panels.
	 */
	hideHistoryItems: boolean;
	onOpenNotionPage: () => void;
	onOpenNotionInBrowser: () => void;
	onPushNotionPage: () => void;
	onRefreshNotionPage: () => void;
	onReimportDoc: () => void;
	onMoveFile: () => void;
	onOpenRevisionHistory: () => void;
	onOpenComments: () => void;
	notionSyncMode: NotionSyncMode;
	docImported: boolean;
}) {
	const pinned = useStoreValue(workspaceStore, (workspace) =>
		path ? workspace.pinnedNotes.includes(path) : false,
	);
	const [countMode, setCountMode] = useState<"words" | "chars">("words");

	async function revealFile() {
		if (!path) return;
		try {
			await desktopApi.revealFile(path);
		} catch {
			toast.error("Failed to reveal file");
		}
	}

	async function copyFilePath() {
		if (!path) return;
		try {
			await navigator.clipboard.writeText(path);
			toast.success("File path copied");
		} catch {
			toast.error("Failed to copy file path");
		}
	}

	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<Button
						variant="ghost"
						size="icon-sm"
						className={PILL_SEGMENT_CLASS}
						aria-label="Note actions"
						title="Note actions"
					/>
				}
			>
				<MingcuteMore2Line className="size-4" />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner
					className="z-50"
					align="end"
					side="bottom"
					sideOffset={4}
				>
					<Menu.Popup className="w-44 origin-(--transform-origin) rounded-[18px] bg-popover shadow-overlay p-1 text-[11px] text-popover-foreground outline-hidden transition-[transform,opacity] data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
						{path ? (
							<>
								<div
									className="truncate [padding-block:0.375rem] [padding-inline:0.5rem] text-[11px] font-medium text-foreground"
									title={path}
								>
									{fileNameFromPath(path)}
								</div>
								<Menu.Item
									className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] text-muted-foreground outline-hidden select-none data-highlighted:bg-accent"
									closeOnClick={false}
									title={
										countMode === "words"
											? "Show character count"
											: "Show word count"
									}
									onClick={() =>
										setCountMode((mode) =>
											mode === "words" ? "chars" : "words",
										)
									}
								>
									<span className="min-w-0 flex-1">
										{countMode === "words"
											? `${countWords(content)} words`
											: `${content.length} characters`}
									</span>
								</Menu.Item>
								<Menu.Separator className="my-1 h-px bg-transparent" />
							</>
						) : null}
						<Menu.Item
							className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] outline-hidden select-none data-highlighted:bg-accent"
							onClick={onOpenNotionPage}
						>
							<MingcuteLinkLine className="size-3 shrink-0" />
							<span className="min-w-0 flex-1">Open Notion page</span>
						</Menu.Item>
						{notionSyncMode !== "none" ? (
							<>
								<Menu.Separator className="my-1 h-px bg-transparent" />
								<Menu.Item
									className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] outline-hidden select-none data-highlighted:bg-accent"
									onClick={onOpenNotionInBrowser}
								>
									<MingcuteLinkLine className="size-3 shrink-0" />
									<span className="min-w-0 flex-1">Open in Notion</span>
								</Menu.Item>
								{notionSyncMode === "page" ? (
									<Menu.Item
										className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] outline-hidden select-none data-highlighted:bg-accent"
										onClick={onPushNotionPage}
									>
										<MingcuteLinkLine className="size-3 shrink-0" />
										<span className="min-w-0 flex-1">Push to Notion</span>
									</Menu.Item>
								) : null}
								<Menu.Item
									className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] outline-hidden select-none data-highlighted:bg-accent"
									onClick={onRefreshNotionPage}
								>
									<MingcuteLinkLine className="size-3 shrink-0" />
									<span className="min-w-0 flex-1">Refresh from Notion</span>
								</Menu.Item>
							</>
						) : null}
						{docImported ? (
							<>
								<Menu.Separator className="my-1 h-px bg-transparent" />
								<Menu.Item
									className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] outline-hidden select-none data-highlighted:bg-accent"
									onClick={onReimportDoc}
								>
									<MingcuteLinkLine className="size-3 shrink-0" />
									<span className="min-w-0 flex-1">Re-import from source</span>
								</Menu.Item>
							</>
						) : null}
						{path ? (
							<Menu.Separator className="my-1 h-px bg-transparent" />
						) : null}
						{path ? (
							<>
								<Menu.Item
									className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] outline-hidden select-none data-highlighted:bg-accent"
									onClick={() => void revealFile()}
								>
									<MingcuteFolderOpenLine className="size-3 shrink-0" />
									<span className="min-w-0 flex-1">
										{revealFileLabel(desktopApi.platform)}
									</span>
									<ShortcutHint>⌘⌥R</ShortcutHint>
								</Menu.Item>
								{canMoveFile ? (
									<Menu.Item
										className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] outline-hidden select-none data-highlighted:bg-accent"
										onClick={onMoveFile}
									>
										<MingcuteFolderOpenLine className="size-3 shrink-0" />
										<span className="min-w-0 flex-1">Move to...</span>
									</Menu.Item>
								) : null}
								{canMoveFile ? (
									<Menu.Item
										className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] outline-hidden select-none data-highlighted:bg-accent"
										onClick={() => void togglePinnedNote(path)}
									>
										<MingcutePinLine className="size-3 shrink-0" />
										<span className="min-w-0 flex-1">
											{pinned ? "Unpin" : "Pin"}
										</span>
									</Menu.Item>
								) : null}
								<Menu.Item
									className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] outline-hidden select-none data-highlighted:bg-accent"
									onClick={() => void copyFilePath()}
								>
									<MingcuteCopy2Line className="size-3 shrink-0" />
									<span className="min-w-0 flex-1">Copy file path</span>
									<ShortcutHint>⌘⇧C</ShortcutHint>
								</Menu.Item>
								{hideHistoryItems ? null : (
									<>
										<Menu.Item
											className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] outline-hidden select-none data-highlighted:bg-accent"
											onClick={onOpenRevisionHistory}
										>
											<MingcuteHistoryLine className="size-3 shrink-0" />
											<span className="min-w-0 flex-1">
												View revision history
											</span>
										</Menu.Item>
										<Menu.Item
											className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] outline-hidden select-none data-highlighted:bg-accent"
											onClick={onOpenComments}
										>
											<MingcuteMessage3Line className="size-3 shrink-0" />
											<span className="min-w-0 flex-1">View comments</span>
										</Menu.Item>
									</>
								)}
								{canMoveFile ? <BacklinksSubmenu path={path} /> : null}
								{canMoveFile ? (
									<Menu.Item
										className="flex w-full cursor-pointer items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem] text-start text-[11px] text-destructive outline-hidden select-none data-highlighted:bg-accent"
										onClick={() => void deleteMarkdownFile(path)}
									>
										<MingcuteDeleteLine className="size-3 shrink-0" />
										<span className="min-w-0 flex-1">Delete</span>
									</Menu.Item>
								) : null}
							</>
						) : null}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

function fileNameFromPath(path: string) {
	return path.split(/[\\/]/).pop() || path;
}

function countWords(text: string) {
	const trimmed = text.trim();
	return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

function ShortcutHint({ children }: { children: string }) {
	return (
		<span
			className="ms-auto shrink-0 text-[11px] leading-none text-muted-foreground/60"
			aria-hidden="true"
		>
			{children}
		</span>
	);
}
