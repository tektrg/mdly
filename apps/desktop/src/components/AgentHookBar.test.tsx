// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ agentHookSendEdits: vi.fn() }));
vi.mock("../desktopApi", () => ({ desktopApi: api }));
vi.mock("sonner", () => ({
	toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

import {
	AgentHookBar,
	agentBarLabel,
	agentBarSummary,
	SIDE_PANEL_INLINE_END,
	sendToastMessage,
} from "./AgentHookBar";

const toggle = () =>
	container.querySelector<HTMLButtonElement>("button[aria-expanded]");

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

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

const remembered = {
	id: "r1",
	name: "Claude",
	machine: "oracle",
	heartbeatAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
	live: false,
};

describe("AgentHookBar", () => {
	it("renders for a remembered-only agent with a grey dot and last seen", async () => {
		await act(async () => {
			root.render(
				<AgentHookBar
					path="/w/a.md"
					getMarkdown={() => ""}
					watchers={[]}
					agent={remembered}
				/>,
			);
		});
		const bar = container.querySelector('[data-testid="agent-hook-bar"]');
		// Collapsed: brief summary only, full label on the button's a11y name.
		expect(bar?.textContent).toContain("Claude · 2h ago");
		expect(bar?.textContent).not.toContain("Send to agent");
		expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
		expect(toggle()?.getAttribute("aria-label")).toContain(
			"Claude (oracle) · last seen 2h ago",
		);
		await act(async () => toggle()?.click());
		expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
		expect(bar?.textContent).toContain("oracle · last seen 2h ago");
		expect(bar?.textContent).toContain("Send to agent");
		expect(
			container
				.querySelector('[data-testid="agent-hook-dot"]')
				?.getAttribute("data-live"),
		).toBe("false");
	});

	it("live watcher: green dot and 'is watching'; nothing at all: hidden", async () => {
		await act(async () => {
			root.render(
				<AgentHookBar
					path="/w/a.md"
					getMarkdown={() => ""}
					watchers={[{ id: "l", name: "Claude", machine: "oracle" }]}
					agent={{ ...remembered, live: true }}
				/>,
			);
		});
		expect(container.textContent).toContain("Claude watching");
		expect(toggle()?.getAttribute("aria-label")).toContain(
			"Claude (oracle) is watching",
		);
		expect(
			container
				.querySelector('[data-testid="agent-hook-dot"]')
				?.getAttribute("data-live"),
		).toBe("true");
		await act(async () => {
			root.render(
				<AgentHookBar path="/w/a.md" getMarkdown={() => ""} watchers={[]} />,
			);
		});
		expect(
			container.querySelector('[data-testid="agent-hook-bar"]'),
		).toBeNull();
		expect(agentBarLabel([], null)).toBeNull();
	});

	it("Escape and outside click collapse; open side panel shifts it left", async () => {
		await act(async () => {
			root.render(
				<AgentHookBar
					path="/w/a.md"
					getMarkdown={() => ""}
					watchers={[{ id: "l", name: "Claude", machine: "oracle" }]}
					sidePanelOpen
				/>,
			);
		});
		const bar = container.querySelector<HTMLElement>(
			'[data-testid="agent-hook-bar"]',
		);
		expect(bar?.style.insetInlineEnd).toBe(SIDE_PANEL_INLINE_END);
		await act(async () => toggle()?.click());
		expect(
			container.querySelector('[data-testid="agent-hook-details"]'),
		).not.toBeNull();
		await act(async () => {
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		});
		expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
		expect(document.activeElement).toBe(toggle());
		await act(async () => toggle()?.click());
		await act(async () => {
			document.body.dispatchEvent(
				new PointerEvent("pointerdown", { bubbles: true }),
			);
		});
		expect(
			container.querySelector('[data-testid="agent-hook-details"]'),
		).toBeNull();
	});

	it("summary: one, many, remembered, none", () => {
		const w = (id: string) => ({ id, name: "Claude", machine: "m" });
		expect(agentBarSummary([w("a")], null)).toBe("Claude watching");
		expect(agentBarSummary([w("a"), w("b")], null)).toBe("2 agents watching");
		expect(
			agentBarSummary(
				[],
				remembered,
				new Date(Date.parse(remembered.heartbeatAt) + 120_000),
			),
		).toBe("Claude · 2m ago");
		expect(agentBarSummary([], null)).toBeNull();
	});

	it("toast text covers sent / delivered / webhook failed", () => {
		expect(
			sendToastMessage({
				status: "sent",
				changes: 2,
				comments: 0,
				webhook: { status: "none" },
			}),
		).toEqual({ kind: "success", message: "Sent 2 changes to the agent" });
		expect(
			sendToastMessage({
				status: "sent",
				changes: 1,
				comments: 0,
				webhook: { status: "delivered", httpStatus: 200 },
			}).message,
		).toBe("Sent 1 change to the agent; webhook delivered");
		expect(
			sendToastMessage({
				status: "sent",
				changes: 0,
				comments: 2,
				webhook: { status: "delivered", httpStatus: 200 },
				listener: "none",
			}),
		).toEqual({
			kind: "warning",
			message:
				"No agent listening for this file: saved 2 comments; an agent sees them the next time it checks this note",
		});
		expect(
			sendToastMessage({
				status: "sent",
				changes: 1,
				comments: 0,
				webhook: { status: "failed", error: "HTTP 500" },
			}),
		).toEqual({
			kind: "warning",
			message: "Saved 1 change for the agent; webhook failed: HTTP 500",
		});
		expect(
			sendToastMessage({
				status: "sent",
				changes: 3,
				comments: 2,
				webhook: { status: "none" },
			}).message,
		).toBe("Sent 3 changes and 2 comments to the agent");
		expect(
			sendToastMessage({
				status: "sent",
				changes: 0,
				comments: 1,
				webhook: { status: "none" },
			}).message,
		).toBe("Sent 1 comment to the agent");
	});
});
