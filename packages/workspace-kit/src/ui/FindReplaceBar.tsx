import type { Editor } from "@tiptap/core";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import {
	type WheelEvent as ReactWheelEvent,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import MingcuteCheckLine from "~icons/mingcute/check-line";
import MingcuteCloseLine from "~icons/mingcute/close-line";
import MingcuteSearchLine from "~icons/mingcute/search-line";
import { Button } from "../primitives/button";
import { Input } from "../primitives/input";
import {
	type FindReplaceHighlightState,
	findReplaceHighlightKey,
} from "./FindReplaceExtension";
import {
	type FindOptions,
	findDocumentTextMatches,
	findStringMatches,
	matchIndexAfterPosition,
	replaceAllEditorMatches,
	replaceAllStringMatches,
	replaceEditorMatch,
	replaceStringMatch,
	type StringMatch,
	scrollEditorMatchIntoView,
	type TextMatch,
} from "./findReplace";
import { editorIsHidden } from "./hiddenHost";
import { getMultiSelectionRanges } from "./MultiSelectionExtension";

type FrontMatterSearch = {
	text: string;
	onReplace: (nextFrontMatter: string) => void;
};

export type CombinedMatch =
	| { scope: "body"; match: TextMatch }
	| { scope: "frontMatter"; match: StringMatch };

export function combineFindReplaceMatches(
	bodyMatches: TextMatch[],
	frontMatterMatches: StringMatch[],
): CombinedMatch[] {
	return [
		...frontMatterMatches.map(
			(match): CombinedMatch => ({
				scope: "frontMatter",
				match,
			}),
		),
		...bodyMatches.map((match): CombinedMatch => ({ scope: "body", match })),
	];
}

export function FindReplaceBar({
	editor,
	open,
	focusTrigger = 0,
	frontMatter,
	onOpenChange,
	onFrontMatterActiveChange,
}: {
	editor: Editor | null;
	open: boolean;
	focusTrigger?: number;
	frontMatter: FrontMatterSearch;
	onOpenChange: (open: boolean) => void;
	onFrontMatterActiveChange?: (active: boolean) => void;
}) {
	const queryInputRef = useRef<HTMLInputElement>(null);
	const wasOpenRef = useRef(false);
	const lastScrolledBodyMatchKeyRef = useRef<string | null>(null);
	const [query, setQuery] = useState("");
	const [replacement, setReplacement] = useState("");
	const [caseSensitive, setCaseSensitive] = useState(false);
	const [activeIndex, setActiveIndex] = useState(0);
	const [editorRevision, setEditorRevision] = useState(0);
	const options: FindOptions = useMemo(
		() => ({ caseSensitive }),
		[caseSensitive],
	);
	const bodyMatches = useMemo(() => {
		void editorRevision;
		return editor
			? findDocumentTextMatches(editor.state.doc, query, options)
			: [];
	}, [editor, editorRevision, query, options]);
	const frontMatterMatches = useMemo(
		() => findStringMatches(frontMatter.text, query, options),
		[frontMatter.text, query, options],
	);
	const matches = useMemo(
		() => combineFindReplaceMatches(bodyMatches, frontMatterMatches),
		[bodyMatches, frontMatterMatches],
	);
	const totalMatches = matches.length;
	const activeMatch =
		totalMatches === 0 ? null : matches[clampIndex(activeIndex, totalMatches)];
	const activeBodyIndex =
		activeMatch?.scope === "body" ? bodyMatches.indexOf(activeMatch.match) : -1;

	useEffect(() => {
		if (!editor) return;
		const refreshMatchesForTransaction = ({
			transaction,
		}: {
			transaction: Transaction;
		}) => {
			// Body matches depend only on the document text, query, and options.
			// A selection-only or meta-only transaction — including this bar's own
			// highlight dispatch below — cannot change the match set, so ignore it.
			// Bumping the revision on every transaction (not just doc changes) makes
			// `bodyMatches` a fresh array, which re-runs the highlight effect, which
			// dispatches another transaction, which re-enters here: an unbounded
			// feedback loop that piles up React updates until the renderer OOMs.
			if (findMatchesAffectedByTransaction(transaction)) {
				setEditorRevision((revision) => revision + 1);
			}
		};
		editor.on("transaction", refreshMatchesForTransaction);
		return () => {
			editor.off("transaction", refreshMatchesForTransaction);
		};
	}, [editor]);

	useEffect(() => {
		void focusTrigger;
		if (!open) {
			wasOpenRef.current = false;
			return;
		}
		const wasOpen = wasOpenRef.current;
		wasOpenRef.current = true;
		// Seed from editor selection only when opening or when Cmd+F is pressed
		// from inside the editor, so re-focusing while already in the find bar
		// keeps the current query and full-selects it.
		if (!wasOpen || editor?.isFocused) {
			const selected = selectedEditorText(editor);
			if (selected) {
				setQuery(selected);
				setActiveIndex(0);
			}
		}
		const frame = requestAnimationFrame(() => {
			queryInputRef.current?.focus();
			queryInputRef.current?.select();
		});
		return () => cancelAnimationFrame(frame);
	}, [editor, focusTrigger, open]);

	useEffect(() => {
		if (!editor) return;
		const nextHighlight = nextFindReplaceHighlight(
			open,
			bodyMatches,
			activeBodyIndex,
		);
		const currentHighlight = findReplaceHighlightKey.getState(editor.state);
		// Don't emit a transaction when nothing would change — both when there is
		// nothing to clear (closed with no highlight) and to avoid feeding the
		// transaction stream needlessly on unrelated re-renders.
		if (!shouldDispatchFindReplaceHighlight(currentHighlight, nextHighlight)) {
			return;
		}
		editor.view.dispatch(
			editor.state.tr.setMeta(findReplaceHighlightKey, nextHighlight),
		);
	}, [activeBodyIndex, bodyMatches, editor, open]);

	useEffect(() => {
		if (activeIndex >= totalMatches) {
			setActiveIndex(Math.max(totalMatches - 1, 0));
		}
	}, [activeIndex, totalMatches]);

	useEffect(() => {
		if (!open) {
			lastScrolledBodyMatchKeyRef.current = null;
			return;
		}
		if (!editor || !shouldScrollActiveEditorMatch(open, activeMatch)) {
			lastScrolledBodyMatchKeyRef.current = null;
			return;
		}
		const matchKey = bodyMatchKey(activeMatch.match);
		if (lastScrolledBodyMatchKeyRef.current === matchKey) return;
		lastScrolledBodyMatchKeyRef.current = matchKey;
		scrollEditorMatchIntoView(editor, activeMatch.match);
	}, [activeMatch, editor, open]);

	useEffect(() => {
		const active = open && activeMatch?.scope === "frontMatter";
		onFrontMatterActiveChange?.(active);
		return () => onFrontMatterActiveChange?.(false);
	}, [activeMatch, onFrontMatterActiveChange, open]);

	const multiSelection = useMultiSelectionSummary(editor);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (!open) return;
			if (editorIsHidden(editor)) return;
			if (event.key === "Escape") {
				event.preventDefault();
				onOpenChange(false);
				focusEditorAfterFindClose(editor);
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [editor, onOpenChange, open]);

	// One bar slot: with find closed, 2+ selections get a compact banner in the
	// find bar's place; with find open, the count rides inside the find bar.
	if (!open) {
		return multiSelection ? (
			<output
				className="findReplaceBar"
				aria-live="polite"
				data-multi-selection-banner=""
			>
				<span className="min-w-0 flex-1 truncate text-[11px]">
					{multiSelectionLabel(multiSelection)}
				</span>
				<span className="shrink-0 text-[11px] text-muted-foreground">
					Esc to exit
				</span>
			</output>
		) : null;
	}

	const goTo = (direction: 1 | -1) => {
		if (totalMatches === 0) return;
		const currentIndex = clampIndex(activeIndex, totalMatches);
		const nextIndex = clampIndex(
			currentIndex + direction + totalMatches,
			totalMatches,
		);
		if (nextIndex === currentIndex) {
			scrollCurrentBodyMatchIntoView(editor, matches[nextIndex]);
			return;
		}
		lastScrolledBodyMatchKeyRef.current = null;
		setActiveIndex(nextIndex);
	};

	const replaceCurrent = () => {
		if (!editor || !activeMatch) return;
		if (activeMatch.scope === "frontMatter") {
			frontMatter.onReplace(
				replaceStringMatch(frontMatter.text, activeMatch.match, replacement),
			);
			setActiveIndex((current) => Math.max(current - 1, 0));
			return;
		}
		replaceEditorMatch(editor, activeMatch.match, replacement);
	};

	const replaceAll = () => {
		if (!editor || totalMatches === 0) return;
		const confirmed = window.confirm(
			`Replace ${totalMatches} match${totalMatches === 1 ? "" : "es"} in this file? This can change document text and front matter.`,
		);
		if (!confirmed) return;
		if (frontMatterMatches.length > 0) {
			frontMatter.onReplace(
				replaceAllStringMatches(
					frontMatter.text,
					frontMatterMatches,
					replacement,
				),
			);
		}
		replaceAllEditorMatches(editor, bodyMatches, replacement);
		setActiveIndex(0);
	};

	return (
		<search
			className="findReplaceBar"
			aria-label="Find and replace"
			onWheel={handleFindBarWheel}
		>
			<div className="flex min-w-0 flex-1 items-center gap-1.5">
				<MingcuteSearchLine className="size-3.5 shrink-0 text-muted-foreground" />
				<Input
					ref={queryInputRef}
					value={query}
					placeholder="Find"
					className="h-7 min-w-28"
					onChange={(event) => {
						setQuery(event.target.value);
						setActiveIndex(
							editor
								? matchIndexAfterPosition(
										findDocumentTextMatches(
											editor.state.doc,
											event.target.value,
											options,
										),
										editor.state.selection.from,
									)
								: 0,
						);
					}}
					onKeyDown={(event) => {
						if (event.key !== "Enter") return;
						event.preventDefault();
						goTo(event.shiftKey ? -1 : 1);
					}}
				/>
				<Input
					value={replacement}
					placeholder="Replace"
					className="h-7 min-w-28"
					onChange={(event) => setReplacement(event.target.value)}
					onKeyDown={(event) => {
						if (event.key !== "Enter") return;
						event.preventDefault();
						replaceCurrent();
					}}
				/>
			</div>
			<div className="flex shrink-0 items-center gap-1">
				<span className="min-w-14 text-right text-[11px] text-muted-foreground">
					{query.length === 0
						? "0/0"
						: `${totalMatches === 0 ? 0 : clampIndex(activeIndex, totalMatches) + 1}/${totalMatches}`}
				</span>
				{multiSelection ? (
					<span
						className="rounded-full bg-muted px-1.5 py-1 text-[10px] text-muted-foreground"
						data-multi-selection-count=""
					>
						{multiSelection.count} selections
					</span>
				) : null}
				{activeMatch?.scope === "frontMatter" ? (
					<span className="rounded-full bg-muted px-1.5 py-1 text-[10px] text-muted-foreground">
						properties
					</span>
				) : null}
				<Button
					type="button"
					variant={caseSensitive ? "secondary" : "ghost"}
					size="xs"
					title="Match case"
					aria-pressed={caseSensitive}
					onClick={() => setCaseSensitive((value) => !value)}
				>
					Aa
				</Button>
				<Button
					type="button"
					variant="ghost"
					size="xs"
					disabled={totalMatches === 0}
					onClick={() => goTo(-1)}
				>
					Prev
				</Button>
				<Button
					type="button"
					variant="ghost"
					size="xs"
					disabled={totalMatches === 0}
					onClick={() => goTo(1)}
				>
					Next
				</Button>
				<Button
					type="button"
					variant="secondary"
					size="xs"
					disabled={totalMatches === 0}
					onClick={replaceCurrent}
				>
					Replace
				</Button>
				<Button
					type="button"
					variant="secondary"
					size="xs"
					disabled={totalMatches === 0}
					onClick={replaceAll}
				>
					<MingcuteCheckLine data-icon="inline-start" className="size-3" />
					All
				</Button>
				<Button
					type="button"
					variant="ghost"
					size="icon-xs"
					aria-label="Close find and replace"
					title="Close"
					onClick={() => {
						onOpenChange(false);
						focusEditorAfterFindClose(editor);
					}}
				>
					<MingcuteCloseLine className="size-3" />
				</Button>
			</div>
		</search>
	);
}

// A transaction changes the find-match set only when it changes the document.
// Selection-only and meta-only transactions (including the highlight dispatch)
// leave matches untouched, so they must not trigger a match recompute.
export function findMatchesAffectedByTransaction(transaction: {
	docChanged: boolean;
}): boolean {
	return transaction.docChanged;
}

// The highlight the plugin should hold given the current bar state: the body
// matches while the bar is open and has hits, otherwise cleared (null).
export function nextFindReplaceHighlight(
	open: boolean,
	bodyMatches: TextMatch[],
	activeBodyIndex: number,
): FindReplaceHighlightState | null {
	return open && bodyMatches.length > 0
		? { matches: bodyMatches, activeIndex: activeBodyIndex }
		: null;
}

// Only dispatch a highlight transaction when it actually changes plugin state.
// Clearing an already-empty highlight is a no-op we must skip, so an unrelated
// re-render never emits a transaction (which would otherwise be self-feeding).
export function shouldDispatchFindReplaceHighlight(
	current: FindReplaceHighlightState | null | undefined,
	next: FindReplaceHighlightState | null,
): boolean {
	return !(next === null && (current === null || current === undefined));
}

export function shouldScrollActiveEditorMatch(
	open: boolean,
	activeMatch: CombinedMatch | null,
): activeMatch is Extract<CombinedMatch, { scope: "body" }> {
	return open && activeMatch?.scope === "body";
}

function bodyMatchKey(match: TextMatch) {
	return `${match.from}:${match.to}:${match.text}`;
}

function scrollCurrentBodyMatchIntoView(
	editor: Editor | null,
	activeMatch: CombinedMatch | undefined,
) {
	if (!editor || activeMatch?.scope !== "body") return;
	scrollEditorMatchIntoView(editor, activeMatch.match);
}

export function focusEditorAfterFindClose(editor: Editor | null) {
	editor?.commands.focus(undefined, { scrollIntoView: false });
}

function handleFindBarWheel(event: ReactWheelEvent<HTMLElement>) {
	scrollEditorViewportFromFindBarWheel(event.currentTarget, {
		deltaX: event.deltaX,
		deltaY: event.deltaY,
		preventDefault: () => event.preventDefault(),
	});
}

export function scrollEditorViewportFromFindBarWheel(
	findBar: HTMLElement,
	event: {
		deltaX: number;
		deltaY: number;
		preventDefault: () => void;
	},
) {
	const viewport = findEditorViewportForFindBar(findBar);
	if (!viewport) return;
	if (event.deltaX === 0 && event.deltaY === 0) return;

	event.preventDefault();
	viewport.scrollBy({
		left: event.deltaX,
		top: event.deltaY,
		behavior: "auto",
	});
}

function findEditorViewportForFindBar(findBar: HTMLElement) {
	const editorRoot = findBar.closest("[data-hubble-editor]");
	return editorRoot?.querySelector<HTMLElement>(".editorViewport") ?? null;
}

function clampIndex(index: number, total: number) {
	if (total <= 0) return 0;
	return ((index % total) + total) % total;
}

function selectedEditorText(editor: Editor | null) {
	if (!editor) return "";
	const { from, to } = editor.state.selection;
	if (from === to) return "";
	const text = editor.state.doc.textBetween(from, to, "\n");
	return text.includes("\n") ? "" : text;
}

export type MultiSelectionSummary = { count: number; text: string | null };

/** 2+ selections → count, plus the shared text when every range matches. */
export function multiSelectionSummary(
	state: EditorState,
): MultiSelectionSummary | null {
	const ranges = getMultiSelectionRanges(state);
	if (ranges.length < 2) return null;
	const pieces = ranges.map((r) =>
		state.doc.textBetween(
			Math.min(r.anchor, r.head),
			Math.max(r.anchor, r.head),
			"\n",
		),
	);
	const first = pieces[0] ?? "";
	const simple =
		first.length > 0 &&
		first.length <= 40 &&
		!first.includes("\n") &&
		pieces.every((piece) => piece === first);
	return { count: ranges.length, text: simple ? first : null };
}

export function multiSelectionLabel(summary: MultiSelectionSummary) {
	return summary.text
		? `${summary.count} selections of “${summary.text}”`
		: `${summary.count} selections`;
}

function sameSummary(
	a: MultiSelectionSummary | null,
	b: MultiSelectionSummary | null,
) {
	return a === b || (!!a && !!b && a.count === b.count && a.text === b.text);
}

function useMultiSelectionSummary(editor: Editor | null) {
	const [summary, setSummary] = useState<MultiSelectionSummary | null>(null);
	useEffect(() => {
		if (!editor) {
			setSummary(null);
			return;
		}
		const update = () => {
			const next = multiSelectionSummary(editor.state);
			setSummary((current) => (sameSummary(current, next) ? current : next));
		};
		update();
		editor.on("transaction", update);
		return () => {
			editor.off("transaction", update);
		};
	}, [editor]);
	return summary;
}
