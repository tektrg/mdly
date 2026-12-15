import {
	type ReactNode,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
// @ts-expect-error The kit does not ship react-dom types (same precedent as TableValuePicker).
import { createPortal } from "react-dom";
import MingcuteCloseLine from "~icons/mingcute/close-line";
import {
	AUTO_GROW_TEXTAREA_CLASS,
	useAutoGrowTextarea,
} from "../lib/autoGrow.js";
import { MOBILE_MEDIA_QUERY, useMediaQuery } from "../lib/useMediaQuery.js";
import { BottomSheet } from "../primitives/bottomSheet.js";
import { Button } from "../primitives/button.js";
import { SidePanel } from "../primitives/sidePanel.js";
import { CommentMarkdown } from "./CommentMarkdown.js";
import { layoutThreads } from "./layoutThreads.js";
import {
	isSubmitShortcut,
	SUBMIT_SHORTCUT_ARIA,
	SUBMIT_SHORTCUT_HINT,
} from "./submitShortcut.js";
import type { CommentAuthor, CommentThreadEvent, TextAnchor } from "./types.js";
import type { ResolvedThread } from "./useCommentThreads.js";
import { visibleReplies } from "./visibleReplies.js";

function authorLabel(author: CommentAuthor): string {
	return author.label ?? author.id;
}

function eventVerb(kind: CommentThreadEvent["kind"]): string {
	switch (kind) {
		case "thread-opened":
			return "opened";
		case "replied":
			return "replied";
		case "resolved":
			return "resolved";
		case "reopened":
			return "reopened";
		case "deleted":
			return "deleted";
		default:
			return kind;
	}
}

/** Max collapsed chars kept in the DOM before CSS line-clamp takes over visually. */
export const MAX_PANEL_QUOTE_CHARS = 180;

/**
 * Collapses newlines/tabs/runs of whitespace to single spaces and truncates
 * at a word boundary with an ellipsis, so a long selection reads as one
 * short quoted line above its thread instead of blowing out the sidebar.
 */
export function formatQuoteForPanel(quote: string): string {
	const collapsed = quote.replace(/\s+/g, " ").trim();
	if (collapsed.length <= MAX_PANEL_QUOTE_CHARS) return collapsed;
	const sliced = collapsed.slice(0, MAX_PANEL_QUOTE_CHARS);
	const lastSpace = sliced.lastIndexOf(" ");
	const cutAt = lastSpace > 80 ? lastSpace : MAX_PANEL_QUOTE_CHARS;
	return `${sliced.slice(0, cutAt).trimEnd()}…`;
}

function ThreadLogLine({
	by,
	verb,
	text,
}: {
	by: CommentAuthor;
	verb: string;
	text?: string;
}) {
	return (
		<li className="flex flex-col gap-0.5 text-[12px]" data-comment-log-line>
			<span className="text-muted-foreground">
				<span className="font-semibold text-mdly-strong">
					{authorLabel(by)}
				</span>{" "}
				{verb}
			</span>
			{text ? (
				<div data-comment-log-text>
					<CommentMarkdown text={text} />
				</div>
			) : null}
		</li>
	);
}

/**
 * Composer for a brand-new thread, pinned above the thread list while
 * `ThreadPanel`'s `composing` prop is set. Same visual weight as `ThreadItem`'s
 * own reply box below. The quote is shown read-only for context -- the
 * document-side highlight for this exact range is a separate decoration
 * (`pm-comment-mark-pending`, set by the wiring layer via
 * `setPendingCommentAnchor`), since the panel has no access to the editor.
 *
 * The draft text itself is *not* local state here (see the `draft`/
 * `onDraftChange` props): `ThreadPanel` swaps between rendering this inside a
 * `SidePanel` or a `BottomSheet` depending on viewport width, and crossing
 * that breakpoint mid-draft unmounts/remounts this whole component (the two
 * wrap children in different underlying Dialog trees) -- local state here
 * would silently wipe whatever the user had typed. Lifting the text up to
 * `ThreadPanel`, which never itself remounts on that switch, keeps it alive
 * across a resize.
 */
function NewThreadComposer({
	quoteText,
	draft,
	onDraftChange,
	submitting,
	onSubmittingChange,
	error,
	onErrorChange,
	onSubmit,
	onCancel,
	focusKey,
}: {
	/** Changes identity on every new compose request, re-focusing the box even when it is already mounted (e.g. ⌥⌘M on a second selection). */
	focusKey?: unknown;
	quoteText: string;
	draft: string;
	onDraftChange: (value: string) => void;
	submitting: boolean;
	onSubmittingChange: (value: boolean) => void;
	error: string | null;
	onErrorChange: (value: string | null) => void;
	onSubmit: (text: string) => Promise<void>;
	onCancel: () => void;
}) {
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);

	// Lands the keyboard in the compose box the moment it opens -- mirrors
	// the old `CommentComposer`'s own auto-focus behavior for its inline
	// textarea, now that this composer replaces it. Also refires after a
	// mobile/desktop remount, which re-focuses the (now-remounted) textarea --
	// desirable, since the draft text itself survives that remount via the
	// lifted state above.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `focusKey` is the re-focus trigger.
	useEffect(() => {
		textareaRef.current?.focus({ preventScroll: true });
	}, [focusKey]);
	useAutoGrowTextarea(textareaRef, draft);

	const handleSubmit = () => {
		const text = draft.trim();
		if (!text || submitting) return;
		onSubmittingChange(true);
		onErrorChange(null);
		onSubmit(text).then(
			() => {
				onDraftChange("");
				onSubmittingChange(false);
			},
			(err: unknown) => {
				onSubmittingChange(false);
				onErrorChange(err instanceof Error ? err.message : String(err));
			},
		);
	};

	return (
		<div
			className="flex flex-col gap-2 rounded-mdly-control bg-foreground/[0.05] p-2.5"
			data-new-thread-composer
		>
			{quoteText ? (
				<blockquote
					className="m-0 rounded-[10px] bg-foreground/[0.05] px-2.5 py-1.5 text-[12px] text-muted-foreground italic"
					data-new-thread-quote
				>
					{quoteText}
				</blockquote>
			) : null}
			<textarea
				ref={textareaRef}
				className={`min-h-14 w-full resize-none rounded-mdly-control bg-card px-3 py-2 text-[12px] outline-hidden placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-mdly-ink/[0.08] disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-11 max-md:text-base ${AUTO_GROW_TEXTAREA_CLASS}`}
				data-new-thread-textarea
				disabled={submitting}
				placeholder="Add a comment..."
				value={draft}
				onChange={(event) => {
					onDraftChange(event.target.value);
					onErrorChange(null);
				}}
				onKeyDown={(event) => {
					if (!isSubmitShortcut(event.nativeEvent)) return;
					// No newline, and no editor/global Mod-Enter handler sees it.
					event.preventDefault();
					event.stopPropagation();
					handleSubmit();
				}}
			/>
			{error ? (
				<p className="m-0 text-destructive text-xs" data-new-thread-error>
					{error}
				</p>
			) : null}
			<div className="flex items-center gap-2">
				<Button
					type="button"
					variant="ink"
					size="sm"
					data-new-thread-submit
					title={`Post (${SUBMIT_SHORTCUT_HINT})`}
					aria-keyshortcuts={SUBMIT_SHORTCUT_ARIA}
					disabled={submitting || draft.trim().length === 0}
					onClick={handleSubmit}
				>
					Post
				</Button>
				<Button
					type="button"
					variant="soft"
					size="sm"
					data-new-thread-cancel
					disabled={submitting}
					onClick={onCancel}
				>
					Cancel
				</Button>
			</div>
		</div>
	);
}

