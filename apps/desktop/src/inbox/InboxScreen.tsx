import { Button } from "@hubble.md/ui";
import {
	AUTO_GROW_TEXTAREA_CLASS,
	useAutoGrowTextarea,
} from "@mdly/workspace-kit";
import { useStoreValue } from "@simplestack/store/react";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import MingcuteInboxLine from "~icons/mingcute/inbox-line";
import MingcuteRightLine from "~icons/mingcute/right-line";
import MingcuteSortDescendingLine from "~icons/mingcute/sort-descending-line";
import { desktopApi } from "../desktopApi";
import {
	AnchoredPropertyMenu,
	PropertyMenu,
	PropertyMenuItem,
	PropertyMenuLabel,
	PropertyMenuSeparator,
	pointerAnchor,
} from "../documentTable/properties/PropertyMenu";
import { WINDOW_CHROME_INSET_CLASS } from "../documentTable/windowChromeInset";
import { cn } from "../lib/utils";
import {
	type PluginDocumentPaneProps,
	PluginEditorPane,
} from "../plugins/PluginEditorPane";
import { loadPath } from "../store/actions";
import { workspacePathStore } from "../store/state";
import { setOpenIntent } from "../tabs/openIntent";
import { requestCommentFocus } from "./commentFocusStore";
import {
	actionBlockedReason,
	applyPendingAction,
	authorLabel,
	buildInboxRows,
	canStartAction,
	emptyLabel,
	type InboxActionOp,
	type InboxActionState,
	type InboxAuthorFilter,
	type InboxReadFilter,
	type InboxRow,
	type InboxSort,
	type InboxStateFilter,
	relativeTime,
	stepRow,
	unreadKeys,
	visibleInboxRows,
} from "./inboxModel";
import {
	inboxStore,
	loadInbox,
	markAllThreadsRead,
	markThreadRead,
	markThreadUnread,
	refreshInboxPathNow,
	setInboxPrefs,
	useInboxPrefs,
	useInboxReadState,
} from "./inboxStore";

const SORT_OPTIONS: { value: InboxSort; label: string }[] = [
	{ value: "recent", label: "Recent activity" },
	{ value: "oldest", label: "Oldest" },
	{ value: "document", label: "By document" },
];
const STATE_OPTIONS: { value: InboxStateFilter; label: string }[] = [
	{ value: "open", label: "Open" },
	{ value: "resolved", label: "Resolved" },
	{ value: "all", label: "All" },
];
const READ_OPTIONS: { value: InboxReadFilter; label: string }[] = [
	{ value: "all", label: "All" },
	{ value: "unread", label: "Unread" },
];
const AUTHOR_OPTIONS: { value: InboxAuthorFilter; label: string }[] = [
	{ value: "anyone", label: "Anyone" },
	{ value: "me", label: "Me" },
	{ value: "agents", label: "Agents" },
];

const MENU_TRIGGER_CLASS =
	"inline-flex h-7 shrink-0 items-center gap-1 rounded-mdly-control px-2 text-[11px] text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20";

/**
 * Built-in Inbox: every comment thread in the workspace, one row per thread.
 * Covers the main area like a plugin screen; opening a row shows mdly's real
 * editor beside the list (same `PluginEditorPane`), with the Comments panel
 * open on that thread.
 */
