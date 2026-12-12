/**
 * "Add Comment" shortcut: ⌥⌘M on macOS, Ctrl+Alt+M elsewhere. Matched on
 * `code` because ⌥M types "µ" on a Mac layout. Plain ⌘M (Minimize) is never
 * matched. The desktop menu item dispatches ADD_COMMENT_EVENT instead.
 */
export const ADD_COMMENT_EVENT = "mdly:add-comment";

export function isAddCommentShortcut(event: KeyboardEvent): boolean {
	if (event.code !== "KeyM" && event.key.toLowerCase() !== "m") return false;
	return (
		(event.metaKey || event.ctrlKey) &&
		event.altKey &&
		!event.shiftKey &&
		!(event.metaKey && event.ctrlKey)
	);
}

/** True when the key event came from a text field other than the editor itself (filter box, composer, etc.). */
export function isTypingInOtherInput(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) return false;
	if (target.closest(".ProseMirror")) return false;
	return Boolean(
		target.closest("input, textarea, select, [contenteditable='true']"),
	);
}
