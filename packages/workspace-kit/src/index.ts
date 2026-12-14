// Self-compiled Tailwind + component CSS for this package's own UI (navigation
// and the editor surface). Side-effect import so it lands in the bundled
// output; consumers additively import "@mdly/workspace-kit/style.css".
import "./tailwind.css";

// ---- Comments (local doc-comment thread UI, on top of @mdly/doc-comments) ----
export {
	ADD_COMMENT_EVENT,
	buildQuoteAnchor,
	CommentComposer,
	CommentExtension,
	type CommentOptions,
	type CommentThread,
	commentThreadsKey,
	MARGIN_COMMENTS_MEDIA_QUERY,
	type ResolvedThread,
	setCommentThreads,
	type TextAnchor,
	ThreadPanel,
	useCommentThreads,
} from "./comments/index.js";
export { MDLY_AUTHORING_NOTES } from "./engine/authoringNotes.js";
// ---- Engine (Tiptap/ProseMirror Markdown core, zero UI deps) ----
export {
	ColumnExtension,
	ColumnsExtension,
	columnsExtensions,
	columnsGridTemplate,
} from "./engine/Columns.js";
export {
	type EmbedInputResult,
	extractIframeEmbedMarkdown,
	parseEmbedInput,
} from "./engine/embedInput.js";
export { FakeSelectionExtension } from "./engine/FakeSelectionExtension.js";
export {
	combineMarkdownFrontMatter,
	detectFilePropertyType,
	type FileProperty,
	type FilePropertyType,
	isDateString,
	isSimplePropertyKey,
	type ParsedFrontMatter,
	parseDateInput,
	parseMarkdownFrontMatter,
	serializeFrontMatter,
	setMarkdownFrontMatter,
} from "./engine/frontMatter.js";
export { HeadingExtension } from "./engine/Heading.js";
export {
	HtmlCommentBlockExtension,
	HtmlCommentExtension,
} from "./engine/HtmlComment.js";
export {
	iframeEmbedToMarkdown,
	isRemoteIframeSrc,
	isValidIframeEmbedSrc,
	readIframeAttr,
	setIframeAttr,
} from "./engine/IframeEmbed.js";
export {
	createLinkMark,
	getActiveLinkRange,
	getLinkHrefFromAttrs,
	LinkExtension,
	type LinkKind,
} from "./engine/Link.js";
export {
	ListAutoJoinExtension,
	ListItemExtension,
	ListToggleExtension,
	listExtensions,
} from "./engine/List.js";
export {
	type CaretFormattingState,
	getCaretFormattingState,
	MarkdownRolloverExtension,
} from "./engine/MarkdownRolloverExtension.js";
export { MermaidBlockExtension } from "./engine/MermaidBlock.js";
export {
	hasMarkdownExtension,
	stripMarkdownExtension,
	wikiDisplayNameForTarget,
	withMarkdownExtension,
} from "./engine/markdownPath.js";
export { markdownToPlainText } from "./engine/markdownToPlainText.js";
export {
	markdownToTiptapDoc,
	parseImageAltSize,
} from "./engine/markdownToProsemirror.js";
export {
	NotionCalloutExtension,
	NotionEmptyBlockExtension,
	NotionHtmlBlockExtension,
	notionBlockExtensions,
} from "./engine/NotionBlocks.js";
export {
	hasLinkedNotionFrontMatter,
	normalizeNotionMarkdownBody,
} from "./engine/notionMarkdownNormalization.js";
export {
	sliceToMarkdown,
	tiptapDocToMarkdown,
} from "./engine/prosemirrorToMarkdown.js";
export { StoredMarksDecorationExtension } from "./engine/StoredMarksDecorationExtension.js";
export { StrikethroughShortcutExtension } from "./engine/StrikethroughShortcutExtension.js";
export {
	TableCellExtension,
	TableExtension,
	TableHeaderExtension,
	TableRowExtension,
	tableExtensions,
} from "./engine/Table.js";
export {
	isSelectionAtStartOfNode,
	nearestSharedParentOfType,
	parentsOfType,
	textEndPos,
	textStartPos,
} from "./engine/utils.js";
export { DiffChangeRail } from "./history/DiffChangeRail";
export { DiffGroupsView } from "./history/DiffGroupsView";
// ---- History (diff review + revision timeline, on top of @mdly/doc-history) ----
export {
	type ReadRevisionContentResult,
	RevisionDiffView,
	type RevisionDiffViewProps,
} from "./history/RevisionDiffView";
export {
	formatRevisionTime,
	type Revision,
	type RevisionAuthor,
	type RevisionAuthorKind,
	type RevisionCause,
	RevisionList,
	type RevisionListProps,
} from "./history/RevisionList";
export {
	AUTO_GROW_TEXTAREA_CLASS,
	computeAutoGrowHeight,
	useAutoGrowTextarea,
} from "./lib/autoGrow";
// ---- Popup mount-target (theming contract, Phase 2) ----
export {
	PortalContainerProvider,
	type PortalContainerProviderProps,
	usePortalContainer,
} from "./lib/portalContainer";
export { useKeyboardOffset } from "./lib/useKeyboardOffset";
export { MOBILE_MEDIA_QUERY, useMediaQuery } from "./lib/useMediaQuery";
// ---- Navigation (Sidebar, Toolbar, WorkspaceSwitcher, recent files, tags, search) ----
export {
	buildSearchResults,
	buildSidebarSearchIndex,
	type SidebarSearchIndexEntry,
	type SidebarSearchResult,
	searchSidebarFiles,
} from "./nav/buildSearchResults";
export { buildTagCounts, type SidebarTag } from "./nav/buildTagCounts";
export {
	buildTagTree,
	type FlatTagTreeRow,
	flattenTagTree,
	groupFilesByTag,
	type TagTreeNode,
	tagGroupAncestors,
} from "./nav/buildTagTree";
export {
	formatFullDateTime,
	formatRowDate,
	type RowDate,
	type RowDateField,
	rowDate,
} from "./nav/dateLabels";
export { SearchList } from "./nav/SearchList";
export {
	ActionItem,
	ActionsMenu,
	type RecentTagAppearance,
	Sidebar,
	type SidebarFile,
	type SidebarFocusedItem,
	type SidebarFolder,
	SidebarFrame,
	type SidebarHandle,
	type SidebarMoveItemInput,
	type SidebarSortMode,
} from "./nav/Sidebar";
// Also reachable as "@mdly/workspace-kit/search" -- a UI-free entry point for
// consumers that want only the ranking (see vite.config.ts).
export {
	isSubsequence,
	normalizeSearchText,
	scoreText,
} from "./nav/searchScore";
export { TagList, type TagListProps } from "./nav/TagList";
export { NewNoteButton, Toolbar } from "./nav/Toolbar";
export {
	COMPACT_GAP_VAR,
	compactMetaGap,
	DEFAULT_TABLE_BREAKPOINT,
	type FlipSnapshot,
	playFlip,
	type SidebarRowLayout,
	snapshotFlipRects,
	useFlipOnChange,
	useResponsiveRowLayout,
} from "./nav/useResponsiveRowLayout";
export {
	type SwipeNavResult,
	type SwipeNavState,
	useSidebarSwipeNav,
} from "./nav/useSidebarSwipeNav";
export {
	SIDEBAR_VIRTUAL_ROW_HEIGHT,
	useVirtualSidebarRows,
	type VirtualSidebarRow,
} from "./nav/useVirtualSidebarRows";
export { WorkspaceSwitcherMenu } from "./nav/WorkspaceSwitcherMenu";
// ---- Shared primitives ----
export { BottomSheet } from "./primitives/bottomSheet";
export { Button, buttonVariants } from "./primitives/button";
export { Input } from "./primitives/input";
export { Modal } from "./primitives/modal";
export { Separator } from "./primitives/separator";
export { SidePanel } from "./primitives/sidePanel";
// ---- In-document table interactions (pure rewrite rules + their commit path) ----
export {
	deleteTableColumn,
	deleteTableRow,
	moveTableColumn,
	moveTableRow,
	readTableShape,
	type TableShape,
	type TableTransform,
	type TableTransformResult,
	tableTransformTransaction,
} from "./tables/index.js";
// ---- Editor surface (slash menu, format menu, find/replace, TOC, etc.) ----
export {
	EditorView,
	type EditorViewProps,
	type SelectionActions,
	type WikiTarget,
} from "./ui/EditorView";
export { FormattingStatusBar } from "./ui/FormattingStatusBar";
export { LinkCreationGhostExtension } from "./ui/LinkCreationGhostExtension";
export { ZoomViewer, type ZoomViewerProps } from "./ui/MermaidViewer";
export { SmartLinkExtension } from "./ui/SmartLinkExtension";
export { TableOfContentsMenu } from "./ui/TableOfContentsMenu";
export {
	collectTableOfContentsHeadings,
	type TableOfContentsHeading,
	useTocHeadings,
} from "./ui/useTocHeadings";
export { VirtualCursor } from "./ui/VirtualCursor";
export type { VirtualCursorMode } from "./ui/virtualCursorMode";
