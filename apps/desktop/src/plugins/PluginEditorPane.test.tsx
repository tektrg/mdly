// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const actions = vi.hoisted(() => ({
	loadPath: vi.fn(),
	flushOutgoingEdits: vi.fn(async () => {}),
}));
vi.mock("../store/actions", () => actions);
const grant = vi.hoisted(() => vi.fn(async () => ({ granted: true })));
vi.mock("../desktopApi", () => ({ desktopApi: { grantPluginPreview: grant } }));
vi.mock("../components/MainPanel", () => ({
	DocumentPaneBody: (p: {
		status: string;
		error: string | null;
		currentPath: string | null;
	}) => <div data-body={p.status}>{p.error ?? p.currentPath}</div>,
}));

import { viewerStore } from "../store/state";
import { EDITOR_SELECT_DELAY_MS, PluginEditorPane } from "./PluginEditorPane";
import { reduceScreenLoad, type ScreenLoad } from "./usePluginScreenData";

describe("PluginEditorPane", () => {
	let container: HTMLDivElement;
	let root: Root;
	const pane = {} as never;
	beforeEach(() => {
		vi.useFakeTimers();
		actions.loadPath.mockReset();
		actions.flushOutgoingEdits.mockClear();
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		viewerStore.set((v) => ({
			...v,
			currentPath: null,
			status: "idle",
			error: null,
		}));
	});
	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		vi.useRealTimers();
	});

	it("loads the file through the document path without leaving the screen, with no wait for the first one", async () => {
		await act(async () =>
			root.render(<PluginEditorPane path="/a.md" pane={pane} />),
		);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(grant).toHaveBeenCalledWith("/a.md");
		expect(actions.loadPath).toHaveBeenCalledWith("/a.md", {
			keepPluginScreen: true,
			historyAction: "skip",
		});
	});

	it("a held arrow key coalesces: only the last row loads", async () => {
		await act(async () =>
			root.render(<PluginEditorPane path="/a.md" pane={pane} />),
		);
		await act(async () => vi.advanceTimersByTimeAsync(0));
		actions.loadPath.mockClear();
		await act(async () =>
			root.render(<PluginEditorPane path="/b.md" pane={pane} />),
		);
		await act(async () =>
			root.render(<PluginEditorPane path="/c.md" pane={pane} />),
		);
		await act(async () =>
			vi.advanceTimersByTimeAsync(EDITOR_SELECT_DELAY_MS + 5),
		);
		expect(actions.loadPath).toHaveBeenCalledTimes(1);
		expect(actions.loadPath).toHaveBeenCalledWith("/c.md", expect.anything());
	});

	it("reuses the warm document instead of reloading it", async () => {
		viewerStore.set((v) => ({ ...v, currentPath: "/w.md", status: "ready" }));
		await act(async () =>
			root.render(<PluginEditorPane path="/w.md" pane={pane} />),
		);
		await act(async () => vi.advanceTimersByTimeAsync(100));
		expect(actions.loadPath).not.toHaveBeenCalled();
		expect(container.textContent).toContain("/w.md");
	});

	it("a deleted or moved file shows the viewer's error state; the row detail text sits above", async () => {
		viewerStore.set((v) => ({
			...v,
			currentPath: null,
			status: "error",
			error: "That file is gone",
		}));
		await act(async () =>
			root.render(
				<PluginEditorPane path="/gone.md" detail="why this row" pane={pane} />,
			),
		);
		expect(container.querySelector('[data-body="error"]')?.textContent).toBe(
			"That file is gone",
		);
		expect(
			container.querySelector("[data-plugin-detail-strip]")?.textContent,
		).toBe("why this row");
	});

	it("leaving the pane flushes unsaved edits through the document save path", async () => {
		await act(async () =>
			root.render(<PluginEditorPane path="/a.md" pane={pane} />),
		);
		await act(async () => root.unmount());
		expect(actions.flushOutgoingEdits).toHaveBeenCalledWith(null);
		root = createRoot(container);
	});
});

describe("reduceScreenLoad", () => {
	it("a reload keeps the rows (selection and editor survive); a first load or error does not", () => {
		const ready: ScreenLoad = { status: "ready", rows: [{ id: "a" }] };
		expect(reduceScreenLoad(ready, { type: "start" })).toEqual({
			...ready,
			refreshing: true,
		});
		expect(
			reduceScreenLoad({ status: "error", error: "x" }, { type: "start" }),
		).toEqual({ status: "loading" });
		expect(reduceScreenLoad({ status: "loading" }, { type: "start" })).toEqual({
			status: "loading",
		});
		expect(reduceScreenLoad(ready, { type: "done", rows: [] })).toEqual({
			status: "ready",
			rows: [],
			title: undefined,
		});
		// A failed refresh keeps the last good rows and says so.
		expect(reduceScreenLoad(ready, { type: "fail", error: "boom" })).toEqual({
			...ready,
			refreshing: false,
			refreshError: "boom",
		});
		expect(
			reduceScreenLoad({ status: "loading" }, { type: "fail", error: "boom" }),
		).toEqual({ status: "error", error: "boom" });
	});

	it("cached rows fill only an empty screen, as ready + refreshing", () => {
		const cached = { type: "cached" as const, rows: [{ id: "c" }] };
		expect(reduceScreenLoad({ status: "loading" }, cached)).toEqual({
			status: "ready",
			rows: [{ id: "c" }],
			title: undefined,
			refreshing: true,
		});
		const fresh: ScreenLoad = { status: "ready", rows: [{ id: "f" }] };
		expect(reduceScreenLoad(fresh, cached)).toBe(fresh);
		const error: ScreenLoad = { status: "error", error: "x" };
		expect(reduceScreenLoad(error, cached)).toBe(error);
	});
});
