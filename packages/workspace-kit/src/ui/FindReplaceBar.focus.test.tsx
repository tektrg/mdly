// @vitest-environment happy-dom

import { act } from "react";
// @ts-expect-error The UI package does not ship react-dom/client types for tests.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FindReplaceBar } from "./FindReplaceBar";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function flushAnimationFrames() {
	return act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 20));
	});
}

describe("FindReplaceBar focusTrigger", () => {
	let container: HTMLDivElement;
	let root: ReturnType<typeof createRoot>;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
	});

	it("focuses and full-selects the search box when opening and on every subsequent trigger", async () => {
		const replaceInputOutside = document.createElement("button");
		document.body.appendChild(replaceInputOutside);

		const frontMatter = { text: "", onReplace: vi.fn() };
		const onOpenChange = vi.fn();

		act(() => {
			root.render(
				<FindReplaceBar
					editor={null}
					open={true}
					focusTrigger={1}
					frontMatter={frontMatter}
					onOpenChange={onOpenChange}
				/>,
			);
		});
		await flushAnimationFrames();

		const findInput = container.querySelector<HTMLInputElement>(
			'input[placeholder="Find"]',
		);
		expect(findInput).not.toBeNull();
		expect(document.activeElement).toBe(findInput);

		// Simulate typing a query and collapsing selection, then moving focus away.
		act(() => {
			if (!findInput) return;
			const setValue = Object.getOwnPropertyDescriptor(
				HTMLInputElement.prototype,
				"value",
			)?.set;
			setValue?.call(findInput, "hello world");
			findInput.dispatchEvent(new Event("input", { bubbles: true }));
			findInput.setSelectionRange(5, 5);
			replaceInputOutside.focus();
		});
		expect(document.activeElement).toBe(replaceInputOutside);
		expect(findInput?.selectionStart).toBe(5);
		expect(findInput?.selectionEnd).toBe(5);

		// Subsequent Cmd+F (focusTrigger increments while open stays true) re-focuses and full-selects.
		act(() => {
			root.render(
				<FindReplaceBar
					editor={null}
					open={true}
					focusTrigger={2}
					frontMatter={frontMatter}
					onOpenChange={onOpenChange}
				/>,
			);
		});
		await flushAnimationFrames();

		expect(document.activeElement).toBe(findInput);
		expect(findInput?.selectionStart).toBe(0);
		expect(findInput?.selectionEnd).toBe("hello world".length);

		// Pressing Cmd+F again while already focused with a collapsed caret full-selects again.
		act(() => {
			findInput?.setSelectionRange(2, 2);
			root.render(
				<FindReplaceBar
					editor={null}
					open={true}
					focusTrigger={3}
					frontMatter={frontMatter}
					onOpenChange={onOpenChange}
				/>,
			);
		});
		await flushAnimationFrames();

		expect(document.activeElement).toBe(findInput);
		expect(findInput?.selectionStart).toBe(0);
		expect(findInput?.selectionEnd).toBe("hello world".length);

		replaceInputOutside.remove();
	});
});
