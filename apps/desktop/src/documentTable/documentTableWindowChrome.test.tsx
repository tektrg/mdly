// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentNarrowList } from "./DocumentNarrowList";
import { DocumentTable } from "./DocumentTable";
import type { DocumentListingState } from "./documentListingState";
import { buildRows, viewWith } from "./testFixtures";
import {
	WINDOW_BAND_ROW_CLASS,
	WINDOW_CHROME_INSET_CLASS,
} from "./windowChromeInset";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const LISTED: DocumentListingState = { kind: "listed" };

/**
 * B2 — the window-drag strip (`.desktop-window-drag-strip`, fixed, z-10,
 * `-webkit-app-region: drag`) and the two floating pills that live inside it
 * (note-actions at the inline end, show-sidebar at the inline start) own the
 * top band of the window. `Toolbar` renders only fixed content, so the first
 * in-flow child of `<main>` starts at y=0 — i.e. underneath all three.
 *
 * Both document-table headers must reserve that band rather than fight it on
 * z-index: the drag strip swallows pointer events for anything painted below
 * it, so a filter box inside the band is both covered by the pill and, per
 * Chromium's paint-order resolution of `-webkit-app-region`, not reliably
 * clickable at all.
 */
function indexCss(): string {
	return readFileSync(join(import.meta.dirname, "..", "index.css"), {
		encoding: "utf8",
	});
}

function dragStripBlockSize(): string {
	// `import.meta.dirname`, not `new URL(...)`: happy-dom replaces the global
	// `URL`, and `fileURLToPath` then rejects it.
	const css = readFileSync(join(import.meta.dirname, "..", "index.css"), {
		encoding: "utf8",
	});
	const rule = css.match(
		/\.desktop-window-drag-strip\s*\{[^}]*block-size:\s*([^;]+);/,
	);
	if (!rule?.[1]) throw new Error("drag strip block-size not found");
	return rule[1].trim();
}

