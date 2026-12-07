// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({
	listPluginScreens: vi.fn(),
	onPluginsChanged: vi.fn(() => () => {}),
	runPluginScreen: vi.fn(),
	runPluginAction: vi.fn(),
	openPluginPath: vi.fn(),
}));
vi.mock("../desktopApi", () => ({ desktopApi: api }));
vi.mock("../store/actions", () => ({
	loadPath: vi.fn(),
	flushOutgoingEdits: vi.fn(async () => {}),
}));
vi.mock("./PluginEditorPane", () => ({
	PluginEditorPane: ({ path, detail }: { path: string; detail?: string }) => (
		<div data-plugin-editor-pane={path}>{detail}</div>
	),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { PluginScreen } from "./PluginScreen";
import { activePluginScreenStore, openPluginScreen } from "./pluginScreenStore";

const columns = [
	{ key: "title", title: "Title" },
	{ key: "status", title: "Status", type: "badge" },
	{ key: "ref", title: "Ref", type: "link" },
];
const baseRows = [
	{
		id: "a",
		title: "Alpha post",
		status: "Draft",
		path: "/x/alpha.md",
		detail: "why alpha",
		ref: { label: "Sibling", id: "b" },
	},
	{ id: "b", title: "Beta post", status: "Ready", path: "/x/beta.pdf" },
	{ id: "c", title: "Gamma post", status: "", locked: "published" },
];

function entry(view: Record<string, unknown>, open = false) {
	return {
		pluginId: "p",
		pluginName: "P",
		icon: null,
		view,
		screen: {
			id: "s",
			title: "Screen",
			list: {
				columns,
				run: "x",
				actions: [
					{
						id: "del",
						title: "Delete",
						run: "x",
						confirm: "Sure?",
						destructive: true,
					},
				],
			},
			...(open ? { open: { columns, run: "x" } } : {}),
		},
	};
}

describe("PluginScreen", () => {
	let container: HTMLDivElement;
	let root: Root;
	const pane = {} as never;

	async function mount(
		view: Record<string, unknown> = { type: "table" },
		rows = baseRows,
		open = false,
	) {
		api.listPluginScreens.mockResolvedValue([entry(view, open)]);
		api.runPluginScreen.mockResolvedValue({ ok: true, data: { rows } });
		openPluginScreen({ pluginId: "p", screenId: "s" });
		await act(async () => {
			root.render(<PluginScreen documentPane={pane} />);
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 30));
		});
	}
	const rowEl = (id: string) =>
		container.querySelector<HTMLElement>(`[data-row-id="${id}"]`);
	const click = (el: Element | null) =>
		act(() => {
			(el as HTMLElement).click();
		});

	beforeEach(() => {
		for (const f of Object.values(api)) f.mockReset();
		api.onPluginsChanged.mockReturnValue(() => {});
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});
	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		activePluginScreenStore.set(null);
	});

	it("renders the table; a link cell drills to its row; a locked row shows its reason", async () => {
		await mount({ type: "table" }, baseRows, true);
		expect(container.textContent).toContain("Alpha post");
		expect(container.textContent).toContain("Locked: published");
		const link = [...container.querySelectorAll("button")].find(
			(b) => b.textContent === "Sibling",
		);
		click(link ?? null);
		expect(activePluginScreenStore.get()).toMatchObject({ drillRowId: "b" });
	});

	it("selecting a .md row shows the editor beside the list and the screen stays open", async () => {
		await mount();
		click(rowEl("a"));
		const pane = container.querySelector("[data-plugin-editor-pane]");
		expect(pane?.getAttribute("data-plugin-editor-pane")).toBe("/x/alpha.md");
		expect(pane?.textContent).toBe("why alpha");
		expect(rowEl("b")).not.toBeNull();
		expect(activePluginScreenStore.get()).not.toBeNull();
	});

	it("a non-markdown file and a row without path keep the details card", async () => {
		await mount();
		click(rowEl("b"));
		expect(container.querySelector("[data-plugin-editor-pane]")).toBeNull();
		expect(container.textContent).toContain("Open file");
		click(rowEl("c"));
		expect(container.querySelector("aside[aria-label=Details]")).not.toBeNull();
		expect(container.textContent).not.toContain("Open file");
	});

	it("Return on a .md row is the explicit full open (via the host), not a silent screen switch", async () => {
		api.openPluginPath.mockResolvedValue({ opened: "none" });
		await mount();
		click(rowEl("a"));
		const screenEl = container.querySelector<HTMLElement>(
			"[data-plugin-screen]",
		);
		await act(async () => {
			screenEl?.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
			);
		});
		expect(api.openPluginPath).toHaveBeenCalledWith("/x/alpha.md");
	});

	it("keys typed inside the editor never move the list selection", async () => {
		await mount();
		click(rowEl("a"));
		const editor = container.querySelector<HTMLElement>(
			"[data-plugin-editor-pane]",
		);
		await act(async () => {
			editor?.dispatchEvent(
				new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
			);
			editor?.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
			);
		});
		expect(rowEl("a")?.getAttribute("aria-selected")).toBe("true");
		expect(activePluginScreenStore.get()).not.toBeNull();
	});

	it("actions: off for a locked row, confirm then run for an open one", async () => {
		await mount();
		const button = () =>
			[...container.querySelectorAll("button")].find(
				(b) => b.textContent === "Delete",
			) as HTMLButtonElement;
		expect(button().disabled).toBe(true);
		click(rowEl("c"));
		expect(button().disabled).toBe(true);
		click(rowEl("b"));
		expect(button().disabled).toBe(false);
		api.runPluginAction.mockResolvedValue({ ok: true, message: "done" });
		const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
		await act(async () => button().click());
		expect(api.runPluginAction).not.toHaveBeenCalled();
		confirm.mockReturnValue(true);
		await act(async () => button().click());
		expect(api.runPluginAction).toHaveBeenCalledWith(
			expect.objectContaining({ actionId: "del", ids: ["b"] }),
		);
		confirm.mockRestore();
	});

	it("a refresh that drops the selected row clears the selection and the preview; one that keeps it keeps both", async () => {
		await mount();
		click(rowEl("a"));
		api.runPluginScreen.mockResolvedValue({
			ok: true,
			data: { rows: baseRows },
		});
		await act(async () => {
			[...container.querySelectorAll("button")]
				.find((b) => b.textContent === "Refresh")
				?.click();
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 20));
		});
		expect(rowEl("a")?.getAttribute("aria-selected")).toBe("true");
		expect(container.querySelector("[data-plugin-editor-pane]")).not.toBeNull();
		api.runPluginScreen.mockResolvedValue({
			ok: true,
			data: { rows: baseRows.slice(1) },
		});
		await act(async () => {
			[...container.querySelectorAll("button")]
				.find((b) => b.textContent === "Refresh")
				?.click();
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 20));
		});
		expect(rowEl("a")).toBeNull();
		expect(container.querySelector("[data-plugin-editor-pane]")).toBeNull();
	});

	it("board view: lanes from the status values, an empty lane for rows without one, bad view key tolerated", async () => {
		await mount({
			type: "board",
			boardBy: "status",
			cardTitle: "title",
			cardFields: ["ref"],
		});
		const lanes = [...container.querySelectorAll("[data-board-lane]")].map(
			(l) => l.getAttribute("aria-label"),
		);
		expect(lanes).toEqual([
			"Draft, 1 items",
			"Ready, 1 items",
			"No value, 1 items",
		]);
		click(rowEl("a"));
		expect(container.querySelector("[data-plugin-editor-pane]")).not.toBeNull();
	});

	it("groupBy shows group headers with counts and collapses", async () => {
		await mount({ type: "table", groupBy: "status" });
		expect(container.querySelector("[data-group-id]")).not.toBeNull();
		expect(rowEl("a")).not.toBeNull();
		const header = container.querySelector<HTMLElement>(
			'[data-group-id="g:Draft"] button',
		);
		click(header);
		expect(rowEl("a")).toBeNull();
	});

	it("empty rows show the empty message; a closed then reopened screen starts with no selection", async () => {
		await mount({ type: "table" }, []);
		expect(container.textContent).toContain("Nothing here yet.");
		act(() => root.unmount());
		root = createRoot(container);
		await mount({ type: "table" });
		expect(container.querySelector('[aria-selected="true"]')).toBeNull();
	});

	it("a missing screen shows the calm notice", async () => {
		api.listPluginScreens.mockResolvedValue([]);
		openPluginScreen({ pluginId: "gone", screenId: "x" });
		await act(async () => {
			root.render(<PluginScreen documentPane={pane} />);
		});
		expect(container.textContent).toContain("not available");
	});
});
