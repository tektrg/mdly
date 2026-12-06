// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("ListShapeMenu", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("names the current shape and locks the view from the menu", async () => {
		vi.resetModules();
		vi.stubGlobal("localStorage", {
			getItem: vi.fn(() => null),
			setItem: vi.fn(),
		});
		const { ListShapeMenu } = await import("./ListShapeMenu");
		const store = await import("./documentTableStore");
		const { workspacePathStore } = await import("../store/state");
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));

		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		act(() => root.render(<ListShapeMenu />));
		const trigger = () => container.querySelector("button");
		expect(trigger()?.getAttribute("aria-label")).toBe("Shape: Auto");

		act(() => trigger()?.click());
		const table = Array.from(
			document.querySelectorAll('[role="menuitem"]'),
		).find((item) => item.textContent === "Table") as HTMLElement | undefined;
		expect(table).toBeDefined();
		await act(async () => table?.click());
		expect(store.getCurrentListDensity()).toBe("table");
		expect(trigger()?.getAttribute("aria-label")).toBe("Shape: Table");

		act(() => root.unmount());
		container.remove();
	});
});
