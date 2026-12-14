import {
	type CommentOptions,
	EditorView,
	type EditorViewProps,
	type WikiTarget,
	wikiDisplayNameForTarget,
} from "@mdly/workspace-kit";
import { useStoreValue } from "@simplestack/store/react";
import type { Editor } from "@tiptap/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { desktopApi } from "../desktopApi";
import { optionsForKey } from "../documentTable/properties/fieldSettings";
import { fieldSettingsStore } from "../documentTable/properties/fieldSettingsStore";
import { createEmbedExtension } from "../editor/EmbedExtension";
import { buildExternalChangeSuggestions } from "../editor/externalChangeDiff";
import {
	clearFreshContent,
	FRESH_CONTENT_MS,
	FreshContentExtension,
	freshMarksFromChanges,
	showFreshContent,
} from "../editor/FreshContentExtension";
import {
	handleImageDrop,
	handleImagePaste,
	pickAndInsertImages,
} from "../editor/handleImagePaste";
import { IframeView, toAssetUrl } from "../editor/IframeView";
import { createImageExtension } from "../editor/ImageExtension";
import {
	type GroupSettled,
	getSuggestions,
	placeProposal,
	SuggestionExtension,
	suggestionKey,
} from "../editor/SuggestionExtension";
import { openOrImportNotionMentionPage } from "../fileActions";
import { commentFocusRequestStore } from "../inbox/commentFocusStore";
import { hasHtmlExtension, relativeWorkspacePath } from "../lib/filePath";
import { resolveWikiPath } from "../lib/wikiPath";
import { parseNotionDatabaseMetadata } from "../notion/notionDatabase";
import { parseNotionLinkMetadata } from "../notion/notionMarkdown";
import {
	dismissExternalChange,
	loadPath,
	savePathContent,
	updateEditorContent,
} from "../store/actions";
import { registerEditorDraftFlush } from "../store/editorDraft";
import { observeEditorTransactionStorms } from "../store/editorStormDetector";
import {
	closeExternalInlineReview,
	externalChangeInlineRequestStore,
	externalChangeRawDialogOpenStore,
	externalInlineReviewActivePathStore,
} from "../store/externalChangeUi";
import {
	type ExternalChange,
	viewerStore,
	workspaceStore,
} from "../store/state";
import {
	commentsDismissedFor,
	dismissComments,
	rememberSelection,
	shouldAutoOpenComments,
	takeSelection,
} from "../tabs/mountedDocs";
import { takeOpenIntent } from "../tabs/openIntent";
import { AgentHookBar, useAgentHookState } from "./AgentHookBar";
import { NotionDatabaseViewer } from "./NotionDatabaseViewer";
import { SuggestionReviewBar } from "./SuggestionReviewBar";
import { WritingDot } from "./WritingDot";

const NO_EXTERNAL_CHANGE: ExternalChange = { kind: "none" };

const HMR_REV = (() => {
	if (!import.meta.hot) return 0;
	const hotData = import.meta.hot.data as { __editorRev?: number };
	hotData.__editorRev = (hotData.__editorRev ?? 0) + 1;
	return hotData.__editorRev;
})();