export function InboxScreen({
	documentPane,
}: {
	documentPane: PluginDocumentPaneProps;
}) {
	const workspacePath = useStoreValue(workspacePathStore) ?? null;
	const status = useStoreValue(inboxStore, (s) => s.status);
	const error = useStoreValue(inboxStore, (s) => s.error);
	const byDocId = useStoreValue(inboxStore, (s) => s.byDocId);
	const me = useStoreValue(inboxStore, (s) => s.currentAuthor);
	const prefs = useInboxPrefs();
	const readState = useInboxReadState();

	const allRows = useMemo(
		() => buildInboxRows(Object.values(byDocId).map((entry) => entry.document)),
		[byDocId],
	);
	const [actions, setActions] = useState<Record<string, InboxActionState>>({});
	/** Reply drafts per thread: survive collapse, failure and re-render; cleared only when a reply lands. */
	const [drafts, setDrafts] = useState<Record<string, string>>({});
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
	const unread = useMemo(
		() => (readState ? unreadKeys(allRows, readState, me) : new Set<string>()),
		[allRows, readState, me],
	);
	/**
	 * Under the Unread filter, a thread you just opened stays listed (shown as
	 * read) until the filter changes, so the row doesn't vanish under the cursor.
	 */
	const [keptVisible, setKeptVisible] = useState<ReadonlySet<string>>(
		new Set(),
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the Read filter changes.
	useEffect(() => setKeptVisible(new Set()), [prefs.read, workspacePath]);
	const markRead = (row: InboxRow) => {
		if (prefs.read === "unread" && unread.has(row.key)) {
			setKeptVisible((current) => new Set(current).add(row.key));
		}
		markThreadRead(row);
	};
	const rows = useMemo(
		() =>
			visibleInboxRows(
				allRows,
				prefs,
				me,
				keptVisible.size > 0 ? new Set([...unread, ...keptVisible]) : unread,
			).map((row) => applyPendingAction(row, actions[row.key], me)),
		[allRows, prefs, me, actions, unread, keptVisible],
	);

	const toggleExpanded = (key: string) =>
		setExpanded((current) => {
			const next = new Set(current);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});

	/**
	 * Same IPC channels (and so the same agent-hook events and webhooks) as
	 * the in-document Comments panel. Optimistic while pending; a failure stays
	 * on the row with Retry and the draft kept.
	 */
	const runAction = async (row: InboxRow, op: InboxActionOp) => {
		if (!canStartAction(actions[row.key])) return;
		const blocked = actionBlockedReason(row, op);
		const path = row.path;
		if (blocked || !path) return;
		setActions((current) => ({
			...current,
			[row.key]: { status: "pending", op },
		}));
		try {
			if (op.kind === "reply") {
				await desktopApi.replyToCommentThread(
					path,
					row.threadId,
					op.text.trim(),
				);
			} else if (op.kind === "resolve") {
				await desktopApi.resolveCommentThread(path, row.threadId);
			} else {
				await desktopApi.reopenCommentThread(path, row.threadId);
			}
			if (op.kind === "reply") {
				setDrafts(({ [row.key]: _sent, ...rest }) => rest);
			}
			await refreshInboxPathNow(path);
			if (op.kind === "reply") markRead(row);
			setActions(({ [row.key]: _done, ...rest }) => rest);
		} catch (error) {
			setActions((current) => ({
				...current,
				[row.key]: {
					status: "failed",
					op,
					message: error instanceof Error ? error.message : String(error),
				},
			}));
		}
	};

	const [selectedKey, setSelectedKey] = useState<string | null>(null);
	const [openedPath, setOpenedPath] = useState<string | null>(null);
	const listRef = useRef<HTMLDivElement>(null);

	// Re-scan when the screen opens: catches renames/deletes that don't touch a
	// comment log. Runs in main; the current list stays on screen meanwhile.
	useEffect(() => {
		void loadInbox(workspacePath);
	}, [workspacePath]);

	useEffect(() => {
		if (!selectedKey) return;
		listRef.current
			?.querySelector<HTMLElement>(
				`[data-inbox-row="${CSS.escape(selectedKey)}"]`,
			)
			?.scrollIntoView({ block: "nearest" });
	}, [selectedKey]);

	/** "preview" = beside the list, "full" = the document view, "tab" = a new background tab (⌘-click, menu). */
	const openRow = (
		row: InboxRow,
		mode: "preview" | "full" | "tab" = "preview",
	) => {
		setSelectedKey(row.key);
		markRead(row);
		if (!row.path) {
			toast.error("This note was deleted, so its comment can't be opened.");
			return;
		}
		requestCommentFocus(row.path, row.threadId);
		documentPane.onCommentsOpenChange(true);
		if (mode === "tab") {
			setOpenIntent("background");
			void loadPath(row.path);
		} else if (mode === "full") void loadPath(row.path);
		else setOpenedPath(row.path);
	};

	const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		const target = event.target as HTMLElement;
		if (target.closest("[data-plugin-editor-pane], textarea, input, button")) {
			return;
		}
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			setSelectedKey(
				stepRow(rows, selectedKey, event.key === "ArrowDown" ? 1 : -1),
			);
		} else if (event.key === "Enter") {
			const row = rows.find((r) => r.key === selectedKey);
			if (row) {
				event.preventDefault();
				openRow(row, event.metaKey ? "tab" : "preview");
			}
		} else if (event.key === " " && selectedKey) {
			event.preventDefault();
			toggleExpanded(selectedKey);
		} else if (event.key === "Escape" && openedPath) {
			event.preventDefault();
			setOpenedPath(null);
		}
	};

	const now = Date.now();
	const menuLabel = (
		options: { value: string; label: string }[],
		value: string,
	) => options.find((o) => o.value === value)?.label ?? "";

	return (
		<div
			className="flex h-full min-h-0 flex-1 flex-col outline-hidden"
			data-inbox-screen
		>
			<header
				className={cn(
					"flex shrink-0 flex-wrap items-center gap-2 border-b border-border/60 [padding-block-end:0.5rem] [padding-inline:0.75rem]",
					WINDOW_CHROME_INSET_CLASS,
				)}
			>
				<MingcuteInboxLine
					aria-hidden="true"
					className="size-3.5 text-muted-foreground"
				/>
				<h2 className="min-w-0 truncate text-sm font-semibold">Inbox</h2>
				<span className="text-[11px] text-muted-foreground" aria-live="polite">
					{status === "loading" && allRows.length === 0
						? "Loading"
						: `${rows.length.toLocaleString()} ${rows.length === 1 ? "thread" : "threads"}`}
				</span>
				<div className="ms-auto flex items-center gap-1">
					<PropertyMenu
						trigger={<span>{menuLabel(STATE_OPTIONS, prefs.state)}</span>}
						triggerClassName={MENU_TRIGGER_CLASS}
						triggerLabel={`Show: ${menuLabel(STATE_OPTIONS, prefs.state)}, ${menuLabel(READ_OPTIONS, prefs.read)}, by ${menuLabel(AUTHOR_OPTIONS, prefs.author)}`}
					>
						<PropertyMenuLabel>Status</PropertyMenuLabel>
						{STATE_OPTIONS.map((option) => (
							<PropertyMenuItem
								key={option.value}
								checked={prefs.state === option.value}
								onClick={() =>
									setInboxPrefs(workspacePath, { state: option.value })
								}
							>
								{option.label}
							</PropertyMenuItem>
						))}
						<PropertyMenuSeparator />
						<PropertyMenuLabel>Read</PropertyMenuLabel>
						{READ_OPTIONS.map((option) => (
							<PropertyMenuItem
								key={option.value}
								checked={prefs.read === option.value}
								onClick={() =>
									setInboxPrefs(workspacePath, { read: option.value })
								}
							>
								{option.label}
							</PropertyMenuItem>
						))}
						<PropertyMenuSeparator />
						<PropertyMenuLabel>Started by</PropertyMenuLabel>
						{AUTHOR_OPTIONS.map((option) => (
							<PropertyMenuItem
								key={option.value}
								checked={prefs.author === option.value}
								onClick={() =>
									setInboxPrefs(workspacePath, { author: option.value })
								}
							>
								{option.label}
							</PropertyMenuItem>
						))}
						<PropertyMenuSeparator />
						<PropertyMenuItem
							disabled={unread.size === 0}
							onClick={() => markAllThreadsRead(allRows)}
						>
							Mark All as Read
						</PropertyMenuItem>
					</PropertyMenu>
					<PropertyMenu
						trigger={
							<>
								<MingcuteSortDescendingLine
									aria-hidden="true"
									className="size-3.5"
								/>
								<span>{menuLabel(SORT_OPTIONS, prefs.sort)}</span>
							</>
						}
						triggerClassName={MENU_TRIGGER_CLASS}
						triggerLabel={`Sort: ${menuLabel(SORT_OPTIONS, prefs.sort)}`}
					>
						<PropertyMenuLabel>Sort</PropertyMenuLabel>
						{SORT_OPTIONS.map((option) => (
							<PropertyMenuItem
								key={option.value}
								checked={prefs.sort === option.value}
								onClick={() =>
									setInboxPrefs(workspacePath, { sort: option.value })
								}
							>
								{option.label}
							</PropertyMenuItem>
						))}
					</PropertyMenu>
				</div>
			</header>

			<div className="flex min-h-0 flex-1 overflow-hidden">
				<div
					ref={listRef}
					role="listbox"
					aria-label="Comment threads"
					tabIndex={0}
					onKeyDown={onKeyDown}
					aria-activedescendant={
						selectedKey ? `inbox-row-${selectedKey}` : undefined
					}
					className={cn(
						"flex min-h-0 min-w-0 flex-col overflow-y-auto outline-hidden [padding-block:0.25rem]",
						openedPath ? "w-96 shrink-0 border-e border-border/60" : "flex-1",
					)}
				>
					{!workspacePath ? (
						<Empty text="Open a folder to see its comments." />
					) : status === "error" && allRows.length === 0 ? (
						<Empty
							text={`Couldn't read comments: ${error ?? "unknown error"}`}
							action={
								<Button
									size="sm"
									variant="outline"
									onClick={() => void loadInbox(workspacePath)}
								>
									Try again
								</Button>
							}
						/>
					) : status !== "ready" && allRows.length === 0 ? (
						<Empty text="Loading comments…" />
					) : rows.length === 0 ? (
						<Empty text={emptyLabel(prefs)} />
					) : (
						rows.map((row) => (
							<InboxRowItem
								key={row.key}
								row={row}
								me={me}
								now={now}
								unread={unread.has(row.key)}
								onToggleRead={() =>
									unread.has(row.key) ? markRead(row) : markThreadUnread(row)
								}
								selected={row.key === selectedKey}
								expanded={expanded.has(row.key)}
								action={actions[row.key]}
								draft={drafts[row.key] ?? ""}
								onDraftChange={(text) =>
									setDrafts((current) => ({ ...current, [row.key]: text }))
								}
								onToggleExpanded={() => {
									setSelectedKey(row.key);
									toggleExpanded(row.key);
								}}
								onAction={(op) => void runAction(row, op)}
								onSelect={() => setSelectedKey(row.key)}
								onOpen={(mode) => openRow(row, mode)}
							/>
						))
					)}
				</div>
				{openedPath ? (
					<PluginEditorPane path={openedPath} pane={documentPane} />
				) : null}
			</div>
		</div>
	);
}

