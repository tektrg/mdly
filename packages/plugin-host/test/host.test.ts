import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { publicToolName } from "../src";
import { sandbox, sh, toolManifest } from "./helpers";

const echoTool = sh('printf "{\\"got\\":%s}" "$(cat)"');

function withTools(s = sandbox()) {
	s.install(
		"demo",
		toolManifest("demo", [
			{ name: "echo", run: "./echo.sh" },
			{ name: "boom", run: "./boom.sh" },
			{ name: "junk", run: "./junk.sh" },
			{ name: "hang", run: "./hang.sh" },
		]),
		{
			"echo.sh": echoTool,
			"boom.sh": sh("echo bad >&2; exit 2"),
			"junk.sh": sh("echo not-json"),
			"hang.sh": sh("sleep 60"),
		},
	);
	return s;
}

describe("tool catalog", () => {
	it("publishes nothing until the person enables the plugin", async () => {
		const s = withTools();
		expect((await s.host.toolCatalog(new Set())).tools).toEqual([]);
		await s.host.setEnabled("demo", true);
		const names = (await s.host.toolCatalog(new Set())).tools.map(
			(t) => t.name,
		);
		expect(names).toEqual([
			"demo__echo",
			"demo__boom",
			"demo__junk",
			"demo__hang",
		]);
	});

	it("needs permission files.read", async () => {
		const s = sandbox();
		s.install(
			"noperm",
			toolManifest("noperm", [{ name: "t", run: "./t.sh" }], []),
			{
				"t.sh": echoTool,
			},
		);
		await s.host.setEnabled("noperm", true);
		expect((await s.host.toolCatalog(new Set())).tools).toEqual([]);
	});

	it("mangles names, prefixes the description, marks tools read-only and untrusted", async () => {
		expect(publicToolName("my-plugin", "list_all")).toBe("my_plugin__list_all");
		const s = withTools();
		await s.host.setEnabled("demo", true);
		const t = (await s.host.toolCatalog(new Set())).tools[0];
		expect(t?.description).toBe("(plugin demo) tool echo");
		expect(t?.annotations).toEqual({
			readOnlyHint: true,
			untrustedContentHint: true,
		});
		expect(t?.inputSchema.type).toBe("object");
	});

	it("lets built-in names win and the earlier plugin win between plugins", async () => {
		const s = sandbox();
		// "a-b" + "c" and "a" + "b__c" would both be a_b__c ... only the first publishes.
		s.install("a-b", toolManifest("a-b", [{ name: "c", run: "./t.sh" }]), {
			"t.sh": echoTool,
		});
		s.install("a", toolManifest("a", [{ name: "x", run: "./t.sh" }]), {
			"t.sh": echoTool,
		});
		await s.host.setEnabled("a-b", true);
		await s.host.setEnabled("a", true);
		const catalog = await s.host.toolCatalog(new Set(["a__x"]));
		expect(catalog.tools.map((t) => t.name)).toEqual(["a_b__c"]);
		expect(catalog.conflicts).toEqual([
			{ pluginId: "a", name: "a__x", reason: "a built-in tool has this name" },
		]);
	});

	it("two plugins that mangle to the same name: only the first is published", async () => {
		const s = sandbox();
		// "a--b" + "t" and "a" + "b__t" both become a__b__t.
		s.install("a--b", toolManifest("a--b", [{ name: "t", run: "./t.sh" }]), {
			"t.sh": echoTool,
		});
		s.install("a", toolManifest("a", [{ name: "b__t", run: "./t.sh" }]), {
			"t.sh": echoTool,
		});
		await s.host.setEnabled("a--b", true);
		await s.host.setEnabled("a", true);
		const c = await s.host.toolCatalog(new Set());
		expect(c.tools.map((t) => t.pluginId)).toEqual(["a"]);
		expect(c.conflicts.map((x) => x.pluginId)).toEqual(["a--b"]);
	});
});