export function DocumentViewer({
	path,
	content,
	notionDatabaseRefreshToken = 0,
	onScrollContainerChange,
	commentsOpen,
	onCommentsOpenChange,
	isSingleFile = false,
	hasWorkspaceSidecar = !isSingleFile,
	active = true,
}: {
	/**
	 * False for a background tab's warm editor: mounted (cursor, scroll, undo
	 * kept) but hidden; it must not claim the scroll container, the draft
	 * flush, the open-document slot, focus or any shortcut.
	 */
	active?: boolean;
	path: string;
	content: string;
	notionDatabaseRefreshToken?: number;
	onScrollContainerChange?: (el: HTMLDivElement | null) => void;
	commentsOpen: boolean;
	onCommentsOpenChange: (open: boolean) => void;
	/**
	 * Strict single-file window: no open workspace chrome.
	 */
	isSingleFile?: boolean;
	/**
	 * True when the document is backed by a granted workspace `.mdly` sidecar
	 * (either a workspace window, or a standalone file inside an already-known
	 * workspace). When false, skip the comment-thread identity fetch so merely
	 * opening a loose file never mints a `.mdly` sidecar next to it.
	 */
	hasWorkspaceSidecar?: boolean;
}) {
	if (hasHtmlExtension(path)) {
		return (
			<HtmlDocumentViewer
				key={`${path}:${content}`}
				path={path}
				onScrollContainerChange={active ? onScrollContainerChange : undefined}
			/>
		);
	}

	const notionDatabase = parseNotionDatabaseMetadata(content);
	if (notionDatabase) {
		return (
			<NotionDatabaseViewer
				key={`${path}:${notionDatabase.sourceId}`}
				path={path}
				metadata={notionDatabase}
				refreshToken={notionDatabaseRefreshToken}
				onScrollContainerChange={active ? onScrollContainerChange : undefined}
			/>
		);
	}

	return (
		<MarkdownEditor
			key={`${path}:${HMR_REV}`}
			path={path}
			initialMarkdown={content}
			onScrollContainerChange={onScrollContainerChange}
			commentsOpen={commentsOpen}
			onCommentsOpenChange={onCommentsOpenChange}
			hasWorkspaceSidecar={hasWorkspaceSidecar}
			active={active}
		/>
	);
}

function HtmlDocumentViewer({
	path,
	onScrollContainerChange,
}: {
	path: string;
	onScrollContainerChange?: (el: HTMLDivElement | null) => void;
}) {
	const workspace = useStoreValue(workspaceStore);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		onScrollContainerChange?.(null);
	}, [onScrollContainerChange]);

	return (
		<div className="flex h-full min-h-0 flex-1 overflow-hidden bg-background">
			{error ? (
				<p className="m-0 p-4 text-sm text-destructive">{error}</p>
			) : (
				<IframeView
					className="block min-h-0 flex-1 border-0 bg-card"
					onError={setError}
					src={toAssetUrl(path)}
					style={{ blockSize: "100%", inlineSize: "100%" }}
					title={relativeWorkspacePath(path, workspace.workspacePath)}
					workspacePath={workspace.workspacePath}
				/>
			)}
		</div>
	);
}