/** Exported as part of this package's public surface (see `index.ts`) so a host can render this same thread markup (reply/resolve/reopen/delete) outside `ThreadPanel` if it ever needs to, without duplicating it. */
export function ThreadItem({
	thread,
	focused,
	onReply,
	onResolve,
	onReopen,
	onDelete,
	onJumpToThread,
	variant = "panel",
	focusReplyKey,
}: {
	thread: ResolvedThread;
	focused: boolean;
	/** A new value focuses the reply box (comment opened from its highlight); selection alone never does. */
	focusReplyKey?: number;
	/** `margin`: a standalone card floating beside the text (no panel behind it). */
	variant?: "panel" | "margin";
	onReply: (threadId: string, text: string) => Promise<void>;
	onResolve: (threadId: string) => Promise<void>;
	onReopen: (threadId: string) => Promise<void>;
	// Optional (mirrors CommentOptions.onDelete): hosts that haven't wired
	// deletion get a thread without a Delete button, never a crash.
	onDelete?: (threadId: string) => Promise<void>;
	onJumpToThread?: (threadId: string) => void;
}) {
	const [draft, setDraft] = useState("");
	const replyRef = useRef<HTMLTextAreaElement | null>(null);
	useAutoGrowTextarea(replyRef, draft);
	const [actionError, setActionError] = useState<string | null>(null);
	const [confirmingDelete, setConfirmingDelete] = useState(false);
	// Collapsed to the latest replies; stays expanded while selected or while
	// a reply is being typed, and re-collapses once the thread loses both.
	const [expanded, setExpanded] = useState(false);
	const replying = draft.trim().length > 0;
	useEffect(() => {
		if (!focused && !replying) setExpanded(false);
	}, [focused, replying]);
	const { hiddenCount, shown: shownEvents } = visibleReplies(
		thread.events,
		expanded,
	);
	useEffect(() => {
		if (focusReplyKey === undefined) return;
		replyRef.current?.focus({ preventScroll: true });
	}, [focusReplyKey]);
	const isResolved = thread.state === "resolved";
	const isOrphaned = thread.anchorResolution.status === "orphaned";

	const describeError = (err: unknown): string =>
		err instanceof Error ? err.message : String(err);

	const submitReply = () => {
		const text = draft.trim();
		if (!text) return;
		onReply(thread.id, text).then(
			() => {
				setDraft("");
				setActionError(null);
			},
			(err: unknown) => setActionError(describeError(err)),
		);
	};

	const handleResolve = () => {
		onResolve(thread.id).then(
			() => setActionError(null),
			(err: unknown) => setActionError(describeError(err)),
		);
	};

	const handleReopen = () => {
		onReopen(thread.id).then(
			() => setActionError(null),
			(err: unknown) => setActionError(describeError(err)),
		);
	};

	const handleDeleteRequest = () => {
		setActionError(null);
		setConfirmingDelete(true);
	};

	const handleDeleteConfirm = () => {
		if (!onDelete) {
			setConfirmingDelete(false);
			return;
		}
		onDelete(thread.id).then(
			() => {
				setActionError(null);
				setConfirmingDelete(false);
			},
			(err: unknown) => setActionError(describeError(err)),
		);
	};

	const handleDeleteCancel = () => {
		setConfirmingDelete(false);
		setActionError(null);
	};

	return (
		<li
			className={
				variant === "margin"
					? MARGIN_CARD_CLASS
					: "flex flex-col gap-2 rounded-mdly-control bg-foreground/[0.04] p-2.5 transition-[background-color] duration-150 ease-snappy data-[thread-focused=true]:bg-foreground/[0.08] data-[thread-state=resolved]:opacity-80 motion-reduce:transition-none"
			}
			data-comment-thread
			data-thread-id={thread.id}
			onBlur={(event) => {
				// Expanded without selecting it: collapse once focus leaves the card.
				if (focused || replying) return;
				const next = event.relatedTarget;
				if (next instanceof Node && event.currentTarget.contains(next)) return;
				setExpanded(false);
			}}
			data-thread-focused={focused}
			data-thread-state={thread.state}
		>
			{/* biome-ignore lint/a11y/useSemanticElements: the jump target wraps block content (badge row, body, meta divs), which is invalid inside a <button>. */}
			<div
				className="flex cursor-pointer flex-col gap-2 rounded-mdly-control outline-hidden focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20"
				data-thread-jump-target
				data-thread-id={thread.id}
				role="button"
				tabIndex={onJumpToThread ? 0 : -1}
				aria-label="Scroll to this comment in the document"
				onClick={() => onJumpToThread?.(thread.id)}
				onKeyDown={(event) => {
					if (event.key !== "Enter" && event.key !== " ") return;
					event.preventDefault();
					onJumpToThread?.(thread.id);
				}}
			>
				{/* Only when there is a badge: an empty row would add a stray gap. */}
				{isOrphaned ? (
					<div className="flex items-center gap-2">
						<span
							className="rounded-full bg-mdly-selected px-2 py-0.5 font-medium text-[10px] text-muted-foreground"
							data-orphaned-badge
						>
							orphaned
						</span>
					</div>
				) : null}
				{thread.opener.anchor.quote.trim() ? (
					<blockquote
						className="m-0 rounded-[10px] bg-foreground/[0.05] px-2.5 py-1.5 text-[12px] text-muted-foreground wrap-break-word"
						data-thread-quote
						data-thread-id={thread.id}
						title={thread.opener.anchor.quote.replace(/\s+/g, " ").trim()}
					>
						{/* Clamp an inner span: clamping the padded box leaks half a 4th line into the padding. */}
						<span className="line-clamp-3">
							{formatQuoteForPanel(thread.opener.anchor.quote)}
						</span>
					</blockquote>
				) : null}
				<ul className="m-0 flex list-none flex-col gap-1.5 p-0">
					<ThreadLogLine
						by={thread.opener.by}
						verb="opened"
						text={thread.opener.text}
					/>
					{hiddenCount > 0 ? (
						<li>
							<button
								type="button"
								className="rounded-mdly-control px-1 text-[12px] text-muted-foreground hover:text-mdly-strong focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 outline-hidden"
								data-show-earlier-replies
								onClick={(event) => {
									// Expanding is not a jump to the quote.
									event.stopPropagation();
									setExpanded(true);
								}}
								onKeyDown={(event) => event.stopPropagation()}
							>
								{hiddenCount === 1
									? "Show 1 earlier reply"
									: `Show ${hiddenCount} earlier replies`}
							</button>
						</li>
					) : null}
					{shownEvents.map((event) => (
						<ThreadLogLine
							key={event.id}
							by={event.by}
							verb={eventVerb(event.kind)}
							text={event.text}
						/>
					))}
				</ul>
			</div>

			<textarea
				ref={replyRef}
				className={`min-h-14 w-full resize-none rounded-mdly-control bg-card px-3 py-2 text-[12px] outline-hidden placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-mdly-ink/[0.08] disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-11 max-md:text-base ${AUTO_GROW_TEXTAREA_CLASS}`}
				data-reply-textarea
				data-thread-id={thread.id}
				disabled={isResolved}
				placeholder={isResolved ? "Reopen to reply" : "Reply..."}
				value={draft}
				onChange={(event) => {
					setDraft(event.target.value);
					setActionError(null);
				}}
				onKeyDown={(event) => {
					if (!isSubmitShortcut(event.nativeEvent)) return;
					event.preventDefault();
					event.stopPropagation();
					if (!isResolved) submitReply();
				}}
			/>

			{actionError ? (
				<p className="m-0 text-destructive text-xs" data-thread-action-error>
					{actionError}
				</p>
			) : null}

			<div className="flex items-center gap-2">
				{isResolved ? (
					<Button
						type="button"
						variant="soft"
						size="sm"
						data-reopen-button
						data-thread-id={thread.id}
						onClick={handleReopen}
					>
						Reopen to reply
					</Button>
				) : (
					<>
						<Button
							type="button"
							variant="ink"
							size="sm"
							data-reply-button
							data-thread-id={thread.id}
							title={`Reply (${SUBMIT_SHORTCUT_HINT})`}
							aria-keyshortcuts={SUBMIT_SHORTCUT_ARIA}
							onClick={submitReply}
						>
							Reply
						</Button>
						<Button
							type="button"
							variant="soft"
							size="sm"
							data-resolve-button
							data-thread-id={thread.id}
							onClick={handleResolve}
						>
							Resolve
						</Button>
					</>
				)}
				{onDelete ? (
					confirmingDelete ? (
						<>
							<Button
								type="button"
								variant="destructive"
								size="sm"
								className="rounded-mdly-control"
								data-confirm-delete-button
								data-thread-id={thread.id}
								onClick={handleDeleteConfirm}
							>
								Confirm delete
							</Button>
							<Button
								type="button"
								variant="soft"
								size="sm"
								data-cancel-delete-button
								data-thread-id={thread.id}
								onClick={handleDeleteCancel}
							>
								Cancel
							</Button>
						</>
					) : (
						<Button
							type="button"
							variant="soft"
							size="sm"
							data-delete-button
							data-thread-id={thread.id}
							onClick={handleDeleteRequest}
						>
							Delete
						</Button>
					)
				) : null}
			</div>
		</li>
	);
}

