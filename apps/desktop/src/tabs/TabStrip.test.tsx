// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BAND_PILL_ATTR } from "./bandLayout";
import { TabStrip } from "./TabStrip";
import { EMPTY_TABS } from "./tabModel";
import { tabsEnabledStore, tabsStore } from "./tabStore";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("TabStrip in the window's drag band", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		tabsEnabledStore.set(true);
		tabsStore.set({
			tabs: [
				{ id: "a", path: "/w/a.md", title: "a" },
				{ id: "b", path: "/w/b.md", title: "b" },
			],
			activeId: "a",
			closed: [],
		});
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		tabsStore.set(EMPTY_TABS);
		tabsEnabledStore.set(false);
	});

	it("drags the window from empty band space, but every tab is clickable", () => {
		act(() => root.render(<TabStrip />));
		const strip = container.querySelector<HTMLElement>("[data-tab-strip]");
		expect(strip?.classList.contains("desktop-window-drag-region")).toBe(true);
		expect(strip?.hasAttribute("data-window-no-drag")).toBe(false);
		const tabs = container.querySelectorAll<HTMLElement>('[role="tab"]');
		expect(tabs).toHaveLength(2);
		for (const tab of tabs)
			expect(tab.hasAttribute("data-window-no-drag")).toBe(true);
		// Hover shows the view-bar style tooltip (title + path), not a native title.
		for (const tab of tabs) {
			expect(tab.getAttribute("data-slot")).toBe("tooltip-trigger");
			expect(tab.hasAttribute("title")).toBe(false);
		}
	});

	it("draws tabs as band chips, not as a row under the band", () => {
		act(() => root.render(<TabStrip />));
		const strip = container.querySelector<HTMLElement>("[data-tab-strip]");
		expect(strip?.className).toContain("mdly-window-band-row");
		expect(strip?.className).not.toMatch(/border-b|\bbg-/);
		// Shadow room: nothing clips the chips' shadow (owner 2026-12-14).
		expect(strip?.className).not.toMatch(/overflow-hidden/);
		const list = container.querySelector<HTMLElement>('[role="tablist"]');
		expect(list?.className).toMatch(/-my-3/);
		expect(list?.className).toMatch(/\bpy-3\b/);
		const tab = container.querySelector<HTMLElement>('[role="tab"]');
		expect(tab?.className).toContain("rounded-full");
		expect(tab?.className).toContain("backdrop-blur-md");
	});

	it("tabs stop shrinking at 7rem, then the row scrolls with a hidden scrollbar", () => {
		tabsStore.set({
			tabs: Array.from({ length: 12 }, (_, i) => ({
				id: `t${i}`,
				path: `/w/t${i}.md`,
				title: `note ${i}`,
			})),
			activeId: "t0",
			closed: [],
		});
		act(() => root.render(<TabStrip />));
		const tabs = [...container.querySelectorAll<HTMLElement>('[role="tab"]')];
		// Compact mode (narrow strip) must not lower the floor either.
		for (const tab of tabs) {
			expect(tab.className).toMatch(/\bmin-w-28\b/);
			expect(tab.className).toMatch(/\bshrink\b/);
			expect(tab.className).not.toMatch(/\bmin-w-(1[0-9]|[0-9]|2[0-7])\b/);
		}
		const list = container.querySelector<HTMLElement>('[role="tablist"]');
		expect(list?.className).toMatch(/\bmin-w-0\b/);
		expect(list?.className).toMatch(/overflow-x-auto/);
		expect(list?.className).toContain("[scrollbar-width:none]");
	});

	it("its drag box stops before the ⋯ pill, so the pill stays clickable", () => {
		// 9a7e671 bug: the strip spanned the pane with padding only; as a drag
		// region after the pill in the DOM it swallowed the pill's clicks.
		const pill = document.createElement("div");
		pill.setAttribute(BAND_PILL_ATTR, "");
		pill.getBoundingClientRect = () =>
			({ left: 900, right: 1000, width: 100, top: 2, bottom: 34 }) as DOMRect;
		document.body.append(pill);
		container.getBoundingClientRect = () =>
			({ left: 300, right: 1012, width: 712, top: 0, bottom: 800 }) as DOMRect;
		act(() => root.render(<TabStrip />));
		const strip = container.querySelector<HTMLElement>("[data-tab-strip]");
		expect(strip?.style.paddingInlineEnd).toBe("");
		// pane end 1012 - pill start 900 + 8 gap → the box ends at 892 < 900.
		expect(strip?.style.insetInlineEnd).toBe("120px");
		pill.remove();
	});
});
