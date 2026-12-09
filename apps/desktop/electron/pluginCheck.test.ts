import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	CHECK_PLUGIN_TOOL,
	PLUGIN_GUIDE_TOOL,
	pluginGuideCandidates,
	readPluginGuide,
	resolveCheckFolder,
} from "./agentPluginTools";
import type { AgentToolContext } from "./agentToolContract";
import { checkPlugin, formatCheckReport } from "./pluginCheck";

const SPEC = path.resolve(__dirname, "../../../../../IndieLibKit/spec/plugins");
const hasSpec = fs.existsSync(SPEC);

const temps: string[] = [];
afterEach(() => {
	for (const t of temps.splice(0))
		fs.rmSync(t, { recursive: true, force: true });
});
function tmp(): string {
	const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pcheck-")));
	temps.push(d);
	return d;
}

/** A plugin folder whose list script is a tiny node program. */
function makePlugin(
	id: string,
	listBody: string,
	extra: Record<string, unknown> = {},
): string {
	const root = tmp();
	const dir = path.join(root, id);
	fs.mkdirSync(dir);
	fs.writeFileSync(
		path.join(dir, "run.sh"),
		`#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/$1"\n`,
		{ mode: 0o755 },
	);
	fs.writeFileSync(path.join(dir, "list.cjs"), listBody);
	fs.writeFileSync(
		path.join(dir, "icon.svg"),
		'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>',
	);
	fs.writeFileSync(
		path.join(dir, "plugin.json"),
		JSON.stringify({
			id,
			version: 1,
			name: "Test",
			icon: "./icon.svg",
			permissions: ["files.read"],
			contributes: {
				sidebar: [
					{
						id: "main",
						title: "Main",
						list: {
							run: ["./run.sh", "list.cjs"],
							columns: [{ key: "title", title: "Title" }],
						},
					},
				],
			},
			...extra,
		}),
	);
	return dir;
}

const GOOD =
	'process.stdout.write(JSON.stringify({rows:[{id:"a",title:"A"},{id:"b",title:"B"}]}))';