/** Readable card on the bare page: card surface + hairline ring, stronger ring when focused. */
const MARGIN_CARD_CLASS =
	"flex flex-col gap-2 rounded-mdly-control bg-card p-2.5 ring-1 ring-foreground/[0.06] transition-[box-shadow] duration-150 ease-snappy data-[thread-focused=true]:ring-foreground/[0.16] data-[thread-state=resolved]:opacity-80 motion-reduce:transition-none";

/** Wide enough for the text plus a 20rem comment margin; narrower falls back to the side panel. */
export const MARGIN_COMMENTS_MEDIA_QUERY = "(min-width: 1024px)";

/** Editor geometry the margin layout reads (all tops are viewport `clientY`). */
export type ThreadMarginOptions = {
	scrollContainer: HTMLElement | null;
	contentElement: HTMLElement | null;
	anchorTop: (threadId: string) => number | null;
	composeTop: () => number | null;
};

/** Set on the note's scroll container while the margin is shown; EditorView.css reserves the margin's width from it. */
export const MARGIN_HOST_ATTRIBUTE = "data-comment-margin-open";

const COMPOSE_ID = "\u0000compose";
/** `--space-2` (8px): minimum gap between stacked margin cards. */
const MARGIN_GAP = 8;

/**
 * Keeps each card's top beside its anchor highlight. All reads happen in one
 * requestAnimationFrame, then all writes (transform only), so scrolling and
 * typing never interleave layout reads and writes.
 */