function Empty({ text, action }: { text: string; action?: ReactNode }) {
	return (
		<div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
			<p>{text}</p>
			{action}
		</div>
	);
}

function InboxRowItem({
	row,
	me,
	now,
	unread,
	onToggleRead,
	selected,
	expanded,
	action,
	draft,
	onDraftChange,
	onToggleExpanded,
	onAction,
	onSelect,
	onOpen,
}: {
	row: InboxRow;
	me: InboxRow["openedBy"] | null;
	now: number;
	unread: boolean;
	onToggleRead: () => void;
	selected: boolean;
	expanded: boolean;
	action: InboxActionState | undefined;
	draft: string;
	onDraftChange: (text: string) => void;
	onToggleExpanded: () => void;
	onAction: (op: InboxActionOp) => void;
	onSelect: () => void;
	onOpen: (mode: "preview" | "full" | "tab") => void;
}) {
	const pending = action?.status === "pending";
	const [rowMenu, setRowMenu] = useState<{ x: number; y: number } | null>(null);
	return (
		<>
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: the listbox owns focus and keys (arrows, Enter, Space); rows are its aria-activedescendant options. */}
			<div
				id={`inbox-row-${row.key}`}
				role="option"
				tabIndex={-1}
				aria-selected={selected}
				data-inbox-row={row.key}
				data-unread={unread ? "" : undefined}
				className={cn(
					"group mx-1 flex cursor-default flex-col gap-1 rounded-mdly-control outline-hidden [padding-block:0.5rem] [padding-inline:0.75rem]",
					selected ? "bg-selected text-selected-foreground" : "hover:bg-accent",
					"transition-opacity duration-300 ease-snappy motion-reduce:transition-none",
					row.state === "resolved" &&
						!selected &&
						"opacity-50 hover:opacity-100",
				)}
				onClick={(event) => {
					onSelect();
					onOpen(event.metaKey ? "tab" : "preview");
				}}
				onDoubleClick={() => onOpen("full")}
				onContextMenu={(event) => {
					event.preventDefault();
					onSelect();
					setRowMenu({ x: event.clientX, y: event.clientY });
				}}
				title={
					row.path
						? "Open (double-click: full size, ⌘-click: new tab)"
						: "This note was deleted"
				}
			>
				<div className="flex min-w-0 items-center gap-1">
					<button
						type="button"
						aria-expanded={expanded}
						aria-label={expanded ? "Collapse thread" : "Expand thread"}
						title={expanded ? "Collapse (Space)" : "Expand to reply (Space)"}
						onClick={(event) => {
							event.stopPropagation();
							onToggleExpanded();
						}}
						className={cn(
							"-ms-1 inline-flex size-5 shrink-0 items-center justify-center rounded-mdly-control text-muted-foreground outline-hidden transition-opacity duration-150 hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 motion-reduce:transition-none",
							// Chrome on intent: shown on hover, selection or when open.
							selected || expanded
								? "opacity-100"
								: "opacity-0 group-hover:opacity-100",
						)}
					>
						<MingcuteRightLine
							aria-hidden="true"
							className={cn(
								"size-3 transition-transform motion-reduce:transition-none",
								expanded && "rotate-90",
							)}
						/>
					</button>
					{unread ? (
						<span
							data-unread-dot
							role="img"
							aria-label="Unread"
							className="size-1.5 shrink-0 rounded-full bg-primary"
						/>
					) : null}
					<span
						className={cn(
							"min-w-0 truncate text-[13px]",
							unread ? "font-semibold" : "font-medium",
						)}
					>
						{row.title}
					</span>
					{row.relativePath && row.relativePath !== `${row.title}.md` ? (
						<span className="min-w-0 truncate text-[11px] text-muted-foreground">
							{row.relativePath}
						</span>
					) : null}
					<span className="ms-auto shrink-0 text-[11px] text-muted-foreground">
						{relativeTime(row.lastActivity, now)}
					</span>
				</div>
				{row.quote ? (
					<p
						className={cn(
							"line-clamp-2 border-s-2 border-border text-[12px] text-muted-foreground [padding-inline-start:0.5rem]",
							row.orphaned && "line-through",
						)}
					>
						{row.quote}
					</p>
				) : null}
				{expanded ? null : (
					<p className="line-clamp-2 text-[12px]">
						<span className="font-medium">
							{authorLabel(row.latest.by, me)}:{" "}
						</span>
						{row.latest.text}
					</p>
				)}
				<div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
					{row.replyCount > 0 ? (
						<span>
							{row.replyCount} {row.replyCount === 1 ? "reply" : "replies"}
						</span>
					) : null}
					<span
						className={cn(
							"rounded-full px-2 font-medium",
							row.state === "open"
								? "bg-mdly-selected"
								: "bg-foreground/[0.06]",
						)}
					>
						{row.state === "open" ? "Open" : "Resolved"}
					</span>
					{row.orphaned ? <span>Text removed</span> : null}
					{row.path === null ? <span>Note deleted</span> : null}
					{pending ? <span aria-live="polite">Saving…</span> : null}
				</div>
				{expanded ? (
					<ExpandedThread
						row={row}
						me={me}
						now={now}
						action={action}
						draft={draft}
						onDraftChange={onDraftChange}
						onAction={onAction}
					/>
				) : null}
			</div>
			<AnchoredPropertyMenu
				anchor={rowMenu ? pointerAnchor(rowMenu.x, rowMenu.y) : null}
				open={rowMenu !== null}
				label={`Actions for ${row.title}`}
				align="start"
				onClose={() => setRowMenu(null)}
			>
				{row.path ? (
					<>
						<PropertyMenuItem onClick={() => onOpen("preview")} hint="↵">
							Open
						</PropertyMenuItem>
						<PropertyMenuItem onClick={() => onOpen("full")}>
							Open Full Size
						</PropertyMenuItem>
						<PropertyMenuItem onClick={() => onOpen("tab")} hint="⌘-click">
							Open in New Tab
						</PropertyMenuItem>
						<PropertyMenuSeparator />
					</>
				) : null}
				<PropertyMenuItem onClick={onToggleRead}>
					{unread ? "Mark as Read" : "Mark as Unread"}
				</PropertyMenuItem>
			</AnchoredPropertyMenu>
		</>
	);
}

