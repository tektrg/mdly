import { Button } from "@hubble.md/ui";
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
import MingcuteSortDescendingLine from "~icons/mingcute/sort-descending-line";
import {
	PropertyMenu,
	PropertyMenuItem,
	PropertyMenuLabel,
	PropertyMenuSeparator,
} from "../documentTable/properties/PropertyMenu";
import { cn } from "../lib/utils";
import {
	type PluginDocumentPaneProps,
	PluginEditorPane,
} from "../plugins/PluginEditorPane";
import { loadPath } from "../store/actions";
import { workspacePathStore } from "../store/state";
import { requestCommentFocus } from "./commentFocusStore";
import {
	authorLabel,
	buildInboxRows,
	emptyLabel,
	type InboxAuthorFilter,
	type InboxRow,
	type InboxSort,
	type InboxStateFilter,
	relativeTime,
	stepRow,
	visibleInboxRows,
} from "./inboxModel";
import {
	inboxStore,
	loadInbox,
	setInboxPrefs,
	useInboxPrefs,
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

	const allRows = useMemo(
		() => buildInboxRows(Object.values(byDocId).map((entry) => entry.document)),
		[byDocId],
	);
	const rows = useMemo(
		() => visibleInboxRows(allRows, prefs, me),
		[allRows, prefs, me],
	);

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

	const openRow = (row: InboxRow, fullSize = false) => {
		setSelectedKey(row.key);
		if (!row.path) {
			toast.error("This note was deleted, so its comment can't be opened.");
			return;
		}
		requestCommentFocus(row.path, row.threadId);
		documentPane.onCommentsOpenChange(true);
		if (fullSize) void loadPath(row.path);
		else setOpenedPath(row.path);
	};

	const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		const target = event.target as HTMLElement;
		if (target.closest("[data-plugin-editor-pane], textarea, input")) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			setSelectedKey(
				stepRow(rows, selectedKey, event.key === "ArrowDown" ? 1 : -1),
			);
		} else if (event.key === "Enter") {
			const row = rows.find((r) => r.key === selectedKey);
			if (row) {
				event.preventDefault();
				openRow(row, event.metaKey);
			}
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
			<header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/60 [padding-block:0.5rem] [padding-inline:0.75rem]">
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
						triggerLabel={`Show: ${menuLabel(STATE_OPTIONS, prefs.state)}, by ${menuLabel(AUTHOR_OPTIONS, prefs.author)}`}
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
								selected={row.key === selectedKey}
								onSelect={() => setSelectedKey(row.key)}
								onOpen={(fullSize) => openRow(row, fullSize)}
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
	selected,
	onSelect,
	onOpen,
}: {
	row: InboxRow;
	me: InboxRow["openedBy"] | null;
	now: number;
	selected: boolean;
	onSelect: () => void;
	onOpen: (fullSize: boolean) => void;
}) {
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the listbox owns focus and keys (arrows, Enter); rows are its aria-activedescendant options.
		<div
			id={`inbox-row-${row.key}`}
			role="option"
			aria-selected={selected}
			data-inbox-row={row.key}
			className={cn(
				"mx-1 flex cursor-default flex-col gap-1 rounded-mdly-control [padding-block:0.5rem] [padding-inline:0.75rem]",
				selected ? "bg-selected text-selected-foreground" : "hover:bg-accent",
			)}
			onClick={(event) => {
				onSelect();
				onOpen(event.metaKey);
			}}
			title={row.path ? "Open (⌘-click: full size)" : "This note was deleted"}
		>
			<div className="flex min-w-0 items-baseline gap-2">
				<span className="min-w-0 truncate text-[13px] font-medium">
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
			<p className="line-clamp-2 text-[12px]">
				<span className="font-medium">{authorLabel(row.latest.by, me)}: </span>
				{row.latest.text}
			</p>
			<div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
				{row.replyCount > 0 ? (
					<span>
						{row.replyCount} {row.replyCount === 1 ? "reply" : "replies"}
					</span>
				) : null}
				<span
					className={cn(
						"rounded-full px-2 font-medium",
						row.state === "open" ? "bg-mdly-selected" : "bg-foreground/[0.06]",
					)}
				>
					{row.state === "open" ? "Open" : "Resolved"}
				</span>
				{row.orphaned ? <span>Text removed</span> : null}
				{row.path === null ? <span>Note deleted</span> : null}
			</div>
		</div>
	);
}
