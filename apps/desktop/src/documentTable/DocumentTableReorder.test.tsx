// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspacePathStore, workspaceStore } from "../store/state";
import { DocumentTable } from "./DocumentTable";
import type { DocumentListingState } from "./documentListingState";
import { resetDocumentTableLayoutForTests } from "./documentTableLayout";
import {
	getCurrentColumnOrder,
	getCurrentPropertyColumns,
	togglePropertyColumn,
} from "./documentTableStore";
import type { DocumentTableRow } from "./documentTableView";
import { buildRows, viewWith } from "./testFixtures";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const LISTED: DocumentListingState = { kind: "listed" };

function dragData() {
	const store: Record<string, string> = {};
	return {
		effectAllowed: "none",
		dropEffect: "none",
		setData: (key: string, value: string) => {
			store[key] = value;
		},
		getData: (key: string) => store[key] ?? "",
	};
}

function fireDrag(
	target: Element,
	type: "dragstart" | "dragover" | "drop" | "dragend",
	dataTransfer: ReturnType<typeof dragData>,
	clientX = 0,
) {
	const event = new Event(type, { bubbles: true, cancelable: true });
	Object.assign(event, { dataTransfer, clientX });
	act(() => {
		target.dispatchEvent(event);
	});
	return event;
}

/** Lays header cells out 100px wide each: centers at 50, 150, 250, ... */
function layOutHeader(container: HTMLElement) {
	headerCells(container).forEach((cell, index) => {
		cell.getBoundingClientRect = () =>
			({ left: index * 100, width: 100 }) as DOMRect;
	});
}

function headerCells(container: HTMLElement) {
	return Array.from(
		container.querySelectorAll<HTMLElement>('[role="columnheader"]'),
	);
}

function headerLabels(container: HTMLElement) {
	return headerCells(container).map(
		(cell) => cell.querySelector("button")?.textContent,
	);
}

