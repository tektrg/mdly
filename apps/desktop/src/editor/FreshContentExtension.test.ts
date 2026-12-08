// @vitest-environment happy-dom
import { markdownToTiptapDoc, tableExtensions } from "@mdly/workspace-kit";
import { Editor } from "@tiptap/core";
import { undoDepth } from "@tiptap/pm/history";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { buildExternalChangeSuggestions } from "./externalChangeDiff";
import {
	clearFreshContent,
	FreshContentExtension,
	freshContentKey,
	freshMarksFromChanges,
	getFreshState,
	showFreshContent,
} from "./FreshContentExtension";

const editors: Editor[] = [];
afterEach(() => {
	for (const e of editors) e.destroy();
	editors.length = 0;
});

function setup(markdown: string) {
	const element = document.createElement("div");
	document.body.append(element);
	const editor = new Editor({
		element,
		extensions: [StarterKit, ...tableExtensions, FreshContentExtension],
		content: markdownToTiptapDoc(markdown),
	});
	editors.push(editor);
	return editor;
}

function plan(editor: Editor, prev: string, curr: string) {
	const { changes } = buildExternalChangeSuggestions(
		prev,
		curr,
		editor.state.doc,
		editor.schema,
		"fresh",
	);
	return freshMarksFromChanges(changes, editor.state.doc);
}

const LONG = Array.from(
	{ length: 10 },
	(_, i) => `Paragraph ${i} with some stable words.`,
).join("\n\n");

describe("freshMarksFromChanges", () => {
	it("marks changed words inline", () => {
		const curr = LONG.replace("Paragraph 3 with", "Paragraph 3 without");
		const editor = setup(curr);
		const p = plan(editor, LONG, curr);
		expect(p.mode).toBe("ranges");
		if (p.mode !== "ranges") return;
		expect(p.marks).toHaveLength(1);
		expect(p.marks[0].kind).toBe("inline");
		expect(
			editor.state.doc.textBetween(p.marks[0].from, p.marks[0].to),
		).toContain("without");
	});

	it("marks a new block with a node decoration", () => {
		const curr = `${LONG}\n\nA brand new paragraph.`;
		const editor = setup(curr);
		const p = plan(editor, LONG, curr);
		expect(p).toMatchObject({ mode: "ranges", marks: [{ kind: "node" }] });
	});

	it("shows nothing for pure deletions or front-matter-only changes", () => {
		const curr = LONG.replace("\n\nParagraph 9 with some stable words.", "");
		expect(plan(setup(curr), LONG, curr).mode).toBe("none");
		const fmPrev = `---\ntitle: a\n---\n${LONG}`;
		const fmCurr = `---\ntitle: b\n---\n${LONG}`;
		expect(plan(setup(LONG), fmPrev, fmCurr).mode).toBe("none");
	});

	it("falls back to a whole-editor fade when most of the doc changed", () => {
		const curr = "Totally different.\n\nRewritten from scratch entirely.";
		expect(plan(setup(curr), LONG, curr).mode).toBe("whole");
	});
});

describe("FreshContentExtension", () => {
	it("decorates without changing the doc, history or selection, then clears", () => {
		const curr = `${LONG}\n\nNew one.`;
		const editor = setup(curr);
		const before = editor.state.doc;
		const selection = editor.state.selection;
		const depth = undoDepth(editor.state);
		let updates = 0;
		editor.on("update", () => updates++);

		const seq = showFreshContent(editor.view, plan(editor, LONG, curr));
		expect(seq).not.toBeNull();
		expect(editor.state.doc.eq(before)).toBe(true);
		expect(editor.state.selection.eq(selection)).toBe(true);
		expect(undoDepth(editor.state)).toBe(depth);
		expect(updates).toBe(0);
		expect(getFreshState(editor.state)?.decorations.find()).toHaveLength(1);
		expect(editor.view.dom.querySelector(".mdly-fresh")).not.toBeNull();

		clearFreshContent(editor.view, seq as number);
		expect(getFreshState(editor.state)?.decorations.find()).toHaveLength(0);
		expect(editor.view.dom.querySelector(".mdly-fresh")).toBeNull();
	});

	it("a newer change replaces the old marks, flips the variant, and the stale timer is a no-op", () => {
		const curr1 = LONG.replace("Paragraph 1 with", "Paragraph 1 sans");
		const editor = setup(curr1);
		const seq1 = showFreshContent(editor.view, plan(editor, LONG, curr1));
		expect(editor.view.dom.querySelector(".mdly-fresh-b")).not.toBeNull();

		const seq2 = showFreshContent(editor.view, plan(editor, LONG, curr1));
		expect(seq2).toBe((seq1 as number) + 1);
		expect(getFreshState(editor.state)?.decorations.find()).toHaveLength(1);
		expect(editor.view.dom.querySelector(".mdly-fresh-a")).not.toBeNull();

		clearFreshContent(editor.view, seq1 as number);
		expect(getFreshState(editor.state)?.decorations.find()).toHaveLength(1);
		clearFreshContent(editor.view, seq2 as number);
		expect(getFreshState(editor.state)?.decorations.find()).toHaveLength(0);
	});

	it("whole mode sets a class on the editor root and clears it", () => {
		const editor = setup("x");
		const seq = showFreshContent(editor.view, { mode: "whole" });
		expect(editor.view.dom.classList.contains("mdly-fresh-whole")).toBe(true);
		clearFreshContent(editor.view, seq as number);
		expect(editor.view.dom.classList.contains("mdly-fresh-whole")).toBe(false);
		expect(freshContentKey.getState(editor.state)?.whole).toBe(false);
	});
});
