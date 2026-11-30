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
import { createEmbedExtension } from "../editor/EmbedExtension";
import { buildExternalChangeSuggestions } from "../editor/externalChangeDiff";
import {
	handleImageDrop,
	handleImagePaste,
	pickAndInsertImages,
} from "../editor/handleImagePaste";
import { IframeView, toAssetUrl } from "../editor/IframeView";
import { createImageExtension } from "../editor/ImageExtension";
import {
	type GroupSettled,
	placeProposal,
	SuggestionExtension,
} from "../editor/SuggestionExtension";
import { openOrImportNotionMentionPage } from "../fileActions";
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
import { externalChangeRawDialogOpenStore } from "../store/externalChangeUi";
import {
	type ExternalChange,
	viewerStore,
	workspaceStore,
} from "../store/state";
import { AgentHookBar, useAgentHookState } from "./AgentHookBar";
import { NotionDatabaseViewer } from "./NotionDatabaseViewer";
import { SuggestionReviewBar } from "./SuggestionReviewBar";
import { WritingDot } from "./WritingDot";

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
}: {
	path: string;
	content: string;
	notionDatabaseRefreshToken?: number;
	onScrollContainerChange?: (el: HTMLDivElement | null) => void;
	commentsOpen: boolean;
	onCommentsOpenChange: (open: boolean) => void;
	/**
	 * Strict single-file window: skip the comment-thread identity fetch so
	 * merely opening the file never mints a `.mdly` sidecar next to it.
	 * History/comments UI is hidden by the shell in this mode.
	 */
	isSingleFile?: boolean;
}) {
	if (hasHtmlExtension(path)) {
		return (
			<HtmlDocumentViewer
				key={`${path}:${content}`}
				path={path}
				onScrollContainerChange={onScrollContainerChange}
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
				onScrollContainerChange={onScrollContainerChange}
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
			isSingleFile={isSingleFile}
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
	isSingleFile,
}: {
	path: string;
	initialMarkdown: string;
	onScrollContainerChange?: (el: HTMLDivElement | null) => void;
	commentsOpen: boolean;
	onCommentsOpenChange: (open: boolean) => void;
	isSingleFile: boolean;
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
			createImageExtension(path),
			createEmbedExtension({
				workspacePath: workspace.workspacePath,
				filePath: path,
			}),
		],
		[path, workspace.workspacePath],
	);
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
		// Single-file windows never fetch comment identity: resolving it
		// would mint a `.mdly` sidecar next to the opened file.
		if (isSingleFile) return;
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
	}, [isSingleFile, path]);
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
		void desktopApi.setOpenDocumentPath(path);
		return () => {
			void desktopApi.setOpenDocumentPath(null);
		};
	}, [path]);
	const commentOptions = useMemo<CommentOptions | undefined>(() => {
		if (isSingleFile || !commentIdentity) return undefined;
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
			panelOpen: commentsOpen,
			onPanelOpenChange: onCommentsOpenChange,
		};
	}, [
		commentIdentity,
		isSingleFile,
		path,
		commentRefreshSignal,
		commentsOpen,
		onCommentsOpenChange,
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
	// Keyed on the `externalChange` object reference (new per external reload) so
	// local edits or per-hunk Undo do not re-trigger diff computation.
	const externalChange = useStoreValue(
		viewerStore,
		(viewer) => viewer.externalChange,
	);
	const lastAppliedExternalRef = useRef<ExternalChange | null>(null);
	const externalGroupSeqRef = useRef(0);
	const [externalFrontMatterChanged, setExternalFrontMatterChanged] =
		useState(false);
	useEffect(() => {
		if (!liveEditor) return;
		if (externalChange.kind !== "applied") {
			if (lastAppliedExternalRef.current !== null) {
				lastAppliedExternalRef.current = null;
				setExternalFrontMatterChanged(false);
				liveEditor.commands.clearSuggestionsBySource("external");
			}
			return;
		}
		if (lastAppliedExternalRef.current === externalChange) return;
		lastAppliedExternalRef.current = externalChange;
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
	}, [liveEditor, externalChange, initialMarkdown]);
	const openExternalRawDiff = useCallback(() => {
		externalChangeRawDialogOpenStore.set(true);
	}, []);
	const getCurrentMarkdown = useCallback(() => {
		const viewer = viewerStore.get();
		return viewer.currentPath === path ? viewer.content : initialMarkdown;
	}, [path, initialMarkdown]);

	return (
		<>
			<SuggestionReviewBar
				editor={liveEditor}
				onOpenRawDiff={openExternalRawDiff}
				frontMatterChanged={externalFrontMatterChanged}
			/>
			<AgentHookBar
				path={path}
				getMarkdown={getCurrentMarkdown}
				watchers={agentHook.watchers}
				agent={agentHook.agent ?? null}
			/>
			<EditorView
				path={path}
				initialMarkdown={initialMarkdown}
				wikiTargets={wikiTargets}
				extensions={editorExtensions}
				onPaste={handlePaste}
				onDrop={handleDrop}
				onInsertImage={handleInsertImage}
				registerDraftFlush={registerEditorDraftFlush}
				onLocalChange={updateEditorContent}
				onSave={savePathContent}
				onIdleOrForcedCut={handleIdleOrForcedCut}
				onScrollContainerChange={onScrollContainerChange}
				onOpenExternalLink={desktopApi.openExternalUrl}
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
					isSingleFile
						? undefined
						: (actions) => (
								<WritingDot
									editor={liveEditor}
									path={path}
									hasWatcher={agentHook.watchers.length > 0}
									onComment={actions.comment}
								/>
							)
				}
			/>
		</>
	);
}