function useMarginPlacement(
	columnRef: RefObject<HTMLElement | null>,
	margin: ThreadMarginOptions,
	ids: readonly string[],
	activeId: string | null,
) {
	const latest = useRef({ margin, ids, activeId });
	latest.current = { margin, ids, activeId };
	const frame = useRef(0);
	const schedule = useRef(() => {});
	schedule.current = () => {
		if (frame.current) return;
		frame.current = requestAnimationFrame(() => {
			frame.current = 0;
			const column = columnRef.current;
			if (!column) return;
			const { margin: m, ids: currentIds, activeId: active } = latest.current;
			const columnTop = column.getBoundingClientRect().top;
			const cards = new Map<string, HTMLElement>();
			for (const el of column.querySelectorAll<HTMLElement>(
				"[data-margin-card]",
			)) {
				const id = el.dataset.marginCard;
				if (id) cards.set(id, el);
			}
			const heights = new Map<string, number>();
			const anchors = currentIds.map((id) => {
				heights.set(id, cards.get(id)?.offsetHeight ?? 0);
				const top = id === COMPOSE_ID ? m.composeTop() : m.anchorTop(id);
				return { id, anchorTop: top === null ? null : top - columnTop };
			});
			const tops = layoutThreads(anchors, heights, active, MARGIN_GAP);
			// Cards pushed above the note's top would be unreachable: shift
			// the stack down just enough. The column's height covers the
			// lowest card, so the bottom stack and tall cards add scroll room.
			let lowest = 0;
			let highest = 0;
			for (const [id, top] of tops) {
				highest = Math.min(highest, top);
				lowest = Math.max(lowest, top + (heights.get(id) ?? 0));
			}
			for (const [id, el] of cards) {
				const top = tops.get(id);
				el.style.transform = `translateY(${Math.round((top ?? 0) - highest)}px)`;
				// Opacity, not visibility: a hidden card could not take focus.
				el.style.opacity = top === undefined ? "0" : "";
			}
			column.style.blockSize = `${Math.ceil(lowest - highest)}px`;
		});
	};

	const { contentElement } = margin;
	const idsKey = ids.join("\n");
	// biome-ignore lint/correctness/useExhaustiveDependencies: `idsKey` re-subscribes the observer when cards mount or unmount.
	useEffect(() => {
		const run = () => schedule.current();
		const observer = new ResizeObserver(run);
		const column = columnRef.current;
		if (column) {
			observer.observe(column);
			for (const el of column.querySelectorAll("[data-margin-card]")) {
				observer.observe(el);
			}
		}
		if (contentElement) observer.observe(contentElement);
		window.addEventListener("resize", run);
		document.fonts?.ready.then(run, () => {});
		run();
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", run);
			cancelAnimationFrame(frame.current);
			frame.current = 0;
		};
	}, [columnRef, contentElement, idsKey]);

	// Comment changes, focus changes and every editor transaction re-render
	// this (threads get a new identity), so content edits re-place too.
	useLayoutEffect(() => {
		schedule.current();
	});
}

