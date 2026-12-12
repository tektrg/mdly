import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTabHost, type TabsPayload } from "../../electron/tabHost";
import type { TabAction } from "./tabModel";

/**
 * Renderer mirror vs main owner, wired through a fake IPC that delivers
 * messages only when the test says so — proves they converge whatever the
 * interleaving of renderer actions and main (agent/AppleScript) actions.
 */
async function setup() {
	vi.resetModules();
	const toMain: Array<{ action: TabAction; seq: number }> = [];
	const toRenderer: TabsPayload[] = [];
	const host = createTabHost({
		file: null,
		send: (_id, p) => toRenderer.push(p),
	});
	vi.stubGlobal("window", {
		desktopApi: {
			tabsAttach: async (ws: string | null) => host.attach(1, ws),
			tabsDispatch: (action: TabAction, seq: number) =>
				toMain.push({ action, seq }),
		},
	});
	const tabStore = await import("./tabStore");
	await tabStore.attachTabs("/w");
	const deliverToMain = () => {
		for (const m of toMain.splice(0)) host.dispatch(1, m.action, m.seq);
	};
	const deliverToRenderer = () => {
		for (const p of toRenderer.splice(0)) tabStore.receiveTabs(p);
	};
	return { host, tabStore, deliverToMain, deliverToRenderer };
}

describe("tab mirror", () => {
	beforeEach(() => vi.unstubAllGlobals());

	it("applies locally at once, before main answers", async () => {
		const { tabStore } = await setup();
		tabStore.dispatchTab({ type: "navigate", path: "/w/a.md", id: "a" });
		expect(tabStore.tabsStore.get().tabs).toHaveLength(1);
	});

	it("converges when main acts while renderer actions are in flight", async () => {
		const { host, tabStore, deliverToMain, deliverToRenderer } = await setup();
		tabStore.dispatchTab({ type: "navigate", path: "/w/a.md", id: "a" });
		deliverToMain();
		// renderer: two more local actions not yet seen by main
		tabStore.dispatchTab({
			type: "open",
			path: "/w/b.md",
			id: "b",
			focus: false,
		});
		tabStore.dispatchTab({ type: "cycle", delta: 1 });
		// main: an agent opens c (echo carries ack of seq 1 only)
		host.dispatch(1, { type: "open", path: "/w/c.md", id: "c", focus: false });
		deliverToRenderer();
		// mirror = main's state + the two pending actions, nothing doubled
		expect(
			tabStore.tabsStore
				.get()
				.tabs.map((t) => t.id)
				.sort(),
		).toEqual(["a", "b", "c"]);
		deliverToMain();
		deliverToRenderer();
		expect(tabStore.tabsStore.get()).toEqual(host.get(1));
	});

	it("single-file windows have tabs off", async () => {
		const { tabStore } = await setup();
		await tabStore.attachTabs(null);
		tabStore.dispatchTab({ type: "navigate", path: "/x.md", id: "x" });
		expect(tabStore.tabsStore.get().tabs).toHaveLength(0);
	});
});
