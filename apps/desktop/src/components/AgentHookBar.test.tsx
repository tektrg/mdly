// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ agentHookSendEdits: vi.fn() }));
vi.mock("../desktopApi", () => ({ desktopApi: api }));
vi.mock("sonner", () => ({
	toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

import { AgentHookBar, agentBarLabel, sendToastMessage } from "./AgentHookBar";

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
		expect(bar?.textContent).toContain("Claude (oracle) · last seen 2h ago");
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
		expect(container.textContent).toContain("Claude (oracle) is watching");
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