function MarginThreads({
	margin,
	ids,
	activeId,
	onClose,
	children,
}: {
	margin: ThreadMarginOptions;
	ids: readonly string[];
	activeId: string | null;
	onClose: () => void;
	children: ReactNode;
}) {
	const columnRef = useRef<HTMLElement | null>(null);
	useMarginPlacement(columnRef, margin, ids, activeId);
	const host = margin.scrollContainer;
	// The note's scroll container reserves the margin (its scrollbar stays at
	// the window edge, outside the cards) while the column is mounted.
	useEffect(() => {
		if (!host) return;
		host.setAttribute(MARGIN_HOST_ATTRIBUTE, "");
		return () => host.removeAttribute(MARGIN_HOST_ATTRIBUTE);
	}, [host]);
	if (!host) return null;
	// Rendered INSIDE the note's scroll container, positioned in its content:
	// cards scroll with the text they annotate, and a wheel/trackpad gesture
	// over the margin scrolls the note (the column itself never scrolls).
	return createPortal(
		<aside
			ref={columnRef}
			aria-label="Comments"
			className="pointer-events-none absolute top-0 end-0 z-(--z-chrome) w-80 max-w-full"
			data-comment-margin
			onKeyDown={(event) => {
				if (event.key !== "Escape" || event.defaultPrevented) return;
				event.preventDefault();
				onClose();
			}}
		>
			{children}
		</aside>,
		host,
	);
}

