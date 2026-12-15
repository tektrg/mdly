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

describe("ThreadItem reply collapse", () => {
	it("shows the latest 2 replies, expands in place, re-collapses when deselected", async () => {
		const { ThreadItem } = await import("../ThreadPanel");
		const container = document.createElement("ul");
		document.body.append(container);
		const root = createRoot(container);
		const t = thread("a");
		t.events = [1, 2, 3, 4].map((n) => ({
			id: `e${n}`,
			kind: "replied",
			by: AUTHOR,
			at: "2026-12-15T00:00:00Z",
			text: `reply ${n}`,
		})) as unknown as ResolvedThread["events"];
		const draw = (focused: boolean) =>
			act(() => {
				root.render(
					<ThreadItem
						thread={t}
						focused={focused}
						onReply={vi.fn()}
						onResolve={vi.fn()}
						onReopen={vi.fn()}
					/>,
				);
			});
		const texts = () =>
			[...container.querySelectorAll("[data-comment-log-text]")].map(
				(el) => el.textContent,
			);
		draw(true);
		expect(texts()).toEqual(["note a", "reply 3", "reply 4"]);
		const more = container.querySelector<HTMLElement>(
			"[data-show-earlier-replies]",
		);
		expect(more?.textContent).toBe("Show 2 earlier replies");
		act(() => more?.click());
		expect(texts()).toHaveLength(5);
		expect(container.querySelector("[data-show-earlier-replies]")).toBeNull();
		draw(false);
		expect(texts()).toEqual(["note a", "reply 3", "reply 4"]);
		act(() => root.unmount());
		container.remove();
	});
});

describe("autofocus when a comment is opened from its highlight", () => {
	it("focuses the reply box on a focus-reply request, not on mere selection", async () => {
		const { ThreadItem } = await import("../ThreadPanel");
		const container = document.createElement("ul");
		document.body.append(container);
		const root = createRoot(container);
		const draw = (focused: boolean, focusReplyKey?: number) =>
			act(() => {
				root.render(
					<ThreadItem
						thread={thread("a")}
						focused={focused}
						focusReplyKey={focusReplyKey}
						onReply={vi.fn()}
						onResolve={vi.fn()}
						onReopen={vi.fn()}
					/>,
				);
			});
		const reply = () =>
			container.querySelector<HTMLTextAreaElement>("[data-reply-textarea]");
		draw(true); // selected by scroll / live / Inbox: no focus steal
		expect(document.activeElement).not.toBe(reply());
		draw(true, 1); // opened from its highlight
		expect(document.activeElement).toBe(reply());
		act(() => root.unmount());
		container.remove();
	});

	it("margin cards wait for placement with opacity, not visibility (hidden boxes can't take focus)", () => {
		scroller = document.createElement("div");
		document.body.append(scroller);
		vi.stubGlobal("matchMedia", (q: string) => ({
			matches: q.includes("min-width"),
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
		vi.stubGlobal("requestAnimationFrame", () => 1); // placement never runs
		const focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		act(() => {
			root.render(
				<ThreadPanel
					threads={[thread("a")]}
					currentAuthor={AUTHOR}
					open
					onOpenChange={vi.fn()}
					onReply={vi.fn()}
					onResolve={vi.fn()}
					onReopen={vi.fn()}
					composing={{
						anchor: { from: 0, to: 1, quote: "H", mode: "quote" },
						quoteText: "H",
					}}
					onSubmitNewThread={vi.fn()}
					onCancelCompose={vi.fn()}
					margin={margin()}
				/>,
			);
		});
		const cards = [
			...document.querySelectorAll<HTMLElement>("[data-margin-card]"),
		];
		expect(cards.length).toBe(2);
		for (const card of cards) expect(card.style.visibility).not.toBe("hidden");
		// The unplaced card sits at the top of the note: a plain focus() would
		// scroll the note to the top (owner bug: "page auto-scrolls to the top").
		expect(focusSpy).toHaveBeenCalled();
		for (const call of focusSpy.mock.calls)
			expect(call[0]).toEqual({ preventScroll: true });
		focusSpy.mockRestore();
		expect(document.activeElement).toBe(
			document.querySelector("[data-new-thread-textarea]"),
		);
		act(() => root.unmount());
		container.remove();
		scroller.remove();
		vi.unstubAllGlobals();
	});
});