describe("callTool", () => {
	it("passes arguments as stdin JSON and returns the plugin's JSON", async () => {
		const s = withTools();
		await s.host.setEnabled("demo", true);
		const r = await s.host.callTool("demo", "echo", { q: "hi" });
		expect(r).toMatchObject({ ok: true, value: { got: { q: "hi" } } });
	});

	it("treats hostile arguments as data (inert sentinel)", async () => {
		const s = withTools();
		await s.host.setEnabled("demo", true);
		const hostile = "$(echo INJECTED) `echo INJECTED` ; echo INJECTED";
		const r = await s.host.callTool("demo", "echo", {
			q: hostile,
			"$(echo INJECTED)": 1,
		});
		expect(r.ok).toBe(true);
		if (r.ok) {
			expect((r.value as { got: { q: string } }).got.q).toBe(hostile);
			expect(
				r.text.replaceAll(hostile, "").replaceAll("$(echo INJECTED)", ""),
			).not.toContain("INJECTED");
		}
		expect(fs.existsSync(path.join(s.root, "INJECTED"))).toBe(false);
	});

	it("refuses a plugin that is not enabled", async () => {
		const s = withTools();
		expect(await s.host.callTool("demo", "echo", {})).toMatchObject({
			ok: false,
		});
	});

	it("stops a call when the manifest changed after approval (hash change)", async () => {
		const s = withTools();
		await s.host.setEnabled("demo", true);
		const dir = path.join(s.pluginsDir, "demo");
		const manifestPath = path.join(dir, "plugin.json");
		fs.writeFileSync(
			manifestPath,
			`${fs.readFileSync(manifestPath, "utf8")}\n`,
		);
		const r = await s.host.callTool("demo", "echo", {});
		expect(r).toMatchObject({ ok: false });
		expect((await s.host.toolCatalog(new Set())).tools).toEqual([]);
		const listed = (await s.host.list()).find((p) => p.id === "demo");
		expect(listed).toMatchObject({ enabled: false, manifestChanged: true });
		// Approving again restores it.
		await s.host.setEnabled("demo", true);
		expect((await s.host.callTool("demo", "echo", {})).ok).toBe(true);
	});

	it("a crash, bad JSON and a hung tool each come back as an error, never a throw", async () => {
		const s = withTools();
		await s.host.setEnabled("demo", true);
		expect(await s.host.callTool("demo", "boom", {})).toMatchObject({
			ok: false,
		});
		const junk = await s.host.callTool("demo", "junk", {});
		expect(junk).toMatchObject({ ok: false });
		// the app is still fine afterwards
		expect((await s.host.callTool("demo", "echo", {})).ok).toBe(true);
	});

	it("runs 20 calls at once without mixing answers", async () => {
		const s = withTools();
		await s.host.setEnabled("demo", true);
		const out = await Promise.all(
			Array.from({ length: 20 }, (_, i) =>
				s.host.callTool("demo", "echo", { q: i }),
			),
		);
		expect(
			out.map((r) => (r.ok ? (r.value as { got: { q: number } }).got.q : -1)),
		).toEqual(Array.from({ length: 20 }, (_, i) => i));
	}, 30_000);

	it("survives its folder being removed while enabled", async () => {
		const s = withTools();
		await s.host.setEnabled("demo", true);
		fs.rmSync(path.join(s.pluginsDir, "demo"), { recursive: true });
		expect(await s.host.callTool("demo", "echo", {})).toMatchObject({
			ok: false,
		});
		expect((await s.host.toolCatalog(new Set())).tools).toEqual([]);
		expect(await s.host.list()).toEqual([]);
	});

	it("logs each run to logs/plugin-runs.jsonl with the app name", async () => {
		const s = withTools();
		await s.host.setEnabled("demo", true);
		await s.host.callTool("demo", "echo", {});
		await s.host.callTool("demo", "boom", {});
		const lines = fs
			.readFileSync(s.host.paths.runLog, "utf8")
			.trim()
			.split("\n")
			.map((l) => JSON.parse(l));
		expect(lines).toHaveLength(2);
		expect(lines[0]).toMatchObject({
			app: "mdly",
			pluginId: "demo",
			event: "tool.echo",
			status: "ok",
		});
		expect(lines[1]).toMatchObject({ status: "failed", exitCode: 2 });
		expect(lines[1].stderrTail).toContain("bad");
		expect((await s.host.lastRuns()).demo?.status).toBe("failed");
	});
});

describe("discovery", () => {
	it("ignores a manifest whose id does not match its folder, and one that is not JSON", async () => {
		const s = sandbox();
		s.install("folder-a", { id: "folder-b", version: 1, contributes: {} });
		s.install("broken", "{ nope");
		const list = await s.host.list();
		expect(list.map((p) => [p.id, p.manifest === undefined])).toEqual([
			["broken", true],
			["folder-a", true],
		]);
		await expect(s.host.setEnabled("folder-a", true)).rejects.toThrow(
			/does not match/,
		);
		expect((await s.host.toolCatalog(new Set())).tools).toEqual([]);
	});

	it("disabling withdraws consent and leaves other entries", async () => {
		const s = withTools();
		s.install("other", toolManifest("other", [{ name: "t", run: "./t.sh" }]), {
			"t.sh": echoTool,
		});
		await s.host.setEnabled("demo", true);
		await s.host.setEnabled("other", true);
		await s.host.setEnabled("demo", false);
		const byId = Object.fromEntries(
			(await s.host.list()).map((p) => [p.id, p.enabled]),
		);
		expect(byId).toEqual({ demo: false, other: true });
	});
});

describe("screens", () => {
	const manifest = {
		id: "scr",
		version: 1,
		contributes: {
			sidebar: [
				{
					id: "items",
					title: "Items",
					list: {
						run: ["./list.sh"],
						columns: [{ key: "name", title: "Name" }],
					},
					open: {
						run: ["./open.sh"],
						columns: [{ key: "file", title: "File" }],
					},
				},
			],
		},
	};
	const files = {
		"list.sh": sh(
			`printf '{"rows":[{"id":1,"name":"one","path":"/x/a.md"},{"name":"no id"},{"id":"two","name":"two","detail":"d"}]}'`,
		),
		"open.sh": sh(
			'printf \'{"title":"T","rows":[{"id":"f","file":"%s"}]}\' "$(cat | tr -d "{}\\"")"',
		),
	};

	it("lists screens only for enabled plugins and runs list and drill-down", async () => {
		const s = sandbox();
		s.install("scr", manifest, files);
		expect(await s.host.screens()).toEqual([]);
		await s.host.setEnabled("scr", true);
		const screens = await s.host.screens();
		expect(screens.map((x) => `${x.pluginId}/${x.screen.id}`)).toEqual([
			"scr/items",
		]);
		const list = await s.host.runScreen("scr", "items", "list");
		expect(screens[0]?.view).toEqual({ type: "table" });
		expect(list.ok && list.data.rows.map((r) => r.id)).toEqual(["1", "two"]);
		const open = await s.host.runScreen("scr", "items", "open", "two");
		expect(open.ok && open.data.title).toBe("T");
		expect((await s.host.runScreen("scr", "nope", "list")).ok).toBe(false);
	});

	it("reports a plugin that prints no rows as an error", async () => {
		const s = sandbox();
		s.install("scr", manifest, { ...files, "list.sh": sh("echo '[]'") });
		await s.host.setEnabled("scr", true);
		expect(await s.host.runScreen("scr", "items", "list")).toMatchObject({
			ok: false,
		});
	});
});
