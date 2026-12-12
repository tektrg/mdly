// @vitest-environment happy-dom
import type { Editor } from "@tiptap/core";
import { act, useState } from "react";
// @ts-expect-error The UI package does not ship react-dom/client types for tests.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADD_COMMENT_EVENT } from "../comments/addCommentShortcut.js";
import type { CommentOptions } from "../comments/index.js";
import { EditorView } from "./EditorView";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

async function flush(times = 8) {
	for (let i = 0; i < times; i++) {
		// eslint-disable-next-line no-await-in-loop
		await act(async () => {
			await Promise.resolve();
		});
	}
}

describe("EditorView Add Comment shortcut (⌥⌘M)", () => {
	let container: HTMLDivElement;
	let root: ReturnType<typeof createRoot>;
	let editor: Editor | null;
	let onPanelOpenChange: ReturnType<typeof vi.fn>;

	function Host() {
		const [open, setOpen] = useState(false);
		const options: CommentOptions = {
			currentAuthor: { kind: "human", id: "u1" },
			docId: "doc-1",
			getHeadRevisionId: () => Promise.resolve(null),
			getThreads: () => Promise.resolve([]),
			readRevisionContent: () => Promise.resolve(null),
			onOpenThread: vi.fn().mockResolvedValue(undefined),
			onReply: vi.fn().mockResolvedValue(undefined),
			onResolve: vi.fn().mockResolvedValue(undefined),
			onReopen: vi.fn().mockResolvedValue(undefined),
			onDelete: vi.fn().mockResolvedValue(undefined),
			panelOpen: open,
			onPanelOpenChange: (next) => {
				onPanelOpenChange(next);
				setOpen(next);
			},
		};
		return (
			<>
				<input data-filter-box />
				<EditorView
					path="/workspace/note.md"
					initialMarkdown={"Hello world\n"}
					onLocalChange={vi.fn()}
					onSave={vi.fn()}
					onOpenExternalLink={vi.fn()}
					onOpenWikiLink={vi.fn()}
					commentOptions={options}
					onEditorReady={(e) => {
						editor = e;
					}}
				/>
			</>
		);
	}

	const press = (init: KeyboardEventInit, target: EventTarget = window) => {
		const event = new KeyboardEvent("keydown", {
			bubbles: true,
			cancelable: true,
			...init,
		});
		act(() => {
			target.dispatchEvent(event);
		});
		return event;
	};
	const shortcut = { code: "KeyM", key: "µ", metaKey: true, altKey: true };

	beforeEach(async () => {
		editor = null;
		onPanelOpenChange = vi.fn();
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		act(() => root.render(<Host />));
		await flush();
		if (!editor) throw new Error("editor did not become ready");
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
	});

	it("with a selection: opens the panel, starts a draft and focuses the composer", async () => {
		act(() => {
			editor?.commands.setTextSelection({ from: 7, to: 12 });
		});
		const event = press(shortcut);
		await flush();
		expect(event.defaultPrevented).toBe(true);
		expect(onPanelOpenChange).toHaveBeenCalledWith(true);
		const textarea = document.querySelector<HTMLTextAreaElement>(
			"[data-new-thread-textarea]",
		);
		expect(textarea).not.toBeNull();
		expect(document.activeElement).toBe(textarea);
		expect(document.querySelector("[data-new-thread-quote]")?.textContent).toBe(
			"world",
		);
		expect(document.querySelector("[data-comment-panel-hint]")).toBeNull();
	});

	it("with no selection: opens the panel with a hint and no draft", async () => {
		press(shortcut);
		await flush();
		expect(onPanelOpenChange).toHaveBeenCalledWith(true);
		expect(
			document.querySelector("[data-comment-panel-hint]")?.textContent,
		).toBe("Select text to comment");
		expect(document.querySelector("[data-new-thread-textarea]")).toBeNull();
		expect(
			editor?.view.dom.querySelector(".pm-comment-mark-pending"),
		).toBeNull();
	});

	it("the desktop menu event does the same as the key", async () => {
		act(() => {
			editor?.commands.setTextSelection({ from: 7, to: 12 });
		});
		act(() => {
			window.dispatchEvent(new CustomEvent(ADD_COMMENT_EVENT));
		});
		await flush();
		expect(document.querySelector("[data-new-thread-textarea]")).not.toBeNull();
	});

	it("leaves plain ⌘M (Minimize) and other text fields alone", async () => {
		act(() => {
			editor?.commands.setTextSelection({ from: 7, to: 12 });
		});
		const minimize = press({ code: "KeyM", key: "m", metaKey: true });
		const inFilter = press(
			shortcut,
			document.querySelector("[data-filter-box]") as HTMLInputElement,
		);
		await flush();
		expect(minimize.defaultPrevented).toBe(false);
		expect(inFilter.defaultPrevented).toBe(false);
		expect(onPanelOpenChange).not.toHaveBeenCalled();
		expect(document.querySelector("[data-new-thread-textarea]")).toBeNull();
	});
});