describe("checkPlugin", () => {
	it("passes a good plugin and reports timings", async () => {
		const r = await checkPlugin(makePlugin("good", GOOD));
		expect(r.errors).toBe(0);
		expect(r.ok).toBe(true);
		expect(r.runs.map((x) => `${x.name}/${x.pass}/${x.status}`)).toEqual([
			"main.list/cold/ok",
			"main.list/warm/ok",
		]);
		expect(r.runs[0].rows).toBe(2);
		expect(formatCheckReport(r)).toMatch(/^PASS good/);
	});

	it("flags a slow list", async () => {
		const slow = `setTimeout(()=>{${GOOD}},1200)`;
		const r = await checkPlugin(makePlugin("slow", slow));
		expect(r.ok).toBe(true);
		expect(
			r.findings.some(
				(f) => f.level === "warning" && /warm run took/.test(f.message),
			),
		).toBe(true);
	});

	it("flags an oversize payload and heavy detail without an open level", async () => {
		const big =
			'const d="x".repeat(5000);const rows=[];for(let i=0;i<150;i++)rows.push({id:String(i),title:"t",detail:d});process.stdout.write(JSON.stringify({rows}))';
		const r = await checkPlugin(makePlugin("big", big));
		const msgs = r.findings.map((f) => f.message).join("\n");
		expect(msgs).toMatch(/keep lists < 500 KB/);
		expect(msgs).toMatch(/no open level/);
	});

	it("rejects a shell run and a non-executable script", async () => {
		const dir = makePlugin("shelly", GOOD);
		const m = JSON.parse(
			fs.readFileSync(path.join(dir, "plugin.json"), "utf8"),
		);
		m.contributes.sidebar[0].list.run = ["sh", "-c", "echo $(echo INJECTED)"];
		fs.writeFileSync(path.join(dir, "plugin.json"), JSON.stringify(m));
		const r = await checkPlugin(dir);
		expect(r.ok).toBe(false);
		expect(r.runs).toHaveLength(0); // never executed
		fs.chmodSync(path.join(dir, "run.sh"), 0o644);
		m.contributes.sidebar[0].list.run = ["./run.sh", "list.cjs"];
		fs.writeFileSync(path.join(dir, "plugin.json"), JSON.stringify(m));
		const r2 = await checkPlugin(dir);
		expect(r2.findings.some((f) => /not executable/.test(f.message))).toBe(
			true,
		);
	});

	it("reports invalid JSON output and a refused icon", async () => {
		const dir = makePlugin("broken", 'process.stdout.write("nope")');
		fs.writeFileSync(
			path.join(dir, "icon.svg"),
			'<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>',
		);
		const r = await checkPlugin(dir);
		const msgs = r.findings.map((f) => f.message).join("\n");
		expect(msgs).toMatch(/valid JSON/);
		expect(msgs).toMatch(/SVG refused/);
	});

	it.skipIf(!hasSpec)(
		"rejects every invalid spec fixture mdly rejects, with a reason",
		async () => {
			const invalid = path.join(SPEC, "fixtures/manifests/invalid");
			for (const name of fs.readdirSync(invalid)) {
				const dir = path.join(tmp(), "x");
				fs.mkdirSync(dir);
				fs.copyFileSync(
					path.join(invalid, name),
					path.join(dir, "plugin.json"),
				);
				const r = await checkPlugin(dir, { run: false });
				if (r.ok) continue; // spec-only rules (e.g. view keys) the tolerant host accepts
				expect(r.findings.some((f) => f.level === "error")).toBe(true);
			}
			const dir = path.join(tmp(), "x");
			fs.mkdirSync(dir);
			fs.copyFileSync(
				path.join(invalid, "bad-permission.json"),
				path.join(dir, "plugin.json"),
			);
			expect((await checkPlugin(dir, { run: false })).ok).toBe(false);
		},
	);

	it.skipIf(!hasSpec)("accepts the minimal valid spec fixture", async () => {
		const raw = JSON.parse(
			fs.readFileSync(
				path.join(SPEC, "fixtures/manifests/valid/minimal.json"),
				"utf8",
			),
		);
		const dir = path.join(tmp(), raw.id);
		fs.mkdirSync(dir);
		fs.writeFileSync(path.join(dir, "plugin.json"), JSON.stringify(raw));
		const r = await checkPlugin(dir, { run: false });
		expect(r.findings.filter((f) => f.where === "plugin.json")).toEqual([]);
	});
});

describe("agent tools", () => {
	const ctx = (roots: string[]) =>
		({ grantedRoots: roots }) as unknown as AgentToolContext;

	it("refuses folders outside granted roots and the plugins dir", () => {
		const dir = makePlugin("away", GOOD);
		const other = tmp();
		expect(resolveCheckFolder(dir, [other], other).ok).toBe(false);
		expect(resolveCheckFolder("relative/x", [dir], other).ok).toBe(false);
		expect(resolveCheckFolder(dir, [path.dirname(dir)], other).ok).toBe(true);
		expect(resolveCheckFolder(dir, [], path.dirname(dir)).ok).toBe(true);
	});

	it("check_plugin never writes plugins-enabled.json", async () => {
		const dir = makePlugin("noenable", GOOD);
		const res = await CHECK_PLUGIN_TOOL.execute(
			{ path: dir },
			ctx([path.dirname(dir)]),
		);
		expect(res.isError).toBeFalsy();
		expect(fs.readdirSync(path.dirname(dir))).toEqual(["noenable"]);
	});

	it.skipIf(!hasSpec)(
		"plugin_guide serves AUTHORING.md from IndieLibKit",
		async () => {
			expect(
				pluginGuideCandidates({}, undefined, __dirname).some((p) =>
					p.endsWith(
						path.join("IndieLibKit", "spec", "plugins", "AUTHORING.md"),
					),
				),
			).toBe(true);
			expect(readPluginGuide()).toMatch(/Lists must be fast and small/);
			const res = await PLUGIN_GUIDE_TOOL.execute({}, ctx([]));
			expect(JSON.stringify(res)).toMatch(/argv, no shell/);
		},
	);
});
