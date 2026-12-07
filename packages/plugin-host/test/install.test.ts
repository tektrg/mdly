import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { installFirstPartyPlugins } from "../src";
import { sandbox, sh, tempDir, toolManifest } from "./helpers";

function bundle(version: string) {
	const dir = tempDir("bundle-");
	const p = path.join(dir, "fp");
	fs.mkdirSync(p, { recursive: true });
	const m = toolManifest("fp", [
		{ name: "t", run: "./t.sh", description: version },
	]);
	fs.writeFileSync(path.join(p, "plugin.json"), JSON.stringify(m));
	fs.writeFileSync(path.join(p, "t.sh"), sh("echo {}"), { mode: 0o755 });
	return dir;
}

describe("first-party install", () => {
	it("installs and enables on first launch, runnable (exec bit kept)", async () => {
		const s = sandbox();
		const report = await installFirstPartyPlugins(s.host, bundle("v1"));
		expect(report.changed).toEqual(["fp"]);
		expect((await s.host.list())[0]).toMatchObject({ id: "fp", enabled: true });
		expect((await s.host.callTool("fp", "t", {})).ok).toBe(true);
	});

	it("is a no-op when nothing changed", async () => {
		const s = sandbox();
		const b = bundle("v1");
		await installFirstPartyPlugins(s.host, b);
		expect((await installFirstPartyPlugins(s.host, b)).changed).toEqual([]);
	});

	it("re-approves an update to a plugin that was on", async () => {
		const s = sandbox();
		await installFirstPartyPlugins(s.host, bundle("v1"));
		const report = await installFirstPartyPlugins(s.host, bundle("v2"));
		expect(report.changed).toEqual(["fp"]);
		expect((await s.host.list())[0]).toMatchObject({
			enabled: true,
			manifestChanged: false,
		});
	});

	it("never re-enables after the person turned it off, even on update", async () => {
		const s = sandbox();
		await installFirstPartyPlugins(s.host, bundle("v1"));
		await s.host.setEnabled("fp", false);
		const report = await installFirstPartyPlugins(s.host, bundle("v2"));
		expect(report.leftOff).toEqual(["fp"]);
		expect((await s.host.list())[0]).toMatchObject({ enabled: false });
	});

	it("enables a plugin whose folder another app installed earlier, once", async () => {
		const s = sandbox();
		const b = bundle("v1");
		// Another app (File Views) left the folder, switched off, with no consent entry.
		fs.cpSync(path.join(b, "fp"), path.join(s.pluginsDir, "fp"), {
			recursive: true,
		});
		expect((await s.host.list())[0]).toMatchObject({ enabled: false });
		await installFirstPartyPlugins(s.host, b);
		expect((await s.host.list())[0]).toMatchObject({ enabled: true });
		// The person turns it off: a later launch must leave it off.
		await s.host.setEnabled("fp", false);
		const again = await installFirstPartyPlugins(s.host, b);
		expect(again.leftOff).toEqual(["fp"]);
		expect((await s.host.list())[0]).toMatchObject({ enabled: false });
	});

	it("keeps the person's settings.json and state.json when updating", async () => {
		const s = sandbox();
		await installFirstPartyPlugins(s.host, bundle("v1"));
		const dir = path.join(s.pluginsDir, "fp");
		fs.writeFileSync(path.join(dir, "settings.json"), '{"mine":1}');
		fs.writeFileSync(path.join(dir, "state.json"), '{"s":1}');
		await installFirstPartyPlugins(s.host, bundle("v2"));
		expect(fs.readFileSync(path.join(dir, "settings.json"), "utf8")).toBe(
			'{"mine":1}',
		);
		expect(fs.readFileSync(path.join(dir, "state.json"), "utf8")).toBe(
			'{"s":1}',
		);
	});

	it("leaves another app's consent entries alone", async () => {
		const s = sandbox();
		fs.mkdirSync(path.dirname(s.enabledFile), { recursive: true });
		fs.writeFileSync(
			s.enabledFile,
			JSON.stringify({
				version: 1,
				enabled: { "auto-tidy": { sha256: "zz" } },
			}),
		);
		await installFirstPartyPlugins(s.host, bundle("v1"));
		const doc = JSON.parse(fs.readFileSync(s.enabledFile, "utf8"));
		expect(doc.enabled["auto-tidy"]).toEqual({ sha256: "zz" });
	});

	it("removes a first install it cannot enable, so the next launch retries", async () => {
		const s = sandbox();
		const b = tempDir("bundle-");
		fs.mkdirSync(path.join(b, "bad"));
		fs.writeFileSync(
			path.join(b, "bad", "plugin.json"),
			JSON.stringify({ id: "wrong", version: 1, contributes: {} }),
		);
		const report = await installFirstPartyPlugins(s.host, b);
		expect(report.failed.map((f) => f.id)).toEqual(["bad"]);
		expect(fs.existsSync(path.join(s.pluginsDir, "bad"))).toBe(false);
	});
});