function ExpandedThread({
	row,
	me,
	now,
	action,
	draft,
	onDraftChange,
	onAction,
}: {
	row: InboxRow;
	me: InboxRow["openedBy"] | null;
	now: number;
	action: InboxActionState | undefined;
	draft: string;
	onDraftChange: (text: string) => void;
	onAction: (op: InboxActionOp) => void;
}) {
	const pending = action?.status === "pending";
	const readOnly = row.path === null;
	const replyOp: InboxActionOp = { kind: "reply", text: draft };
	const replyRef = useRef<HTMLTextAreaElement | null>(null);
	useAutoGrowTextarea(replyRef, draft);
	const stateOp: InboxActionOp =
		row.state === "open" ? { kind: "resolve" } : { kind: "reopen" };
	return (
		// Clicks and keys inside the thread never open the row or move the selection.
		// biome-ignore lint/a11y/noStaticElementInteractions: only stops propagation to the row.
		// biome-ignore lint/a11y/useKeyWithClickEvents: only stops propagation to the row.
		<div
			className="mt-1 flex cursor-auto flex-col gap-2 text-foreground"
			onClick={(event) => event.stopPropagation()}
		>
			<ol className="flex flex-col gap-2">
				{row.messages
					.filter(
						(message) =>
							message.kind === "thread-opened" || message.kind === "replied",
					)
					.map((message) => (
						<li key={message.id} className="flex flex-col gap-0.5 text-[12px]">
							<span className="text-[11px] text-muted-foreground">
								<span className="font-medium">
									{authorLabel(message.by, me)}
								</span>
								{message.at !== null
									? ` · ${relativeTime(message.at, now)}`
									: " · sending"}
							</span>
							<p className="whitespace-pre-wrap break-words">{message.text}</p>
						</li>
					))}
			</ol>
			{action?.status === "failed" ? (
				<div
					role="alert"
					className="flex flex-wrap items-center gap-2 rounded-mdly-control bg-destructive/10 text-[11px] text-destructive [padding-block:0.25rem] [padding-inline:0.5rem]"
				>
					<span className="min-w-0 flex-1">
						{action.op.kind === "reply"
							? "Reply not sent"
							: action.op.kind === "resolve"
								? "Couldn't resolve"
								: "Couldn't reopen"}
						: {action.message}
					</span>
					<Button
						size="sm"
						variant="outline"
						onClick={() => onAction(action.op)}
					>
						Retry
					</Button>
				</div>
			) : null}
			{readOnly ? (
				<p className="text-[11px] text-muted-foreground">
					This note was deleted, so its thread is read-only.
				</p>
			) : (
				<>
					<textarea
						ref={replyRef}
						aria-label="Reply"
						placeholder="Reply…"
						rows={2}
						value={draft}
						onChange={(event) => onDraftChange(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
								event.preventDefault();
								if (!pending && !actionBlockedReason(row, replyOp)) {
									onAction(replyOp);
								}
							}
						}}
						className={cn(
							"min-h-[3.25rem] w-full resize-none rounded-mdly-control bg-mdly-control text-[12px] outline-hidden focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 [padding-block:0.25rem] [padding-inline:0.5rem]",
							AUTO_GROW_TEXTAREA_CLASS,
						)}
					/>
					<div className="flex items-center gap-2">
						<Button
							size="sm"
							disabled={pending || actionBlockedReason(row, replyOp) !== null}
							title="Reply (⌘↩)"
							onClick={() => onAction(replyOp)}
						>
							Reply
						</Button>
						<Button
							size="sm"
							variant="outline"
							disabled={pending}
							onClick={() => onAction(stateOp)}
						>
							{row.state === "open" ? "Resolve" : "Reopen"}
						</Button>
					</div>
				</>
			)}
		</div>
	);
}
