// @vitest-environment happy-dom

import { getAllByRole, getByRole, within } from "@testing-library/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	DocumentNarrowList,
	LOCKED_TABLE_MIN_INLINE_SIZE,
} from "./DocumentNarrowList";
import type { DocumentListingState } from "./documentListingState";
import {
	clampPeekListWidth,
	NAV_TABLE_MIN_WIDTH,
	type NavDensityTier,
	resolveNavDensity,
} from "./navDensity";
import { buildRows, viewWith } from "./testFixtures";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const LISTED: DocumentListingState = { kind: "listed" };

/** happy-dom has no layout: a fake observer lets the test drive the width. */
const observers: { callback: ResizeObserverCallback; target?: Element }[] = [];
class FakeResizeObserver {
	private entry: { callback: ResizeObserverCallback; target?: Element };
	constructor(callback: ResizeObserverCallback) {
		this.entry = { callback };
		observers.push(this.entry);
	}
	observe(target: Element) {
		this.entry.target = target;
	}
	disconnect() {}
	unobserve() {}
}

function resizeList(width: number) {
	const list = document.querySelector("[data-nav-tier]");
	act(() => {
		for (const { callback, target } of observers) {
			if (target !== list) continue;
			callback(
				[{ contentRect: { width } } as ResizeObserverEntry],
				{} as ResizeObserver,
			);
		}
	});
}

describe("DocumentNarrowList stacked -> grid switch", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		observers.length = 0;
		vi.stubGlobal("ResizeObserver", FakeResizeObserver);
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		vi.unstubAllGlobals();
	});

	function render(navTier: NavDensityTier, navTierLocked = false) {
		act(() => {
			root.render(
				<DocumentNarrowList
					rows={buildRows()}
					view={viewWith()}
					listing={LISTED}
					onOpenDocument={vi.fn()}
					onFilterChange={vi.fn()}
					onShowAllDocuments={vi.fn()}
					onRetryListing={vi.fn()}
					navTier={navTier}
					navTierLocked={navTierLocked}
				/>,
			);
		});
	}

	const list = () => container.querySelector<HTMLElement>("[data-nav-tier]");
	const firstRow = () =>
		container.querySelector<HTMLElement>("[data-document-row-index]");

	it("Table tier = one-line grid cells under headers", () => {
		render("card");
		expect(list()?.dataset.rowLayout).toBe("stacked");
		expect(container.querySelector('[role="columnheader"]')).toBeNull();

		render("table");
		expect(list()?.dataset.rowLayout).toBe("grid");
		expect(
			container.querySelectorAll('[role="columnheader"]').length,
		).toBeGreaterThan(1);
		// Every cell carries a stable id shared with the stacked layout.
		const ids = Array.from(
			firstRow()?.querySelectorAll<HTMLElement>("[data-flip-id]") ?? [],
			(node) => node.dataset.flipId,
		);
		expect(ids).toContain("/ws/alpha.md::name");
		expect(ids).toContain("/ws/alpha.md::modified");

		render("list");
		expect(list()?.dataset.rowLayout).toBe("stacked");
		expect(container.querySelector('[role="columnheader"]')).toBeNull();
	});

	it("never shows the grid on Rail, which hides the secondary info", () => {
		render("rail");
		resizeList(NAV_TABLE_MIN_WIDTH + 50);
		expect(list()?.dataset.rowLayout).toBe("stacked");
	});

	it("a locked Table in a narrow list keeps its width and scrolls sideways", () => {
		render("table", true);
		expect(list()?.dataset.rowLayout).toBe("grid");
		const body = container.querySelector<HTMLElement>("[data-table-body]");
		const content = body?.firstElementChild as HTMLElement | null;
		expect(content?.style.minInlineSize).toBe(
			`${LOCKED_TABLE_MIN_INLINE_SIZE}px`,
		);
		const track = container.querySelector<HTMLElement>("[data-header-track]");
		expect(track?.style.minInlineSize).toBe(
			`${LOCKED_TABLE_MIN_INLINE_SIZE}px`,
		);
		// Header follows the body's sideways scroll.
		if (!body || !track) throw new Error("missing");
		body.scrollLeft = 30;
		act(() => {
			body.dispatchEvent(new Event("scroll"));
		});
		expect(track.style.transform).toBe(`translateX(${-body.scrollLeft}px)`);
	});

	it.each([
		["card", 400],
		["list", 260],
	] as const)("a locked %s keeps its own min width and scrolls sideways", (tier, min) => {
		render(tier, true);
		expect(list()?.dataset.rowLayout).toBe("stacked");
		const body = container.querySelector<HTMLElement>("[data-table-body]");
		const content = body?.firstElementChild as HTMLElement | null;
		expect(content?.style.minInlineSize).toBe(`${min}px`);
	});

	it("an auto Card sets no minimum", () => {
		render("card");
		const body = container.querySelector<HTMLElement>("[data-table-body]");
		const content = body?.firstElementChild as HTMLElement | null;
		expect(content?.style.minInlineSize).toBe("");
	});

	it("locked Table: header and row cells are one accessible grid", () => {
		render("table", true);
		const grid = getByRole(container, "grid", { name: "Documents" });
		const headers = getAllByRole(grid, "columnheader");
		expect(headers.length).toBeGreaterThan(1);
		expect(grid.getAttribute("aria-colcount")).toBe(String(headers.length));
		const rows = getAllByRole(grid, "row").filter(
			(row) => within(row).queryAllByRole("gridcell").length > 0,
		);
		expect(rows.length).toBeGreaterThan(0);
		for (const row of rows) {
			const cells = within(row).getAllByRole("gridcell");
			expect(cells.length).toBe(headers.length);
			cells.forEach((cell, i) => {
				const header = headers[i] as HTMLElement;
				expect(cell.getAttribute("aria-colindex")).toBe(String(i + 1));
				expect(header.getAttribute("aria-colindex")).toBe(String(i + 1));
			});
		}
	});

	it("an auto Table sets no minimum (fits the list)", () => {
		render("table");
		const body = container.querySelector<HTMLElement>("[data-table-body]");
		const content = body?.firstElementChild as HTMLElement | null;
		expect(content?.style.minInlineSize).toBe("");
	});

	it("widens the name -> secondary gap via a CSS var as the list nears the switch", () => {
		render("list");
		resizeList(NAV_TABLE_MIN_WIDTH - 200);
		expect(list()?.style.getPropertyValue("--sidebar-compact-meta-gap")).toBe(
			"0px",
		);
		resizeList(NAV_TABLE_MIN_WIDTH - 40);
		expect(list()?.style.getPropertyValue("--sidebar-compact-meta-gap")).toBe(
			"14.4px",
		);
	});
});

describe("Table tier reachability", () => {
	it("can be entered by dragging on a 1280px window with the sidebar open", () => {
		const SIDEBAR_WIDTH = 220;
		const { listWidth } = clampPeekListWidth({
			availableWidth: 1280 - SIDEBAR_WIDTH,
			desiredWidth: Number.POSITIVE_INFINITY,
		});
		// Even coming from Card, past the hysteresis band.
		expect(resolveNavDensity({ width: listWidth, previous: "card" }).tier).toBe(
			"table",
		);
	});
});