describe("document table window chrome (B2)", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
	});

	function headerClassName(): string {
		return container.querySelector<HTMLElement>("header")?.className ?? "";
	}

	it("reserves exactly the drag strip's height, so the two cannot drift", () => {
		// The floor is the strip height itself; if `index.css` ever changes it,
		// this test fails instead of the header silently sliding back under it.
		expect(dragStripBlockSize()).toBe("var(--mdly-window-band-height)");
		const band = indexCss().match(/\.mdly-window-top\s*\{[^}]*\}/)?.[0];
		expect(band).toContain("var(--mdly-window-band-height)");
	});

	it("starts the full table's header content below the drag strip", () => {
		act(() => {
			root.render(
				<DocumentTable
					rows={buildRows()}
					view={viewWith()}
					listing={LISTED}
					onOpenDocument={vi.fn()}
					onFilterChange={vi.fn()}
					onToggleSort={vi.fn()}
					onRetryListing={vi.fn()}
				/>,
			);
		});

		expect(headerClassName()).toContain(WINDOW_CHROME_INSET_CLASS);
		// A physical `pt-*` on the same element would silently win or lose
		// depending on class order, and violates the repo's logical-props rule.
		expect(headerClassName()).not.toMatch(/\bpt-\d/);
		expect(headerClassName()).not.toMatch(/\bpy-\d/);
	});

	it("starts the narrow list's header content below the drag strip", () => {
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
				/>,
			);
		});

		expect(headerClassName()).toContain(WINDOW_CHROME_INSET_CLASS);
		expect(headerClassName()).not.toMatch(/\bpt-\d/);
		expect(headerClassName()).not.toMatch(/\bpy-\d/);
	});

	it("keeps the drag band slim: the traffic-light row, room for the pill", () => {
		// Owner 2026-12-13: one slim row, not a 2.75rem band plus the tab strip.
		const height = indexCss().match(
			/--mdly-window-band-height:\s*([^;]+);/,
		)?.[1];
		expect(height?.replace(/\s+/g, " ")).toBe(
			"max( 2.25rem, var(--hubble-traffic-light-top-inset, 0px) )",
		);
		// The 2rem note-actions pill is centred in the band, not hung below it.
		expect(indexCss()).toMatch(
			/\.mdly-window-band-pill\s*\{\s*inset-block-start:\s*calc\(\(var\(--mdly-window-band-height\) - 2rem\) \/ 2\);/,
		);
	});

	it("the tab strip is the band itself: no empty row below it, painted over the drag strip", () => {
		// Owner 2026-12-14: tab chips on the ⋯ pill's row. A strip that only
		// reserved the band (padding) left a 36px band plus a tab row.
		const rule = indexCss().match(
			/\.mdly-window-top\.mdly-window-band-row\s*\{([^}]*)\}/,
		)?.[1];
		if (!rule) throw new Error("band-row rule not found in index.css");
		expect(rule).toMatch(/padding-block-start:\s*0;/);
		// Floating (owner 2026-12-14): overlaid, no background, so the note
		// scrolls under the chips instead of starting below a solid row.
		expect(rule).toMatch(/position:\s*absolute;/);
		expect(rule).not.toMatch(/background/);
		expect(rule).toMatch(/block-size:\s*var\(--mdly-window-band-height\);/);
		// Above `.desktop-window-drag-strip` (z-10), or its no-drag tabs lose
		// Chromium's paint-order app-region test.
		expect(rule).toMatch(/z-index:\s*var\(--z-chrome\);/);
		expect(WINDOW_BAND_ROW_CLASS.split(" ")).toEqual(
			expect.arrayContaining([
				WINDOW_CHROME_INSET_CLASS,
				"mdly-window-band-row",
				"desktop-window-drag-region",
			]),
		);
	});

	it("the ⋯ pill stays no-drag and above the band row (9a7e671 bug)", () => {
		const toolbar = readFileSync(
			join(import.meta.dirname, "..", "components", "Toolbar.tsx"),
			{ encoding: "utf8" },
		);
		const pill = toolbar.match(
			/className="([^"]*mdly-window-band-pill[^"]*)"/,
		)?.[1];
		expect(pill).toContain("desktop-window-no-drag");
		expect(pill).toMatch(/\bfixed\b/);
		// z-30 > the band row's --z-chrome (20); the strip's box must also end
		// before the pill (TabStrip.test.tsx), since it is a later drag region.
		expect(pill).toMatch(/\bz-30\b/);
		expect(toolbar).toContain("[BAND_PILL_ATTR]");
	});

	it("reserves the band once: a surface under the tab strip gets a normal gap", () => {
		// The selector that turns the band off (index.css). Custom-property
		// inheritance isn't modelled by happy-dom, so match the selector itself.
		const reset = indexCss().match(
			/([^{}]+)\{\s*--mdly-window-band:\s*var\(--space-2\);/,
		)?.[1];
		if (!reset) throw new Error("band reset rule not found in index.css");
		const selector = reset.replace(/\/\*[\s\S]*?\*\//g, "").trim();
		container.innerHTML = `
			<section data-window-stack>
				<div class="${WINDOW_CHROME_INSET_CLASS}" data-tab-strip><span id="in-strip"></span></div>
				<div id="below"><header class="${WINDOW_CHROME_INSET_CLASS}"></header></div>
			</section>
			<div data-window-row>
				<nav class="${WINDOW_CHROME_INSET_CLASS}"></nav>
				<section id="beside" data-window-stack></section>
			</div>`;
		const off = (q: string) =>
			(container.querySelector(q) as HTMLElement).matches(selector);
		// The list under the strip (and everything in it) loses the band…
		expect(off("#below")).toBe(true);
		expect(off("#in-strip")).toBe(true);
		// …the strip itself keeps it, and a column beside a sidebar is untouched.
		expect(off("[data-tab-strip]")).toBe(false);
		expect(off("#beside")).toBe(false);
	});
});
