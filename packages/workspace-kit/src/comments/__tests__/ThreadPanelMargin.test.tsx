// @vitest-environment happy-dom

import { act } from "react";
// @ts-expect-error The UI package does not ship react-dom/client types for tests.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ThreadMarginOptions, ThreadPanel } from "../ThreadPanel";
import type { CommentAuthor } from "../types";
import type { ResolvedThread } from "../useCommentThreads";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const AUTHOR: CommentAuthor = { kind: "human", id: "u1" };

function thread(id: string): ResolvedThread {
	return {
		id,
		opener: {
			id,
			by: AUTHOR,
			anchor: { from: 0, to: 5, quote: "Hello", mode: "quote" },
			text: `note ${id}`,
		},
		events: [],
		state: "open",
		anchorResolution: {
			status: "anchored",
			range: { from: 1, to: 6 },
			method: "revision-replay",
		},
	};
}

let scroller: HTMLDivElement;
const margin = (): ThreadMarginOptions => ({
	scrollContainer: scroller,
	contentElement: null,
	anchorTop: (id) => (id === "a" ? 100 : id === "b" ? 110 : null),
	composeTop: () => null,
});

describe("ThreadPanel margin mode", () => {
	let container: HTMLDivElement;
	let root: ReturnType<typeof createRoot>;
	let wide = true;

	beforeEach(() => {
		wide = true;
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: query.includes("min-width") ? wide : false,
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
		vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
			cb(0);
			return 1;
		});
		scroller = document.createElement("div");
		document.body.append(scroller);
		Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
			configurable: true,
			get() {
				return 50;
			},
		});
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		scroller.remove();
		vi.unstubAllGlobals();
		delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
	});

	function render(open: boolean, onOpenChange = vi.fn()) {
		act(() => {
			root.render(
				<ThreadPanel
					threads={[thread("a"), thread("b"), thread("gone")]}
					currentAuthor={AUTHOR}
					open={open}
					onOpenChange={onOpenChange}
					onReply={vi.fn().mockResolvedValue(undefined)}
					onResolve={vi.fn().mockResolvedValue(undefined)}
					onReopen={vi.fn().mockResolvedValue(undefined)}
					margin={margin()}
				/>,
			);
		});
		return onOpenChange;
	}

	it("floats threads in the margin with no side panel chrome", () => {
		render(true);
		const aside = document.querySelector("[data-comment-margin]");
		expect(aside).not.toBeNull();
		expect(document.querySelector('[role="dialog"]')).toBeNull();
		const cards = document.querySelectorAll<HTMLElement>("[data-margin-card]");
		expect(cards).toHaveLength(3);
		// Each card gets a placement; nothing left hidden.
		for (const card of cards) {
			expect(card.style.transform).toMatch(/translateY/);
			expect(card.style.visibility).toBe("");
		}
	});

	it("lives inside the note's scroll container so it scrolls with the note (root cause of 'can't scroll')", () => {
		render(true);
		const aside = document.querySelector<HTMLElement>("[data-comment-margin]");
		// Was `fixed … overflow-hidden` outside the scroller: cards below the
		// viewport and the bottom stack could never be reached.
		expect(aside?.parentElement).toBe(scroller);
		expect(aside?.className).not.toMatch(/\bfixed\b|overflow-hidden/);
		expect(scroller.hasAttribute("data-comment-margin-open")).toBe(true);
		// a@100, b pushed to 158, missing anchor stacked at 216: column height
		// covers the bottom stack, so the note gets scroll room to reach it.
		const cards = [
			...document.querySelectorAll<HTMLElement>("[data-margin-card]"),
		];
		expect(cards.map((c) => c.style.transform)).toEqual([
			"translateY(100px)",
			"translateY(158px)",
			"translateY(216px)",
		]);
		expect(aside?.style.blockSize).toBe("266px");
	});

	it("releases the scroll container's margin when closed", () => {
		render(true);
		render(false);
		expect(scroller.hasAttribute("data-comment-margin-open")).toBe(false);
	});

	it("renders nothing while closed", () => {
		render(false);
		expect(document.querySelector("[data-comment-margin]")).toBeNull();
	});

	it("closes from its close button and from Escape", () => {
		const onOpenChange = render(true);
		act(() => {
			document
				.querySelector<HTMLElement>("[data-comment-margin-close]")
				?.click();
		});
		expect(onOpenChange).toHaveBeenLastCalledWith(false);
		onOpenChange.mockClear();
		act(() => {
			document
				.querySelector("[data-reply-textarea]")
				?.dispatchEvent(
					new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
				);
		});
		expect(onOpenChange).toHaveBeenLastCalledWith(false);
	});

	it("falls back to the side panel on a narrow window", () => {
		wide = false;
		render(true);
		expect(document.querySelector("[data-comment-margin]")).toBeNull();
	});
});
