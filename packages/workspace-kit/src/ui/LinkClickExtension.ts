import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { LinkKind } from "../engine/index.js";

type LinkPayload = {
	href: string;
	kind: LinkKind;
	target: string | null;
};

function findLinkAtEvent(
	view: EditorView,
	event: MouseEvent,
): LinkPayload | null {
	const state = view.state;
	const posData = view.posAtCoords({ left: event.clientX, top: event.clientY });
	if (!posData) return null;
	const $pos = state.doc.resolve(posData.pos);
	for (const mark of $pos.marks()) {
		if (mark.type.name === "link" && typeof mark.attrs.href === "string") {
			return {
				href: mark.attrs.href,
				kind:
					mark.attrs.kind === "wiki" || mark.attrs.kind === "notionMention"
						? mark.attrs.kind
						: "url",
				target:
					typeof mark.attrs.target === "string" ? mark.attrs.target : null,
			};
		}
	}
	return null;
}

const MOD_CLASS = "mod-held";

function setModHeld(el: HTMLElement, held: boolean) {
	el.classList.toggle(MOD_CLASS, held);
}

/** How far the pointer may travel between press and release and still be a click. */
export const CLICK_SLOP_PX = 4;

export type LinkPress = {
	x: number;
	y: number;
	href: string;
};

/**
 * A link is followed only by a clean click: pressed and released on the same
 * link, no drag, no selection made, a single click (a double-click selects a
 * word), and no Shift on its own (Shift-click extends the selection).
 * ⌘/Ctrl decides new-tab vs same-tab elsewhere; it never blocks following.
 */
export function isCleanLinkClick(input: {
	press: LinkPress | null;
	release: { x: number; y: number; href: string | null; detail: number };
	modifiers: {
		metaKey: boolean;
		ctrlKey: boolean;
		shiftKey: boolean;
		altKey: boolean;
	};
	selectionEmpty: boolean;
}): boolean {
	const { press, release, modifiers } = input;
	if (!press || release.href === null || press.href !== release.href)
		return false;
	if (release.detail > 1) return false;
	if (modifiers.altKey) return false;
	const mod = modifiers.metaKey || modifiers.ctrlKey;
	if (modifiers.shiftKey && !mod) return false;
	if (Math.hypot(release.x - press.x, release.y - press.y) > CLICK_SLOP_PX)
		return false;
	// ⌘-press does not move the caret, so a prior selection elsewhere is fine.
	if (!mod && !input.selectionEmpty) return false;
	return true;
}

function linkFromTarget(
	view: EditorView,
	target: EventTarget | null,
): LinkPayload | null {
	const element =
		target instanceof Element ? target.closest('[data-link="true"]') : null;
	if (!element || !view.dom.contains(element)) return null;
	try {
		const pos = view.posAtDOM(element, 0);
		const node = view.state.doc.nodeAt(pos);
		const mark = node?.marks.find((m) => m.type.name === "link");
		if (!mark || typeof mark.attrs.href !== "string") return null;
		return {
			href: mark.attrs.href,
			kind:
				mark.attrs.kind === "wiki" || mark.attrs.kind === "notionMention"
					? mark.attrs.kind
					: "url",
			target: typeof mark.attrs.target === "string" ? mark.attrs.target : null,
		};
	} catch {
		return null;
	}
}

export const LinkClickExtension = Extension.create<{
	onOpenExternalLink?: (href: string) => void | Promise<void>;
	onOpenWikiLink?: (target: string) => void | Promise<void>;
	onOpenNotionMentionLink?: (href: string) => void | Promise<void>;
}>({
	name: "linkClick",
	addProseMirrorPlugins() {
		const root = this.editor.view.dom;

		const onKey = (e: KeyboardEvent) =>
			setModHeld(root, e.metaKey || e.ctrlKey);
		const onBlur = () => setModHeld(root, false);

		window.addEventListener("keydown", onKey);
		window.addEventListener("keyup", onKey);
		window.addEventListener("blur", onBlur);

		let press: LinkPress | null = null;
		const follow = (link: LinkPayload) => {
			if (link.kind === "wiki") {
				void this.options.onOpenWikiLink?.(link.target ?? link.href);
				return;
			}
			if (link.kind === "notionMention") {
				void this.options.onOpenNotionMentionLink?.(link.href);
				return;
			}
			void this.options.onOpenExternalLink?.(link.href);
		};

		return [
			new Plugin({
				props: {
					handleDOMEvents: {
						mousedown: (view, event) => {
							press = null;
							if (event.button !== 0) return false;
							const link =
								linkFromTarget(view, event.target) ??
								findLinkAtEvent(view, event);
							if (!link) return false;
							press = { x: event.clientX, y: event.clientY, href: link.href };
							// ⌘-press keeps the caret where it is; a plain press places
							// it (editing link text by click still works).
							if (event.metaKey || event.ctrlKey) {
								event.preventDefault();
								return true;
							}
							return false;
						},
						// The link opens on release, so the click's modifiers (⌘ =
						// background tab, ⌘⇧ = focused tab) are the ones the host's
						// open-intent capture just recorded.
						click: (view, event) => {
							const pressed = press;
							press = null;
							const link = linkFromTarget(view, event.target);
							if (
								!link ||
								!isCleanLinkClick({
									press: pressed,
									release: {
										x: event.clientX,
										y: event.clientY,
										href: link.href,
										detail: event.detail,
									},
									modifiers: event,
									selectionEmpty: view.state.selection.empty,
								})
							) {
								return false;
							}
							event.preventDefault();
							follow(link);
							return true;
						},
					},
				},
				destroy() {
					window.removeEventListener("keydown", onKey);
					window.removeEventListener("keyup", onKey);
					window.removeEventListener("blur", onBlur);
					setModHeld(root, false);
				},
			}),
		];
	},
});
