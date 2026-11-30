// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cardDate } from "./DocumentListRow";
import {
	FOLDER_CHIP_TOOLTIP_DELAY_MS,
	FolderChip,
	lastFolderName,
} from "./FolderChip";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("lastFolderName", () => {
	it("keeps only the innermost folder", () => {
		expect(
			lastFolderName("command-bar-macos-paradee/.build/checkouts/x/src/sqlite"),
		).toBe("sqlite");
		expect(lastFolderName("briefs")).toBe("briefs");
		expect(lastFolderName("a\\b\\c")).toBe("c");
		expect(lastFolderName("a/b/")).toBe("b");
	});

	it("is empty for the workspace root", () => {
		expect(lastFolderName("—")).toBe("");
		expect(lastFolderName("")).toBe("");
	});
});

describe("cardDate", () => {
	const now = new Date(2026, 10, 3, 23, 0);
	const modified = Math.floor(new Date(2026, 10, 3, 22, 50).getTime() / 1000);
	const created = Math.floor(new Date(2026, 9, 29, 9, 12).getTime() / 1000);
	const row = { modifiedAt: modified, createdAt: created };
	it("shows modified by default and when sorting by modified", () => {
		expect(cardDate(row, undefined, now).field).toBe("modified");
		expect(cardDate(row, "modified", now).label).toBe("10:50 PM");
	});
	it("shows created when sorting by created", () => {
		const date = cardDate(row, "created", now);
		expect(date.field).toBe("created");
		expect(date.label).toBe("29 Oct");
	});
	it("tooltip lists both fields with full datetimes", () => {
		expect(cardDate(row, "name", now).title).toBe(
			"Modified  3 Nov 2026, 10:50 PM\nCreated   29 Oct 2026, 9:12 AM",
		);
	});
});

describe("FolderChip hover tooltip", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		vi.useFakeTimers();
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		vi.useRealTimers();
	});

	it("opens a styled tooltip with the full folder path after 800ms", async () => {
		await act(async () => {
			root.render(<FolderChip folderLabel="Areas/memory" />);
		});
		const chip = container.querySelector<HTMLElement>("[data-folder-chip]");
		expect(chip).not.toBeNull();
		expect(chip?.title).toBe("");

		await act(async () => {
			chip?.dispatchEvent(
				new PointerEvent("pointerenter", { pointerType: "mouse" }),
			);
			chip?.dispatchEvent(new MouseEvent("mouseenter"));
			chip?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
		});

		await act(async () => {
			await vi.advanceTimersByTimeAsync(FOLDER_CHIP_TOOLTIP_DELAY_MS - 100);
		});
		expect(
			document.body.querySelector('[data-slot="tooltip-content"]'),
		).toBeNull();

		await act(async () => {
			await vi.advanceTimersByTimeAsync(100);
		});
		const tooltip = document.body.querySelector(
			'[data-slot="tooltip-content"]',
		);
		expect(tooltip?.textContent).toBe("Areas/memory");
	});
});
