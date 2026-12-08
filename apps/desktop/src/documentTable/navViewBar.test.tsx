// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	closePluginScreen,
	inboxScreenOpenStore,
} from "../plugins/pluginScreenStore";
import {
	currentPathStore,
	showViewBarStore,
	workspaceStore,
} from "../store/state";
import { DocumentNarrowList } from "./DocumentNarrowList";
import type { DocumentListingState } from "./documentListingState";
import {
	documentTableViewStore,
	saveCurrentViewAs,
	selectSavedView,
	setDocumentTableGroupBy,
} from "./documentTableStore";
import {
	getSavedViews,
	loadWorkspaceSavedViews,
	setViewStoreFactoryForTest,
} from "./documentViewsFileStore";
import { NavListHeader } from "./NavListHeader";
import { NavViewBar } from "./NavViewBar";
import { buildRows, viewWith } from "./testFixtures";
import { createLocalStorageViewStore } from "./viewStores";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const LISTED: DocumentListingState = { kind: "listed" };
const WORKSPACE = "/ws-bar";

/** Lays the saved options out along `axis`, 40px apart, so drops can be measured in jsdom. */
function layOut(elements: Element[], axis: "x" | "y" = "y") {
	elements.forEach((element, index) => {
		const start = index * 40;
		(element as HTMLElement).getBoundingClientRect = () =>
			({
				top: axis === "y" ? start : 0,
				left: axis === "x" ? start : 0,
				height: 32,
				width: 32,
			}) as DOMRect;
	});
}

function pointer(
	target: EventTarget,
	type: "pointerdown" | "pointermove" | "pointerup",
	x: number,
	y: number,
) {
	act(() => {
		target.dispatchEvent(
			new MouseEvent(type, {
				bubbles: true,
				cancelable: true,
				button: 0,
				clientX: x,
				clientY: y,
			}),
		);
	});
}

