import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { newTabId, tabUrl } from "../src/tabs/tabModel";
import {
	type AgentTabsBridge,
	LIST_TABS_TOOL,
	OPEN_IN_TAB_TOOL,
} from "./agentTabTools";
import type { AgentToolContext } from "./agentToolContract";
import { AGENT_TOOLS } from "./agentTools";
import { createTabHost } from "./tabHost";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0))
		fs.rmSync(dir, { recursive: true, force: true });
});

function setup() {
	const root = fs.realpathSync(
		fs.mkdtempSync(path.join(os.tmpdir(), "mdly-tabtools-")),
	);
	dirs.push(root);
	fs.writeFileSync(path.join(root, "a.md"), "# A");
	fs.writeFileSync(path.join(root, "b.md"), "# B");
	const host = createTabHost({ file: null, send: () => {} });
	host.attach(1, root);
	host.dispatch(1, {
		type: "navigate",
		path: path.join(root, "a.md"),
		id: "a",
	});
	const tabs: AgentTabsBridge = {
		list: () => {
			const s = host.get(1);
			if (!s) return [];
			return [
				{
					index: 1,
					workspace: root,
					activeTabIndex: s.tabs.findIndex((t) => t.id === s.activeId) + 1,
					tabs: s.tabs.map((t, i) => ({
						index: i + 1,
						id: t.id,
						title: t.title,
						path: t.path,
						url: tabUrl(root, t.path),
						active: t.id === s.activeId,
						deleted: Boolean(t.deleted),
					})),
				},
			];
		},
		open: (p, ws, focus) => {
			if (ws !== root) return null;
			const s = host.dispatch(1, {
				type: "open",
				path: p,
				id: newTabId(),
				focus,
			});
			return s
				? {
						windowIndex: 1,
						tabIndex: s.tabs.findIndex((t) => t.path === p) + 1,
					}
				: null;
		},
	};
	const ctx: AgentToolContext = {
		grantedRoots: [root],
		actorId: "test",
		openDocumentPath: null,
		notifyCommentsChanged: () => {},
		tabs,
	};
	return { root, host, ctx };
}

describe("agent tab tools", () => {
	it("are published in the one tool table", () => {
		const names = AGENT_TOOLS.map((t) => t.name);
		expect(names).toContain("list_tabs");
		expect(names).toContain("open_in_tab");
	});

	it("list_tabs reports windows, tabs and the current one", async () => {
		const { ctx } = setup();
		const result = await LIST_TABS_TOOL.execute({}, ctx);
		const windows = result.structuredContent?.windows as Array<{
			tabs: Array<{ title: string; active: boolean }>;
		}>;
		expect(windows[0].tabs).toEqual([
			expect.objectContaining({ title: "a", active: true }),
		]);
		expect(result.content[0].text).toContain("untrusted-content");
	});

	it("open_in_tab opens in the background by default, relative paths ok", async () => {
		const { ctx, host, root } = setup();
		const result = await OPEN_IN_TAB_TOOL.execute({ path: "b.md" }, ctx);
		expect(result.isError).toBeUndefined();
		const state = host.get(1);
		expect(state?.tabs.map((t) => t.path)).toEqual([
			path.join(root, "a.md"),
			path.join(root, "b.md"),
		]);
		expect(state?.activeId).toBe("a");
		await OPEN_IN_TAB_TOOL.execute({ path: "b.md", focus: true }, ctx);
		expect(host.get(1)?.tabs).toHaveLength(2);
		expect(host.get(1)?.activeId).not.toBe("a");
	});

	it("refuses paths outside grants, missing notes and non-Markdown", async () => {
		const { ctx } = setup();
		const outside = await OPEN_IN_TAB_TOOL.execute(
			{ path: "/etc/$(echo INJECTED).md" },
			ctx,
		);
		expect(outside.isError).toBe(true);
		const missing = await OPEN_IN_TAB_TOOL.execute({ path: "nope.md" }, ctx);
		expect(missing.isError).toBe(true);
		const txt = await OPEN_IN_TAB_TOOL.execute({ path: "a.txt" }, ctx);
		expect(txt.isError).toBe(true);
		const none = await LIST_TABS_TOOL.execute({}, { ...ctx, tabs: undefined });
		expect(none.isError).toBe(true);
	});
});