describe("DocumentTable column reorder", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(async () => {
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		localStorage.clear();
		resetDocumentTableLayoutForTests();
		workspacePathStore.set(`/ws-builtin-${Math.random()}`);
		await new Promise((resolve) => setTimeout(resolve, 0));
		act(() => {
			root.render(
				<DocumentTable
					rows={buildRows() as DocumentTableRow[]}
					view={viewWith()}
					listing={LISTED}
					onOpenDocument={vi.fn()}
					onFilterChange={vi.fn()}
					onToggleSort={vi.fn()}
					onRetryListing={vi.fn()}
				/>,
			);
		});
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
	});

	it("drops Folder past Modified, shows the drop bar, and persists", () => {
		expect(headerLabels(container)).toEqual([
			"Name",
			"⠿Folder",
			"⠿Modified",
			"⠿Created",
		]);
		layOutHeader(container);
		const dataTransfer = dragData();
		const cells = headerCells(container);

		fireDrag(cells[1], "dragstart", dataTransfer);
		const over = fireDrag(cells[2], "dragover", dataTransfer, 260);
		// Without this the browser snap-backs the drag: drop never fires.
		expect(over.defaultPrevented).toBe(true);
		expect(headerCells(container)[3]?.className).toContain("before:bg-primary");
		fireDrag(cells[2], "drop", dataTransfer, 260);

		expect(headerLabels(container)).toEqual([
			"Name",
			"⠿Modified",
			"⠿Folder",
			"⠿Created",
		]);
		// Persisted as the view's one column order.
		const path = workspacePathStore.get() ?? "";
		expect(workspaceStore.get().documentViews[path]?.columnOrder).toEqual([
			"modified",
			"folder",
			"created",
		]);
		expect(
			headerCells(container).some((cell) =>
				cell.className.includes("before:bg-primary"),
			),
		).toBe(false);
	});

	it("accepts a drop over the pinned Name cell as 'first after Name'", () => {
		layOutHeader(container);
		const dataTransfer = dragData();
		const cells = headerCells(container);
		expect(cells[0]?.getAttribute("draggable")).toBe("false");

		fireDrag(cells[3], "dragstart", dataTransfer);
		const over = fireDrag(cells[0], "dragover", dataTransfer, 10);
		expect(over.defaultPrevented).toBe(true);
		fireDrag(cells[0], "drop", dataTransfer, 10);
		expect(headerLabels(container)).toEqual([
			"Name",
			"⠿Created",
			"⠿Folder",
			"⠿Modified",
		]);
	});

	it("accepts a drop over the header's gaps and trailing gutter", () => {
		layOutHeader(container);
		const dataTransfer = dragData();
		const cells = headerCells(container);
		const gutter = container.querySelector("[data-header-add-cell]");
		if (!gutter) throw new Error("no gutter");

		fireDrag(cells[1], "dragstart", dataTransfer);
		const over = fireDrag(gutter, "dragover", dataTransfer, 900);
		expect(over.defaultPrevented).toBe(true);
		expect(headerCells(container)[3]?.className).toContain("after:bg-primary");
		fireDrag(gutter, "drop", dataTransfer, 900);
		expect(headerLabels(container)).toEqual([
			"Name",
			"⠿Modified",
			"⠿Created",
			"⠿Folder",
		]);
	});

	it("never starts a reorder from the resize handle", () => {
		const dataTransfer = dragData();
		const handle = headerCells(container)[1]?.querySelector(
			"[data-resize-handle]",
		);
		if (!handle) throw new Error("no handle");
		const start = fireDrag(handle, "dragstart", dataTransfer);
		expect(start.defaultPrevented).toBe(true);
		const over = fireDrag(headerCells(container)[2], "dragover", dataTransfer);
		expect(over.defaultPrevented).toBe(false);
	});

	it("ignores drags that did not start on a header cell (files, text)", () => {
		const over = fireDrag(headerCells(container)[2], "dragover", dragData());
		expect(over.defaultPrevented).toBe(false);
	});

	it("moves a column with Alt+Arrow on its focused sort button", async () => {
		const [, folder] = headerCells(container);
		const sortButton = folder?.querySelector("button");
		act(() => {
			sortButton?.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "ArrowRight",
					altKey: true,
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		// The view lives in a store whose notifications are async.
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		expect(headerLabels(container)).toEqual([
			"Name",
			"⠿Modified",
			"⠿Folder",
			"⠿Created",
		]);
	});
});

describe("DocumentTable property column reorder", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(async () => {
		localStorage.clear();
		resetDocumentTableLayoutForTests();
		workspacePathStore.set(`/ws-reorder-${Math.random()}`);
		await new Promise((resolve) => setTimeout(resolve, 0));
		togglePropertyColumn("prop:status");
		togglePropertyColumn("prop:due");
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		act(() => {
			root.render(
				<DocumentTable
					rows={buildRows() as DocumentTableRow[]}
					view={viewWith()}
					listing={LISTED}
					onOpenDocument={vi.fn()}
					onFilterChange={vi.fn()}
					onToggleSort={vi.fn()}
					onRetryListing={vi.fn()}
				/>,
			);
		});
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		for (const id of getCurrentPropertyColumns()) togglePropertyColumn(id);
	});

	it("drags a newly added property column before another one", () => {
		layOutHeader(container);
		const cells = headerCells(container);
		expect(cells[4]?.getAttribute("draggable")).toBe("true");

		const dataTransfer = dragData();
		fireDrag(cells[5], "dragstart", dataTransfer);
		const over = fireDrag(cells[4], "dragover", dataTransfer, 410);
		expect(over.defaultPrevented).toBe(true);
		fireDrag(cells[4], "drop", dataTransfer, 410);

		expect(getCurrentPropertyColumns()).toEqual(["prop:due", "prop:status"]);
		expect(headerLabels(container).slice(0, 4)).toEqual([
			"Name",
			"⠿Folder",
			"⠿Modified",
			"⠿Created",
		]);
	});

	it("drops a built-in among the property columns at the exact slot", () => {
		layOutHeader(container);
		const cells = headerCells(container);
		const dataTransfer = dragData();
		fireDrag(cells[1], "dragstart", dataTransfer);
		const over = fireDrag(cells[5], "dragover", dataTransfer, 520);
		expect(over.defaultPrevented).toBe(true);
		fireDrag(cells[5], "drop", dataTransfer, 520);
		expect(getCurrentColumnOrder()).toEqual([
			"modified",
			"created",
			"prop:status",
			"folder",
			"prop:due",
		]);
		expect(headerLabels(container)[4]).toBe("⠿Folder");
	});

	it("drops a property right after Name, before every built-in", () => {
		layOutHeader(container);
		const cells = headerCells(container);
		const dataTransfer = dragData();
		fireDrag(cells[5], "dragstart", dataTransfer);
		fireDrag(cells[1], "dragover", dataTransfer, 110);
		fireDrag(cells[1], "drop", dataTransfer, 110);
		expect(getCurrentColumnOrder()).toEqual([
			"prop:due",
			"folder",
			"modified",
			"created",
			"prop:status",
		]);
		expect(getCurrentPropertyColumns()).toEqual(["prop:due", "prop:status"]);
		expect(headerLabels(container).slice(0, 2)[0]).toBe("Name");
	});

	it("moves across groups with Alt+Arrow on both kinds of column", () => {
		const press = (cell: Element | undefined, key: string) =>
			act(() => {
				cell?.querySelector("button")?.dispatchEvent(
					new KeyboardEvent("keydown", {
						key,
						altKey: true,
						bubbles: true,
						cancelable: true,
					}),
				);
			});
		// Status (cell 4) left past Created.
		press(headerCells(container)[4], "ArrowLeft");
		expect(getCurrentColumnOrder()).toEqual([
			"folder",
			"modified",
			"prop:status",
			"created",
			"prop:due",
		]);
		// Created (now cell 4) right past Due.
		press(headerCells(container)[4], "ArrowRight");
		expect(getCurrentColumnOrder()).toEqual([
			"folder",
			"modified",
			"prop:status",
			"prop:due",
			"created",
		]);
		// Name stays pinned: Folder can't go left of it.
		press(headerCells(container)[1], "ArrowLeft");
		expect(getCurrentColumnOrder()[0]).toBe("folder");
	});
});