export function ThreadPanel(props: {
	threads: ResolvedThread[];
	currentAuthor: CommentAuthor;
	focusedThreadId?: string | null;
	/** Focus that thread's reply box (opened from its highlight); a new nonce re-focuses. */
	focusReplyRequest?: { threadId: string; nonce: number } | null;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	onReply: (threadId: string, text: string) => Promise<void>;
	onResolve: (threadId: string) => Promise<void>;
	onReopen: (threadId: string) => Promise<void>;
	// Optional: hosts without deletion wired get threads with no Delete
	// button, never a crash.
	onDelete?: (threadId: string) => Promise<void>;
	onJumpToThread?: (threadId: string) => void;
	error?: string | null;
	/** Brief non-blocking note shown at the top of the panel (e.g. "Select text to comment"). */
	hint?: string | null;
	/** Non-null while a brand-new comment is being drafted (from `CommentComposer`'s trigger). Renders a composer pinned above the thread list and auto-opens the panel. */
	composing?: { anchor: TextAnchor; quoteText: string } | null;
	onSubmitNewThread?: (anchor: TextAnchor, text: string) => Promise<void>;
	onCancelCompose?: () => void;
	/** Editor geometry; when given (and the window is wide enough) threads float beside their highlights instead of in a side panel. */
	margin?: ThreadMarginOptions;
}) {
	const {
		threads,
		focusedThreadId,
		open,
		onOpenChange,
		onReply,
		onResolve,
		onReopen,
		onDelete,
		onJumpToThread,
		error,
		hint,
		composing,
		onSubmitNewThread,
		onCancelCompose,
		margin,
		focusReplyRequest,
	} = props;
	const focusReplyKeyFor = (threadId: string) =>
		focusReplyRequest?.threadId === threadId
			? focusReplyRequest.nonce
			: undefined;
	const listRef = useRef<HTMLUListElement | null>(null);

	// Controlled when the host passes both `open` and `onOpenChange` (so it
	// can coordinate "only one right-edge panel open at a time" against its
	// own other panels, R21); falls back to internal state otherwise. Mirrors
	// `apps/desktop/src/components/RevisionHistoryPanel.tsx`'s contract.
	const [internalOpen, setInternalOpen] = useState(false);
	const isControlled = open !== undefined && onOpenChange !== undefined;
	const resolvedOpen = isControlled ? open : internalOpen;
	const handleOpenChange = isControlled ? onOpenChange : setInternalOpen;

	// A new-comment composer opening is itself a reason to open the panel --
	// same as a paragraph/gutter marker click focusing a thread already does
	// via `handleSelectThread` in the wiring layer.
	// biome-ignore lint/correctness/useExhaustiveDependencies: only `composing` becoming non-null should trigger this; `handleOpenChange`'s identity is not itself an "open the panel" event.
	useEffect(() => {
		if (composing) handleOpenChange(true);
	}, [composing]);

	// Draft state for `NewThreadComposer`, lifted up here rather than kept as
	// that component's own local state: this panel renders as either a
	// `SidePanel` or a `BottomSheet` depending on `isMobile` below, and the two
	// wrap children in different Dialog trees, so crossing that breakpoint
	// mid-draft unmounts and remounts `NewThreadComposer` (this `ThreadPanel`
	// component itself does not remount -- only its returned JSX subtree
	// changes). Local state there would reset to "" on every such resize;
	// state here survives it. Reset to a clean slate whenever a *new* compose
	// session starts (a freshly-allocated `composing` object -- see
	// `EditorView.tsx`'s `handleStartComposing`) or ends (`composing` back to
	// null), so a stale error/draft from a finished session never leaks into
	// the next one.
	const [newThreadDraft, setNewThreadDraft] = useState("");
	const [newThreadSubmitting, setNewThreadSubmitting] = useState(false);
	const [newThreadError, setNewThreadError] = useState<string | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: only `composing`'s own identity changing (a new session, or back to null) should reset the draft; the setters below are stable and reading `composing`'s fields isn't the point here.
	useEffect(() => {
		setNewThreadDraft("");
		setNewThreadSubmitting(false);
		setNewThreadError(null);
	}, [composing]);

	// Scrolls the focused thread into view within the panel's own list --
	// covers both the paragraph-marker/gutter-marker "select" path (which
	// sets focusedThreadId and opens the panel in the same tick) and simply
	// reopening the panel while a thread is already focused. Deliberately not
	// keyed on `threads` itself: that array gets a new reference on nearly
	// every editor keystroke (useCommentThreads re-resolves on every
	// "transaction"), which would otherwise re-trigger a scroll on every
	// keystroke while the panel is open.
	useEffect(() => {
		if (!resolvedOpen || !focusedThreadId) return;
		listRef.current
			?.querySelector<HTMLElement>(`[data-thread-id="${focusedThreadId}"]`)
			?.scrollIntoView({ block: "nearest", behavior: "smooth" });
	}, [resolvedOpen, focusedThreadId]);

	// Below `md` the panel renders as a keyboard-aware bottom sheet (half
	// height, drag to full) instead of the right-edge SidePanel — same
	// threads, same actions, same focused-thread scroll. Desktop is untouched.
	const isMobile = useMediaQuery(MOBILE_MEDIA_QUERY);

	// One column with one gap, so the composer and thread cards never touch.
	const content = (
		<div className="flex min-h-0 flex-1 flex-col gap-2">
			{hint ? (
				<output
					className="m-0 block rounded-mdly-control bg-mdly-control px-3 py-2 text-muted-foreground text-xs"
					data-comment-panel-hint
				>
					{hint}
				</output>
			) : null}
			{composing && onSubmitNewThread && onCancelCompose ? (
				<NewThreadComposer
					focusKey={composing}
					quoteText={composing.quoteText}
					draft={newThreadDraft}
					onDraftChange={setNewThreadDraft}
					submitting={newThreadSubmitting}
					onSubmittingChange={setNewThreadSubmitting}
					error={newThreadError}
					onErrorChange={setNewThreadError}
					onSubmit={(text) => onSubmitNewThread(composing.anchor, text)}
					onCancel={onCancelCompose}
				/>
			) : null}
			{error ? (
				<p className="m-0 text-destructive text-sm" data-comment-panel-error>
					{error}
				</p>
			) : threads.length === 0 ? (
				<p
					className="m-0 rounded-mdly-control bg-mdly-control px-3 py-6 text-center text-muted-foreground text-xs"
					data-comment-panel-empty
				>
					No comments yet
				</p>
			) : (
				<ul
					ref={listRef}
					className="m-0 flex min-h-0 flex-1 list-none flex-col gap-2 overflow-y-auto p-0"
					data-comment-thread-list
				>
					{threads.map((thread) => (
						<ThreadItem
							key={thread.id}
							thread={thread}
							focused={thread.id === focusedThreadId}
							focusReplyKey={focusReplyKeyFor(thread.id)}
							onReply={onReply}
							onResolve={onResolve}
							onReopen={onReopen}
							onDelete={onDelete}
							onJumpToThread={onJumpToThread}
						/>
					))}
				</ul>
			)}
		</div>
	);

	const isWide = useMediaQuery(MARGIN_COMMENTS_MEDIA_QUERY);
	if (margin?.scrollContainer && isWide && !isMobile) {
		if (!resolvedOpen) return null;
		const showComposer = Boolean(
			composing && onSubmitNewThread && onCancelCompose,
		);
		const ids = [
			...(showComposer ? [COMPOSE_ID] : []),
			...threads.map((thread) => thread.id),
		];
		const activeId = showComposer ? COMPOSE_ID : (focusedThreadId ?? null);
		return (
			<MarginThreads
				margin={margin}
				ids={ids}
				activeId={activeId}
				onClose={() => handleOpenChange(false)}
			>
				<div className="pointer-events-auto sticky top-2 z-(--z-raised) ms-auto me-4 flex w-fit items-center gap-2">
					{error ? (
						<p
							className="m-0 rounded-mdly-control bg-mdly-control px-3 py-1 text-destructive text-xs"
							data-comment-panel-error
						>
							{error}
						</p>
					) : null}
					{hint ? (
						<output
							className="m-0 block rounded-mdly-control bg-mdly-control px-3 py-1 text-muted-foreground text-xs"
							data-comment-panel-hint
						>
							{hint}
						</output>
					) : null}
					<Button
						variant="ghost"
						size="icon-sm"
						className="rounded-mdly-control hover:bg-mdly-control focus-visible:ring-mdly-ink/20"
						aria-label="Close comments"
						type="button"
						data-comment-margin-close
						onClick={() => handleOpenChange(false)}
					>
						<MingcuteCloseLine />
					</Button>
				</div>
				<div data-comment-thread-list>
					{showComposer && composing && onSubmitNewThread && onCancelCompose ? (
						<div
							className="pointer-events-auto absolute inset-x-4 top-0 [&>[data-new-thread-composer]]:bg-card [&>[data-new-thread-composer]]:ring-1 [&>[data-new-thread-composer]]:ring-foreground/[0.16]"
							data-margin-card={COMPOSE_ID}
							style={{ opacity: 0 }}
						>
							<NewThreadComposer
								focusKey={composing}
								quoteText={composing.quoteText}
								draft={newThreadDraft}
								onDraftChange={setNewThreadDraft}
								submitting={newThreadSubmitting}
								onSubmittingChange={setNewThreadSubmitting}
								error={newThreadError}
								onErrorChange={setNewThreadError}
								onSubmit={(text) => onSubmitNewThread(composing.anchor, text)}
								onCancel={onCancelCompose}
							/>
						</div>
					) : null}
					{threads.map((thread) => (
						<ul
							key={thread.id}
							className="pointer-events-auto absolute inset-x-4 top-0 m-0 list-none p-0"
							data-margin-card={thread.id}
							style={{ opacity: 0 }}
						>
							<ThreadItem
								thread={thread}
								focused={thread.id === focusedThreadId}
								focusReplyKey={focusReplyKeyFor(thread.id)}
								onReply={onReply}
								onResolve={onResolve}
								onReopen={onReopen}
								onDelete={onDelete}
								onJumpToThread={onJumpToThread}
								variant="margin"
							/>
						</ul>
					))}
				</div>
			</MarginThreads>
		);
	}

	if (isMobile) {
		return (
			<BottomSheet
				open={resolvedOpen}
				onOpenChange={handleOpenChange}
				title="Comments"
			>
				{content}
			</BottomSheet>
		);
	}

	return (
		<SidePanel
			open={resolvedOpen}
			onOpenChange={handleOpenChange}
			title="Comments"
			// Opening for a new comment lands in the composer, not on Close.
			initialFocus={() =>
				document.querySelector<HTMLElement>("[data-new-thread-textarea]") ??
				(focusReplyRequest
					? document.querySelector<HTMLElement>(
							`[data-reply-textarea][data-thread-id="${CSS.escape(focusReplyRequest.threadId)}"]`,
						)
					: null) ??
				true
			}
		>
			{content}
		</SidePanel>
	);
}
