import type { Editor } from "@tiptap/core";

/**
 * True when the element sits inside a hidden host (a background tab's warm
 * editor: mounted, but `inert`). Window-level shortcuts must leave it alone so
 * only the visible editor answers ⌘F, ⌥⌘M, ⌘/, ⌘K, Escape…
 */
export function isInHiddenHost(root: Element | null | undefined): boolean {
	if (!root?.isConnected) return true;
	return root.closest("[hidden], [inert], [aria-hidden='true']") !== null;
}

export function editorIsHidden(editor: Editor | null | undefined): boolean {
	if (!editor || editor.isDestroyed) return true;
	try {
		return isInHiddenHost(editor.view.dom);
	} catch {
		return true;
	}
}