describe("left view bar", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(async () => {
		showViewBarStore.set(false);
		const map = new Map<string, string>();
		setViewStoreFactoryForTest((ws) =>
			createLocalStorageViewStore(
				{
					getItem: (k) => map.get(k) ?? null,
					setItem: (k, v) => void map.set(k, v),
				},
				ws,
			),
		);
		workspaceStore.set((state) => ({
			...state,
			workspacePath: WORKSPACE,
			navHiddenViews: {},
			selectedSavedViews: {},
		}));
		await loadWorkspaceSavedViews(WORKSPACE);
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		closePluginScreen();
		document.body.innerHTML = "";
		selectSavedView(null);
		setDocumentTableGroupBy(null);
		showViewBarStore.set(false);
		workspaceStore.set((state) => ({
			...state,
			workspacePath: null,
			navHiddenViews: {},
			selectedSavedViews: {},
		}));
		setViewStoreFactoryForTest(null);
		vi.restoreAllMocks();
	});

	const bar = () => {
		act(() => root.render(<NavViewBar />));
	};
	const options = () =>
		Array.from(
			container.querySelectorAll<HTMLElement>("[data-nav-view-bar-option]"),
		);
	const keys = () =>
		options().map((el) => el.getAttribute("data-nav-view-bar-option"));
	const option = (key: string) =>
		container.querySelector<HTMLElement>(
			`[data-nav-view-bar-option="${key}"]`,
		) as HTMLElement;

	it("lists built-ins then saved views, marks the active one, and selects on click", async () => {
		const a = saveCurrentViewAs("Alpha") as string;
		const b = saveCurrentViewAs("Beta") as string;
		selectSavedView(null);
		bar();
		expect(keys()).toEqual([
			"recent",
			"folder",
			"tag",
			"inbox",
			`saved:${a}`,
			`saved:${b}`,
		]);
		expect(option("recent").getAttribute("aria-pressed")).toBe("true");
		expect(option(`saved:${a}`).getAttribute("aria-label")).toBe("Alpha view");

		await act(async () => option("folder").click());
		expect(documentTableViewStore.get().groupBy).not.toBeNull();
		expect(option("folder").getAttribute("aria-pressed")).toBe("true");

		await act(async () => option(`saved:${b}`).click());
		expect(documentTableViewStore.get().activeSavedViewId).toBe(b);
		expect(option(`saved:${b}`).getAttribute("aria-pressed")).toBe("true");
	});

	it("the Inbox is a built-in entry: opens its screen; any other view leaves it", async () => {
		bar();
		await act(async () => option("inbox").click());
		expect(inboxScreenOpenStore.get()).toBe(true);
		expect(option("inbox").getAttribute("aria-pressed")).toBe("true");
		expect(option("recent").getAttribute("aria-pressed")).toBe("false");
		// Recent is still the list's view underneath; picking it leaves the Inbox.
		await act(async () => option("recent").click());
		expect(inboxScreenOpenStore.get()).toBe(false);
		expect(option("recent").getAttribute("aria-pressed")).toBe("true");
	});

	it("hiding the active Inbox falls back to Recent", async () => {
		bar();
		await act(async () => option("inbox").click());
		await act(async () => {
			option("inbox").dispatchEvent(
				new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
			);
		});
		expect(inboxScreenOpenStore.get()).toBe(false);
		expect(option("inbox").className).toContain("opacity-50");
	});

	it("keeps an open document open when a view is picked", async () => {
		currentPathStore.set("/ws-bar/note.md");
		bar();
		await act(async () => option("tag").click());
		expect(currentPathStore.get()).toBe("/ws-bar/note.md");
		currentPathStore.set(undefined);
	});

	it("dims a built-in hidden on right-click; clicking it restores it", async () => {
		bar();
		await act(async () => {
			option("tag").dispatchEvent(
				new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
			);
		});
		expect(keys()).toEqual(["recent", "folder", "tag", "inbox"]);
		expect(option("tag").className).toContain("opacity-50");
		await act(async () => option("tag").click());
		expect(option("tag").className).not.toContain("opacity-50");
		expect(option("tag").getAttribute("aria-pressed")).toBe("true");
	});

	it("opens the saved-view menu on right-click", async () => {
		const a = saveCurrentViewAs("Alpha") as string;
		bar();
		await act(async () => {
			option(`saved:${a}`).dispatchEvent(
				new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
			);
		});
		const items = Array.from(
			document.body.querySelectorAll('[role="menuitem"]'),
		).map((el) => el.textContent);
		expect(items.some((text) => text?.includes("Rename"))).toBe(true);
		expect(items.some((text) => text?.includes("Delete"))).toBe(true);
	});

	it("drags a saved view before another to reorder; built-ins don't drag", async () => {
		const a = saveCurrentViewAs("Alpha") as string;
		const b = saveCurrentViewAs("Beta") as string;
		const c = saveCurrentViewAs("Gamma") as string;
		bar();
		const saved = [a, b, c].map((id) => option(`saved:${id}`));
		layOut(saved);
		expect(option("recent").hasAttribute("data-reorder-id")).toBe(false);
		await act(async () => saved[0].click());
		// Gamma (y≈80) dragged above Alpha's midpoint (16).
		pointer(saved[2], "pointerdown", 16, 96);
		pointer(window, "pointermove", 16, 60);
		expect(saved[2].className).toContain("opacity-50");
		pointer(window, "pointermove", 16, 4);
		expect(saved[0].className).toContain("before:-top-0.5");
		pointer(window, "pointerup", 16, 4);
		await act(async () => saved[2].click());
		expect(getSavedViews(WORKSPACE).map((view) => view.id)).toEqual([c, a, b]);
		expect(keys().slice(4)).toEqual([`saved:${c}`, `saved:${a}`, `saved:${b}`]);
		// The click that ends a drag does not select the dragged view.
		expect(documentTableViewStore.get().activeSavedViewId).toBe(a);
	});

	it("a press without movement past the threshold is a plain click", async () => {
		const a = saveCurrentViewAs("Alpha") as string;
		const b = saveCurrentViewAs("Beta") as string;
		bar();
		const saved = [a, b].map((id) => option(`saved:${id}`));
		layOut(saved);
		expect(option(`saved:${a}`).getAttribute("aria-pressed")).toBe("false");
		pointer(saved[0], "pointerdown", 16, 16);
		pointer(window, "pointermove", 17, 18);
		pointer(window, "pointerup", 17, 18);
		await act(async () => saved[0].click());
		expect(getSavedViews(WORKSPACE).map((view) => view.id)).toEqual([a, b]);
		expect(documentTableViewStore.get().activeSavedViewId).toBe(a);
	});

	it("Escape cancels a drag without moving anything", () => {
		const a = saveCurrentViewAs("Alpha") as string;
		const b = saveCurrentViewAs("Beta") as string;
		bar();
		const saved = [a, b].map((id) => option(`saved:${id}`));
		layOut(saved);
		pointer(saved[1], "pointerdown", 16, 56);
		pointer(window, "pointermove", 16, 4);
		act(() => {
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		});
		expect(saved[0].className).not.toContain("before:");
		pointer(window, "pointerup", 16, 4);
		expect(getSavedViews(WORKSPACE).map((view) => view.id)).toEqual([a, b]);
	});

	it("hides only the list header's switcher while the bar is on", () => {
		showViewBarStore.set(true);
		act(() =>
			root.render(
				<NavListHeader
					variant="tabs"
					trailing={<span data-testid="trailing" />}
					end={<span data-testid="end" />}
				/>,
			),
		);
		expect(container.querySelector("[data-nav-view-switcher]")).toBeNull();
		expect(container.querySelector('[data-testid="trailing"]')).not.toBeNull();
		expect(container.querySelector('[data-testid="end"]')).not.toBeNull();
		expect(
			container.querySelector('[aria-label="Sort documents"]'),
		).not.toBeNull();

		act(() =>
			root.render(
				<DocumentNarrowList
					rows={buildRows()}
					view={viewWith()}
					listing={LISTED}
					onOpenDocument={vi.fn()}
					onFilterChange={vi.fn()}
					onShowAllDocuments={vi.fn()}
					onRetryListing={vi.fn()}
					navTier="rail"
				/>,
			),
		);
		expect(container.querySelector("[data-nav-view-dot]")).toBeNull();

		showViewBarStore.set(false);
		act(() => root.render(<NavListHeader variant="tabs" />));
		expect(container.querySelector("[data-nav-view-switcher]")).not.toBeNull();
	});
});