function MarkdownEditor({
	path,
	initialMarkdown,
	onScrollContainerChange,
	commentsOpen,
	onCommentsOpenChange,
	hasWorkspaceSidecar,
	active,
}: {
	active: boolean;
	path: string;
	initialMarkdown: string;
	onScrollContainerChange?: (el: HTMLDivElement | null) => void;
	commentsOpen: boolean;
	onCommentsOpenChange: (open: boolean) => void;
	hasWorkspaceSidecar: boolean;
}) {
	const workspace = useStoreValue(workspaceStore);
	const notionAccount =
		parseNotionLinkMetadata(initialMarkdown)?.account ?? null;
	const wikiTargets: WikiTarget[] = useMemo(
		() =>
			workspace.files.map((file) => {
				const target = relativeWorkspacePath(
					file.path,
					workspace.workspacePath,
				);
				return {
					path: file.path,
					target,
					title: wikiDisplayNameForTarget(target),
				};
			}),
		[workspace.files, workspace.workspacePath],
	);
	// Accept/reject of a whole suggestion group goes back to the agent hook,
	// except external disk changes which simply dismiss the external-change pill.
	const onSuggestionSettled = useCallback(
		(settled: GroupSettled) => {
			if (settled.source === "external") {
				dismissExternalChange(path);
				return;
			}
			void desktopApi
				.agentHookDecision(path, {
					accepted: settled.accepted,
					rejected: settled.rejected,
					proposalId: settled.source === "agent" ? settled.groupId : undefined,
					source: settled.source,
					before: settled.before,
					after: settled.after,
				})
				.catch(() => undefined);
		},
		[path],
	);
	const settledRef = useRef(onSuggestionSettled);
	settledRef.current = onSuggestionSettled;
	const editorExtensions = useMemo(
		() => [
			SuggestionExtension.configure({
				onGroupSettled: (settled) => settledRef.current(settled),
			}),
			FreshContentExtension,
			createImageExtension(path),
			createEmbedExtension({
				workspacePath: workspace.workspacePath,
				filePath: path,
			}),
		],
		[path, workspace.workspacePath],
	);
	// ⌘-click on a web link opens the browser; drop the new-tab intent the
	// gesture recorded so it cannot leak into the next note open.
	const openExternalLink = useCallback((href: string) => {
		takeOpenIntent();
		return desktopApi.openExternalUrl(href);
	}, []);
	const handlePaste = useCallback<NonNullable<EditorViewProps["onPaste"]>>(
		(editor, event) => handleImagePaste({ editor, event }),
		[],
	);
	const handleDrop = useCallback<NonNullable<EditorViewProps["onDrop"]>>(
		(editor, event) => handleImageDrop({ editor, event }),
		[],
	);
	const handleInsertImage = useCallback<
		NonNullable<EditorViewProps["onInsertImage"]>
	>((editor) => void pickAndInsertImages(editor), []);
	const openNotionMentionLink = useCallback(
		(href: string) =>
			void openOrImportNotionMentionPage(href, {
				account: notionAccount,
				folderPath: path,
			}),
		[notionAccount, path],
	);
	const openWikiLink = useCallback(
		(target: string) =>
			void loadPath(
				resolveWikiPath({
					target,
					files: workspace.files,
					workspacePath: workspace.workspacePath,
					sourcePath: path,
				}),
			),
		[workspace.files, workspace.workspacePath, path],
	);
	const showEditorMessage = useCallback(
		(message: string, kind: "success" | "error") => {
			if (kind === "success") {
				toast.success(message);
				return;
			}
			toast.error(message);
		},
		[],
	);
	const handleIdleOrForcedCut = useCallback<
		NonNullable<EditorViewProps["onIdleOrForcedCut"]>
	>(
		(cutPath, markdown) =>
			// Both the 3-minute idle timer and the 30-minute-ceiling/file-close
			// forced cut map to the 'idle-session' history cause: the locked
			// revision schema (R3) has no separate 'forced' value, and both are
			// equally an automatic session-boundary capture, distinct from an
			// explicit manual save.
			savePathContent(cutPath, markdown, {
				force: true,
				historyCause: "idle-session",
			}),
		[],
	);
	// Diagnostic: attach the transaction-storm detector to the live editor so a
	// background-OOM loop names its driver on disk. No-ops without the bridge.
	const stormProbeDisposeRef = useRef<(() => void) | null>(null);
	const [liveEditor, setLiveEditor] = useState<Editor | null>(null);
	const handleEditorReady = useCallback<
		NonNullable<EditorViewProps["onEditorReady"]>
	>((editor) => {
		setLiveEditor(editor ?? null);
		stormProbeDisposeRef.current?.();
		stormProbeDisposeRef.current = editor
			? observeEditorTransactionStorms(editor)
			: null;
	}, []);

	// `CommentOptions.docId`/`.currentAuthor` aren't promises, so both must be
	// resolved before `commentOptions` can be built at all -- resolved via one
	// `listCommentThreads` call (folds docId + author identity into a single
	// response instead of two more IPC round-trips). `path` is a stable key
	// here: DocumentViewer remounts this component (via its `key`) on every
	// path change, so this effect only ever runs once per mount. A rejection
	// still resolves `commentIdentity` (see .catch below) so the comment
	// surface mounts into a visible error state (R20) instead of never
	// mounting.
	const [commentIdentity, setCommentIdentity] = useState<{
		docId: string;
		currentAuthor: CommentOptions["currentAuthor"];
	} | null>(null);
	useEffect(() => {
		// Loose single-file windows never fetch comment identity: resolving it
		// would mint a `.mdly` sidecar next to the opened file. Standalone
		// files already inside a granted workspace DO have `hasWorkspaceSidecar`.
		if (!hasWorkspaceSidecar) {
			setCommentIdentity(null);
			return;
		}
		let active = true;
		desktopApi
			.listCommentThreads(path)
			.then(({ docId, currentAuthor }) => {
				if (active) setCommentIdentity({ docId, currentAuthor });
			})
			.catch((err: unknown) => {
				if (!active) return;
				// R20: an unreadable/EACCES comment log must degrade this
				// document's panel to a visible error, not silently vanish the
				// whole comment surface. `docId`/`currentAuthor` are placeholders
				// -- `getThreads` below re-fetches by `path` regardless and its
				// own rejection is what `useCommentThreads` surfaces as `error`.
				toast.error("Failed to load comment threads", {
					description: err instanceof Error ? err.message : String(err),
				});
				setCommentIdentity({
					docId: path,
					currentAuthor: { kind: "human", id: "unknown" },
				});
			});
		return () => {
			active = false;
		};
	}, [hasWorkspaceSidecar, path]);
	// Slice 4: an agent writing a comment through the WebMCP bridge or the local
	// MCP server appends to the log behind this editor's back. `CommentOptions`
	// has always accepted a `refreshSignal` for exactly this, but nothing ever
	// sent one -- so an agent's comment would sit invisible until the document
	// happened to reload for an unrelated reason. The main process now pushes a
	// change event after every agent write; bumping this counter is what makes
	// the panel update live while the user watches.
	const [commentRefreshSignal, setCommentRefreshSignal] = useState(0);
	useEffect(() => {
		return desktopApi.onCommentsChanged((changedPath) => {
			if (changedPath !== path) return;
			setCommentRefreshSignal((signal) => signal + 1);
		});
	}, [path]);
	// Tell the backend which note is open so an agent tool can default to it,
	// and so every agent read can report where the user's attention is. Cleared
	// on unmount: with no editor mounted there is no open document, and a stale
	// value would silently aim an agent's write at a note the user has closed.
	useEffect(() => {
		if (!active) return;
		void desktopApi.setOpenDocumentPath(path);
		return () => {
			void desktopApi.setOpenDocumentPath(null);
		};
	}, [path, active]);
	const commentFocusRequest = useStoreValue(commentFocusRequestStore);
	const focusThreadRequest = useMemo(
		() =>
			active && commentFocusRequest && commentFocusRequest.path === path
				? {
						threadId: commentFocusRequest.threadId,
						nonce: commentFocusRequest.nonce,
					}
				: null,
		[active, commentFocusRequest, path],
	);
	// Comments open by default when the note has open threads (first open,
	// tab return, a comment arriving live); a user close sticks for the note.
	const commentsOpenRef = useRef(commentsOpen);
	commentsOpenRef.current = commentsOpen;
	const activeRef = useRef(active);
	activeRef.current = active;
	const handleOpenThreadCount = useCallback(
		(openThreadCount: number) => {
			// Next frame: on a tab switch MainPanel restores the note's saved
			// flag in a parent effect that runs after this one, and would undo it.
			requestAnimationFrame(() => {
				if (
					activeRef.current &&
					shouldAutoOpenComments({
						openThreadCount,
						open: commentsOpenRef.current,
						dismissed: commentsDismissedFor(path),
					})
				) {
					onCommentsOpenChange(true);
				}
			});
		},
		[path, onCommentsOpenChange],
	);
	const handlePanelOpenChange = useCallback(
		(open: boolean) => {
			if (!open) dismissComments(path);
			onCommentsOpenChange(open);
		},
		[path, onCommentsOpenChange],
	);
	const commentOptions = useMemo<CommentOptions | undefined>(() => {
		if (!hasWorkspaceSidecar || !commentIdentity) return undefined;
		return {
			currentAuthor: commentIdentity.currentAuthor,
			docId: commentIdentity.docId,
			// Resolved fresh at comment time (R10), never cached -- the editor
			// mints new revisions mid-session on its own (idle/forced cuts), so
			// a value snapshotted here would go stale and under-use revision
			// mode for the rest of the session.
			getHeadRevisionId: () =>
				desktopApi
					.getRevisionHistory(path)
					.then((history) =>
						history.length > 0 ? history[history.length - 1].id : null,
					)
					.catch(() => null),
			getThreads: (_docId) =>
				desktopApi.listCommentThreads(path).then((result) => result.threads),
			readRevisionContent: (revisionId) =>
				desktopApi
					.readRevisionContent(path, revisionId)
					.then((result) => (result.status === "ok" ? result.content : null)),
			onOpenThread: (anchor, text) =>
				desktopApi.openCommentThread(path, anchor, text),
			onReply: (threadId, text) =>
				desktopApi.replyToCommentThread(path, threadId, text),
			onResolve: (threadId) => desktopApi.resolveCommentThread(path, threadId),
			onReopen: (threadId) => desktopApi.reopenCommentThread(path, threadId),
			onDelete: (threadId) => desktopApi.deleteCommentThread(path, threadId),
			refreshSignal: commentRefreshSignal,
			// A hidden editor's panel stays shut; its own open state is kept
			// per note by the host and comes back with the tab.
			panelOpen: active && commentsOpen,
			onPanelOpenChange: active ? handlePanelOpenChange : undefined,
			onOpenThreadCount: active ? handleOpenThreadCount : undefined,
			focusThreadRequest,
		};
	}, [
		focusThreadRequest,
		commentIdentity,
		hasWorkspaceSidecar,
		path,
		commentRefreshSignal,
		commentsOpen,
		handlePanelOpenChange,
		handleOpenThreadCount,
		active,
	]);

	// Standalone files too: their stream lives in app data (watch scope "file").
	const agentHook = useAgentHookState(path, true);
	// Agent proposals → inline suggestions, each placed once per mount.
	const placedProposalsRef = useRef(new Set<string>());
	useEffect(() => {
		if (!liveEditor) return;
		for (const proposal of agentHook.proposals) {
			if (placedProposalsRef.current.has(proposal.proposalId)) continue;
			placedProposalsRef.current.add(proposal.proposalId);
			const placed = placeProposal(liveEditor.state.doc, proposal);
			if (!placed.ok) {
				toast.error("Could not place an agent suggestion", {
					description: `${placed.message} (${proposal.find.slice(0, 60)})`,
				});
				// Settle it with the reason so the agent hears back and can retry precisely.
				void desktopApi
					.agentHookDecision(path, {
						accepted: 0,
						rejected: 1,
						proposalId: proposal.proposalId,
						source: "agent",
						before: proposal.find,
						after: proposal.replace,
						reason: placed.reason,
						message: placed.message,
					})
					.catch(() => undefined);
				continue;
			}
			const range = { from: placed.from, to: placed.to };
			liveEditor.commands.addSuggestion({
				groupId: proposal.proposalId,
				source: "agent",
				...range,
				newText: proposal.replace,
				label: proposal.note,
			});
		}
	}, [liveEditor, agentHook.proposals, path]);
	// External disk edits → inline suggestions in the live WYSIWYG editor.
	// Activated when the user clicks "Review external change" in the toolbar
	// (instead of popping up the raw Markdown modal). If inline review is
	// already open and a newer external edit arrives, refresh it in place.
	// The viewer store describes the ACTIVE note only. A hidden editor sees
	// "no change"; its parked change arrives (and fades in) once it is shown.
	const viewerExternalChange = useStoreValue(
		viewerStore,
		(viewer) => viewer.externalChange,
	);
	const externalChange = active ? viewerExternalChange : NO_EXTERNAL_CHANGE;
	const inlineReviewRequest = useStoreValue(externalChangeInlineRequestStore);
	const fieldSettings = useStoreValue(
		fieldSettingsStore,
		(state) => state.settings,
	);
	const propertyOptions = useCallback(
		(key: string) => optionsForKey(fieldSettings, key),
		[fieldSettings],
	);
	const lastHandledSeqRef = useRef(inlineReviewRequest?.seq ?? 0);
	const lastAppliedExternalRef = useRef<ExternalChange | null>(null);
	const lastPreviousContentRef = useRef<string | null>(null);
	const inlineReviewActiveRef = useRef(false);
	const externalGroupSeqRef = useRef(0);
	const [externalFrontMatterChanged, setExternalFrontMatterChanged] =
		useState(false);

	const scrollSuggestionIntoView = useCallback(
		(editor: Editor, id: string | undefined) => {
			if (!id || typeof requestAnimationFrame !== "function") return;
			requestAnimationFrame(() => {
				if (editor.isDestroyed) return;
				const el = editor.view.dom.querySelector(
					`[data-suggestion-id="${id}"]`,
				);
				el?.scrollIntoView({ behavior: "smooth", block: "center" });
			});
		},
		[],
	);

	// 1. Handle explicit clicks on "Review external change" in the toolbar
	//    (works for BOTH live externalChange and 24h history-backed revisions).
	useEffect(() => {
		if (!active || !liveEditor || !inlineReviewRequest) return;
		if (inlineReviewRequest.path !== path) return;
		if (inlineReviewRequest.seq === lastHandledSeqRef.current) return;
		lastHandledSeqRef.current = inlineReviewRequest.seq;

		if (inlineReviewRequest.kind === "close") {
			inlineReviewActiveRef.current = false;
			lastPreviousContentRef.current = null;
			setExternalFrontMatterChanged(false);
			liveEditor.commands.clearSuggestionsBySource("external");
			return;
		}

		const previousContent = inlineReviewRequest.previousContent;

		// Already showing inline review for this exact previousContent -> scroll
		// straight to the active (or first) external hunk.
		if (
			inlineReviewActiveRef.current &&
			lastPreviousContentRef.current === previousContent
		) {
			const existing = getSuggestions(liveEditor.state).filter(
				(c) => c.source === "external",
			);
			if (existing.length > 0) {
				const activeId = suggestionKey.getState(liveEditor.state)?.activeId;
				const targetId = existing.some((c) => c.id === activeId)
					? (activeId ?? existing[0].id)
					: existing[0].id;
				scrollSuggestionIntoView(liveEditor, targetId);
				return;
			}
		}

		lastPreviousContentRef.current = previousContent;
		lastAppliedExternalRef.current =
			externalChange.kind === "applied" ? externalChange : null;
		const groupId = `ext-${++externalGroupSeqRef.current}`;
		const { changes, frontMatterChanged } = buildExternalChangeSuggestions(
			previousContent,
			initialMarkdown,
			liveEditor.state.doc,
			liveEditor.schema,
			groupId,
		);
		setExternalFrontMatterChanged(frontMatterChanged);
		if (changes.length === 0) {
			inlineReviewActiveRef.current = false;
			liveEditor.commands.clearSuggestionsBySource("external");
			// No inline-renderable body diffs (e.g. frontmatter-only change) ->
			// fall back to the raw Markdown diff modal so the click still works.
			externalChangeRawDialogOpenStore.set(true);
			return;
		}
		inlineReviewActiveRef.current = true;
		liveEditor.commands.setAppliedSuggestions("external", changes);
		scrollSuggestionIntoView(liveEditor, changes[0]?.id);
	}, [
		liveEditor,
		inlineReviewRequest,
		path,
		externalChange,
		initialMarkdown,
		scrollSuggestionIntoView,
		active,
	]);

	// 2. Keep live externalChange in sync if inline review is already open and
	//    a newer external edit arrives, or clear when a live externalChange resets.
	useEffect(() => {
		if (!active || !liveEditor) return;
		if (externalChange.kind !== "applied") {
			if (lastAppliedExternalRef.current !== null) {
				lastAppliedExternalRef.current = null;
				lastPreviousContentRef.current = null;
				inlineReviewActiveRef.current = false;
				setExternalFrontMatterChanged(false);
				liveEditor.commands.clearSuggestionsBySource("external");
			}
			return;
		}
		if (
			!inlineReviewActiveRef.current ||
			lastAppliedExternalRef.current === externalChange
		) {
			return;
		}
		lastAppliedExternalRef.current = externalChange;
		lastPreviousContentRef.current = externalChange.previousContent;
		const groupId = `ext-${++externalGroupSeqRef.current}`;
		const { changes, frontMatterChanged } = buildExternalChangeSuggestions(
			externalChange.previousContent,
			initialMarkdown,
			liveEditor.state.doc,
			liveEditor.schema,
			groupId,
		);
		setExternalFrontMatterChanged(frontMatterChanged);
		liveEditor.commands.setAppliedSuggestions("external", changes);
		scrollSuggestionIntoView(liveEditor, changes[0]?.id);
	}, [
		active,
		liveEditor,
		externalChange,
		initialMarkdown,
		scrollSuggestionIntoView,
	]);
	// 3. Every applied external edit briefly fades in its new/changed ranges
	//    (unless the inline review is open: it already highlights them).
	const lastFreshExternalRef = useRef<ExternalChange | null>(null);
	const freshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(
		() => () => {
			if (freshTimerRef.current) clearTimeout(freshTimerRef.current);
		},
		[],
	);
	useEffect(() => {
		if (!active || !liveEditor || externalChange.kind !== "applied") return;
		if (lastFreshExternalRef.current === externalChange) return;
		lastFreshExternalRef.current = externalChange;
		if (inlineReviewActiveRef.current) return;
		const { changes } = buildExternalChangeSuggestions(
			externalChange.previousContent,
			initialMarkdown,
			liveEditor.state.doc,
			liveEditor.schema,
			"fresh",
		);
		const seq = showFreshContent(
			liveEditor.view,
			freshMarksFromChanges(changes, liveEditor.state.doc),
		);
		if (seq === null) return;
		// Not an effect cleanup: unrelated dep changes must not cancel the
		// removal and strand the tint. A newer flash bumps seq instead.
		if (freshTimerRef.current) clearTimeout(freshTimerRef.current);
		freshTimerRef.current = setTimeout(() => {
			freshTimerRef.current = null;
			if (!liveEditor.isDestroyed) clearFreshContent(liveEditor.view, seq);
		}, FRESH_CONTENT_MS);
	}, [active, liveEditor, externalChange, initialMarkdown]);
	// Publish whether external review is showing (any external suggestion in
	// the editor), so the toolbar chip toggles it. Keep/Undo all clear it too.
	useEffect(() => {
		if (!liveEditor) return;
		const sync = () => {
			const showing = getSuggestions(liveEditor.state).some(
				(c) => c.source === "external",
			);
			const active = externalInlineReviewActivePathStore.get();
			if (showing && active !== path)
				externalInlineReviewActivePathStore.set(path);
			else if (!showing && active === path)
				externalInlineReviewActivePathStore.set(null);
		};
		sync();
		liveEditor.on("transaction", sync);
		return () => {
			liveEditor.off("transaction", sync);
			if (externalInlineReviewActivePathStore.get() === path)
				externalInlineReviewActivePathStore.set(null);
		};
	}, [liveEditor, path]);
	const dismissExternalReview = useCallback(() => {
		closeExternalInlineReview(path);
	}, [path]);
	// Warm tab shown again: give it the keyboard back (selection is intact),
	// unless something else (a dialog, the palette, an input) holds focus.
	const wasActiveRef = useRef(active);
	useEffect(() => {
		const becameActive = active && !wasActiveRef.current;
		wasActiveRef.current = active;
		if (!becameActive || !liveEditor || liveEditor.isDestroyed) return;
		const focused = document.activeElement;
		if (
			focused &&
			focused !== document.body &&
			!liveEditor.view.dom.contains(focused)
		)
			return;
		liveEditor.view.focus();
	}, [active, liveEditor]);
	// An editor that falls out of the warm set keeps its selection on file;
	// it comes back when the note is opened again.
	useEffect(() => {
		if (!liveEditor) return;
		const saved = takeSelection(path);
		if (saved) {
			const size = liveEditor.state.doc.content.size;
			if (saved.anchor <= size && saved.head <= size) {
				try {
					liveEditor.commands.setTextSelection({
						from: saved.anchor,
						to: saved.head,
					});
				} catch {
					// Positions no longer valid for this text: keep the default.
				}
			}
		}
		// Tracked live: on unmount the editor may already be destroyed.
		let last = {
			anchor: liveEditor.state.selection.anchor,
			head: liveEditor.state.selection.head,
		};
		const track = () => {
			const { anchor, head } = liveEditor.state.selection;
			last = { anchor, head };
		};
		liveEditor.on("selectionUpdate", track);
		return () => {
			liveEditor.off("selectionUpdate", track);
			rememberSelection(path, last);
		};
	}, [liveEditor, path]);
	const getCurrentMarkdown = useCallback(() => {
		const viewer = viewerStore.get();
		return viewer.currentPath === path ? viewer.content : initialMarkdown;
	}, [path, initialMarkdown]);

	return (
		<>
			{active ? (
				<>
					<SuggestionReviewBar
						editor={liveEditor}
						onDismissExternal={dismissExternalReview}
						frontMatterChanged={externalFrontMatterChanged}
					/>
					<AgentHookBar
						path={path}
						getMarkdown={getCurrentMarkdown}
						watchers={agentHook.watchers}
						agent={agentHook.agent ?? null}
						pendingComments={agentHook.pendingComments ?? 0}
						sidePanelOpen={commentsOpen}
					/>
				</>
			) : null}
			<EditorView
				path={path}
				propertyOptions={propertyOptions}
				initialMarkdown={initialMarkdown}
				wikiTargets={wikiTargets}
				extensions={editorExtensions}
				onPaste={handlePaste}
				onDrop={handleDrop}
				onInsertImage={handleInsertImage}
				// Only the visible editor answers flushEditorDraft(): with warm
				// tabs several editors are mounted, the store reads one draft.
				registerDraftFlush={active ? registerEditorDraftFlush : undefined}
				onLocalChange={updateEditorContent}
				onSave={savePathContent}
				onIdleOrForcedCut={handleIdleOrForcedCut}
				onScrollContainerChange={active ? onScrollContainerChange : undefined}
				onOpenExternalLink={openExternalLink}
				onOpenNotionMentionLink={openNotionMentionLink}
				onOpenWikiLink={openWikiLink}
				onMessage={showEditorMessage}
				onEditorReady={handleEditorReady}
				commentOptions={commentOptions}
				// File name + word count live in the title-bar ⋯ menu (Toolbar).
				hideInfoChips
				tableInteractivity
				// The dot holds every selection action (Comment · Link · tools),
				// replacing the editor's own selection bubble.
				renderSelectionActions={
					hasWorkspaceSidecar
						? (actions) => (
								<WritingDot
									editor={liveEditor}
									path={path}
									hasWatcher={agentHook.watchers.length > 0}
									onComment={actions.comment}
								/>
							)
						: undefined
				}
			/>
		</>
	);
}
