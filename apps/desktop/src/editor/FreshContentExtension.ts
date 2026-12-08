/**
 * "Fresh content" flash: when an agent edits the open file on disk, the
 * changed ranges briefly fade in with a soft tint so the reader sees what's
 * new. Purely presentational: decorations only, never a doc change, never in
 * undo history, never touches selection or scroll.
 *
 * Ranges come from the same differ as the inline review
 * (`buildExternalChangeSuggestions`); `freshMarksFromChanges` turns those into
 * decoration ranges and applies the "too much changed" cap.
 */
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { SuggestionChange } from "./SuggestionExtension";

/** How long the CSS animation runs before the decorations are dropped (ms). */
export const FRESH_CONTENT_MS = 1700;
/** Above this share of the doc changed, flash the whole editor instead. */
export const FRESH_WHOLE_DOC_RATIO = 0.4;

export interface FreshMark {
	kind: "inline" | "node";
	from: number;
	to: number;
}

export type FreshPlan =
	| { mode: "none" }
	| { mode: "whole" }
	| { mode: "ranges"; marks: FreshMark[] };

/** Pure: diff suggestions -> decoration ranges (or whole-doc fade / nothing). */
export function freshMarksFromChanges(
	changes: SuggestionChange[],
	doc: ProseMirrorNode,
): FreshPlan {
	const marks: FreshMark[] = [];
	let changed = 0;
	for (const c of changes) {
		if (c.from >= c.to) continue; // deletions: nothing left to show
		if (c.kind === "block-add" || c.kind === "block-replace") {
			const node = doc.nodeAt(c.from);
			if (!node || c.from + node.nodeSize !== c.to) continue;
			marks.push({ kind: "node", from: c.from, to: c.to });
		} else {
			marks.push({ kind: "inline", from: c.from, to: c.to });
		}
		changed += c.to - c.from;
	}
	if (marks.length === 0) return { mode: "none" };
	const size = doc.content.size;
	if (size > 0 && changed / size > FRESH_WHOLE_DOC_RATIO)
		return { mode: "whole" };
	return { mode: "ranges", marks };
}

interface FreshState {
	seq: number;
	whole: boolean;
	decorations: DecorationSet;
}

type FreshMeta =
	| { kind: "show"; plan: FreshPlan }
	| { kind: "clear"; seq: number };

export const freshContentKey = new PluginKey<FreshState>("freshContent");

/**
 * Two class variants with identical keyframes under different names: a new
 * change flips the variant so the browser restarts the animation even when
 * ProseMirror reuses the same DOM node.
 */
function variant(seq: number): "a" | "b" {
	return seq % 2 === 0 ? "a" : "b";
}

function buildDecorations(
	doc: ProseMirrorNode,
	marks: FreshMark[],
	seq: number,
): DecorationSet {
	const cls = `mdly-fresh mdly-fresh-${variant(seq)}`;
	return DecorationSet.create(
		doc,
		marks.map((m) =>
			m.kind === "node"
				? Decoration.node(m.from, m.to, { class: cls })
				: Decoration.inline(m.from, m.to, { class: cls }),
		),
	);
}

export function getFreshState(state: EditorState): FreshState | undefined {
	return freshContentKey.getState(state);
}

/** Meta-only transaction that shows a fresh-content plan. Returns its seq. */
export function showFreshContent(
	view: {
		state: EditorState;
		dispatch: (tr: EditorState["tr"]) => void;
	},
	plan: FreshPlan,
): number | null {
	if (plan.mode === "none") return null;
	const tr = view.state.tr
		.setMeta(freshContentKey, { kind: "show", plan } satisfies FreshMeta)
		.setMeta("addToHistory", false);
	view.dispatch(tr);
	return getFreshState(view.state)?.seq ?? null;
}

/** Drops the flash only if no newer one replaced it since. */
export function clearFreshContent(
	view: {
		state: EditorState;
		dispatch: (tr: EditorState["tr"]) => void;
	},
	seq: number,
) {
	if (getFreshState(view.state)?.seq !== seq) return;
	view.dispatch(
		view.state.tr
			.setMeta(freshContentKey, { kind: "clear", seq } satisfies FreshMeta)
			.setMeta("addToHistory", false),
	);
}

export const FreshContentExtension = Extension.create({
	name: "freshContent",

	addProseMirrorPlugins() {
		return [
			new Plugin<FreshState>({
				key: freshContentKey,
				state: {
					init: () => ({
						seq: 0,
						whole: false,
						decorations: DecorationSet.empty,
					}),
					apply(tr, value) {
						const meta = tr.getMeta(freshContentKey) as FreshMeta | undefined;
						if (meta?.kind === "show") {
							const seq = value.seq + 1;
							if (meta.plan.mode === "whole")
								return { seq, whole: true, decorations: DecorationSet.empty };
							if (meta.plan.mode === "ranges")
								return {
									seq,
									whole: false,
									decorations: buildDecorations(tr.doc, meta.plan.marks, seq),
								};
						}
						if (meta?.kind === "clear" && meta.seq === value.seq)
							return {
								seq: value.seq,
								whole: false,
								decorations: DecorationSet.empty,
							};
						if (!tr.docChanged) return value;
						return {
							...value,
							decorations: value.decorations.map(tr.mapping, tr.doc),
						};
					},
				},
				props: {
					decorations: (state) => freshContentKey.getState(state)?.decorations,
					attributes: (state): Record<string, string> => {
						const s = freshContentKey.getState(state);
						return s?.whole
							? { class: `mdly-fresh-whole mdly-fresh-whole-${variant(s.seq)}` }
							: {};
					},
				},
			}),
		];
	},
});
