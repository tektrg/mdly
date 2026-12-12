import { describe, expect, it } from "vitest";
import { isCleanLinkClick } from "./LinkClickExtension";

const none = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
const press = { x: 10, y: 10, href: "a.md" };
const release = { x: 10, y: 10, href: "a.md", detail: 1 };

describe("isCleanLinkClick", () => {
	it("follows a plain click on a link", () => {
		expect(
			isCleanLinkClick({
				press,
				release,
				modifiers: none,
				selectionEmpty: true,
			}),
		).toBe(true);
	});
	it("follows ⌘-click and ⌘⇧-click (new tab is the host's call)", () => {
		for (const modifiers of [
			{ ...none, metaKey: true },
			{ ...none, metaKey: true, shiftKey: true },
		]) {
			expect(
				isCleanLinkClick({ press, release, modifiers, selectionEmpty: false }),
			).toBe(true);
		}
	});
	it("ignores a drag across the link", () => {
		expect(
			isCleanLinkClick({
				press,
				release: { ...release, x: 40 },
				modifiers: none,
				selectionEmpty: true,
			}),
		).toBe(false);
	});
	it("ignores a click that leaves a selection", () => {
		expect(
			isCleanLinkClick({
				press,
				release,
				modifiers: none,
				selectionEmpty: false,
			}),
		).toBe(false);
	});
	it("ignores double-click, Shift-click and Alt-click", () => {
		expect(
			isCleanLinkClick({
				press,
				release: { ...release, detail: 2 },
				modifiers: none,
				selectionEmpty: true,
			}),
		).toBe(false);
		expect(
			isCleanLinkClick({
				press,
				release,
				modifiers: { ...none, shiftKey: true },
				selectionEmpty: true,
			}),
		).toBe(false);
		expect(
			isCleanLinkClick({
				press,
				release,
				modifiers: { ...none, altKey: true },
				selectionEmpty: true,
			}),
		).toBe(false);
	});
	it("ignores press on one link and release on another, or no press", () => {
		expect(
			isCleanLinkClick({
				press,
				release: { ...release, href: "b.md" },
				modifiers: none,
				selectionEmpty: true,
			}),
		).toBe(false);
		expect(
			isCleanLinkClick({
				press: null,
				release,
				modifiers: none,
				selectionEmpty: true,
			}),
		).toBe(false);
	});
});
