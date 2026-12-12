import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTabHost, type TabsPayload } from "./tabHost";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0))
		fs.rmSync(dir, { recursive: true, force: true });
});
const tempFile = () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mdly-tabs-"));
	dirs.push(dir);
	return path.join(dir, "tabs.json");
};

describe("tab host", () => {
	it("echoes renderer actions with ack and main actions with reveal", () => {
		const sent: Array<[number, TabsPayload]> = [];
		const host = createTabHost({
			file: null,
			send: (id, p) => sent.push([id, p]),
		});
		host.attach(1, "/w");
		host.dispatch(1, { type: "navigate", path: "/w/a.md", id: "a" }, 7);
		expect(sent[sent.length - 1]?.[1]).toMatchObject({ ack: 7, reveal: false });
		host.dispatch(1, { type: "open", path: "/w/b.md", id: "b", focus: true });
		// main-originated: still carries the renderer's last folded seq
		expect(sent[sent.length - 1]?.[1]).toMatchObject({ ack: 7, reveal: true });
		host.dispatch(1, { type: "open", path: "/w/c.md", id: "c", focus: false });
		expect(sent[sent.length - 1]?.[1].reveal).toBe(false);
		expect(host.dispatch(99, { type: "restoreClosed" })).toBeNull();
	});

	it("persists per workspace + window slot across a relaunch", async () => {
		const file = tempFile();
		const host = createTabHost({ file, send: () => {}, persistDelayMs: 1 });
		host.attach(1, "/w");
		host.attach(2, "/w");
		host.dispatch(1, { type: "navigate", path: "/w/a.md", id: "a" }, 1);
		host.dispatch(2, { type: "navigate", path: "/w/b.md", id: "b" }, 1);
		host.dispatch(1, { type: "close", id: "missing" }, 2);
		await host.flush();
		await new Promise((r) => setTimeout(r, 20));
		await host.flush();

		const relaunched = createTabHost({ file, send: () => {} });
		expect(relaunched.attach(10, "/w").tabs.map((t) => t.path)).toEqual([
			"/w/a.md",
		]);
		expect(relaunched.attach(11, "/w").tabs.map((t) => t.path)).toEqual([
			"/w/b.md",
		]);
		expect(relaunched.attach(12, "/other").tabs).toEqual([]);
	});

	it("single-file windows keep tabs in memory only; corrupt file is ignored", () => {
		const file = tempFile();
		fs.writeFileSync(file, "{not json");
		const host = createTabHost({ file, send: () => {} });
		host.attach(1, null);
		host.dispatch(1, { type: "navigate", path: "/x.md", id: "x" }, 1);
		expect(host.get(1)?.tabs).toHaveLength(1);
		host.detach(1);
		expect(host.get(1)).toBeNull();
	});

	it("re-attaching the same workspace keeps live state; switching loads the other", () => {
		const host = createTabHost({ file: null, send: () => {} });
		host.attach(1, "/w");
		host.dispatch(1, { type: "navigate", path: "/w/a.md", id: "a" }, 1);
		expect(host.attach(1, "/w").tabs).toHaveLength(1);
		expect(host.attach(1, "/v").tabs).toHaveLength(0);
		expect(host.workspaceOf(1)).toBe("/v");
	});
});
