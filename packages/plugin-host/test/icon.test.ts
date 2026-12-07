import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
	clearIconCache,
	MAX_PNG_ICON_BYTES,
	MAX_SVG_ICON_BYTES,
	parseManifest,
	resolveIcon,
	resolveIconPair,
	svgRefusal,
} from "../src";
import { sandbox, tempDir } from "./helpers";

const GOOD_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M1 1h14v14H1z"/></svg>';
const PNG = Buffer.concat([
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
	Buffer.alloc(32),
]);

function folderWith(files: Record<string, string | Buffer>): string {
	const dir = tempDir("icon-plugin-");
	for (const [name, body] of Object.entries(files)) {
		const f = path.join(dir, name);
		fs.mkdirSync(path.dirname(f), { recursive: true });
		fs.writeFileSync(f, body);
	}
	return dir;
}

beforeEach(() => clearIconCache());

describe("resolveIcon", () => {
	it("bare names stay symbols; odd names fall back to null", async () => {
		expect(await resolveIcon("/nowhere", "graduationcap")).toEqual({
			kind: "symbol",
			name: "graduationcap",
		});
		expect(await resolveIcon("/nowhere", "square.and.pencil")).toEqual({
			kind: "symbol",
			name: "square.and.pencil",
		});
		expect(await resolveIcon("/nowhere", "bad name!")).toBeNull();
		expect(await resolveIcon("/nowhere", undefined)).toBeNull();
		expect(await resolveIcon("/nowhere", "")).toBeNull();
	});

	it("svg becomes an inert data URL; template is opt-in", async () => {
		const dir = folderWith({ "icon.svg": GOOD_SVG });
		const color = await resolveIcon(dir, "./icon.svg");
		expect(color).toMatchObject({
			kind: "image",
			mime: "image/svg+xml",
			template: false,
		});
		const tpl = await resolveIcon(dir, "./icon.svg", "template");
		expect(tpl).toMatchObject({ kind: "image", template: true });
		if (tpl?.kind === "image") {
			expect(tpl.dataUrl.startsWith("data:image/svg+xml;base64,")).toBe(true);
			expect(Buffer.from(tpl.dataUrl.split(",")[1], "base64").toString()).toBe(
				GOOD_SVG,
			);
		}
	});

	it("png needs the PNG signature", async () => {
		const dir = folderWith({ "a.png": PNG, "fake.png": "not a png at all" });
		expect(await resolveIcon(dir, "./a.png")).toMatchObject({
			mime: "image/png",
		});
		expect(await resolveIcon(dir, "./fake.png")).toBeNull();
	});

	it("rejects traversal, absolute, wrong extension, hidden files", async () => {
		const outer = folderWith({
			"secret.svg": GOOD_SVG,
			"p/icon.svg": GOOD_SVG,
		});
		const dir = path.join(outer, "p");
		expect(await resolveIcon(dir, "./../secret.svg")).toBeNull();
		expect(await resolveIcon(dir, "./a/../../secret.svg")).toBeNull();
		expect(await resolveIcon(dir, `${outer}/secret.svg`)).toBeNull();
		expect(await resolveIcon(dir, "./icon.gif")).toBeNull();
		expect(await resolveIcon(dir, "./icon.SVG")).toBeNull();
		expect(await resolveIcon(dir, "./.hidden.svg")).toBeNull();
		expect(await resolveIcon(dir, "./icon.svg")).not.toBeNull();
	});

	it("rejects a symlink that leaves the plugin folder", async () => {
		const outer = folderWith({ "outside.svg": GOOD_SVG, "p/x": "" });
		const dir = path.join(outer, "p");
		fs.symlinkSync(path.join(outer, "outside.svg"), path.join(dir, "link.svg"));
		fs.symlinkSync(outer, path.join(dir, "linkdir"));
		expect(await resolveIcon(dir, "./link.svg")).toBeNull();
		expect(await resolveIcon(dir, "./linkdir/outside.svg")).toBeNull();
		fs.symlinkSync(
			path.join(dir, "nowhere.svg"),
			path.join(dir, "dangling.svg"),
		);
		expect(await resolveIcon(dir, "./dangling.svg")).toBeNull();
	});

	it("allows a symlink that stays inside the folder", async () => {
		const dir = folderWith({ "real.svg": GOOD_SVG });
		fs.symlinkSync(path.join(dir, "real.svg"), path.join(dir, "alias.svg"));
		expect(await resolveIcon(dir, "./alias.svg")).not.toBeNull();
	});

	it("enforces size caps and rejects empty and missing files", async () => {
		const big = `<svg xmlns="http://www.w3.org/2000/svg">${" ".repeat(MAX_SVG_ICON_BYTES)}</svg>`;
		const dir = folderWith({
			"big.svg": big,
			"big.png": Buffer.concat([PNG, Buffer.alloc(MAX_PNG_ICON_BYTES)]),
			"empty.svg": "",
		});
		expect(await resolveIcon(dir, "./big.svg")).toBeNull();
		expect(await resolveIcon(dir, "./big.png")).toBeNull();
		expect(await resolveIcon(dir, "./empty.svg")).toBeNull();
		expect(await resolveIcon(dir, "./missing.svg")).toBeNull();
	});

	it("refuses hostile svg (inert sentinels only)", async () => {
		const hostile: Record<string, string> = {
			script:
				'<svg xmlns="http://www.w3.org/2000/svg"><script>$(echo INJECTED)</script></svg>',
			onload:
				'<svg xmlns="http://www.w3.org/2000/svg" onload="$(echo INJECTED)"/>',
			foreign:
				'<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><p>$(echo INJECTED)</p></foreignObject></svg>',
			href: '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://example.invalid/x.svg#a"/></svg>',
			xlink:
				'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="file:///$(echo INJECTED)"/></svg>',
			image:
				'<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,AAAA"/></svg>',
			urlfn:
				'<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(https://example.invalid/a)"/></svg>',
			doctype:
				'<!DOCTYPE svg [<!ENTITY x "$(echo INJECTED)">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>',
			js: '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:$(echo INJECTED)"><rect/></a></svg>',
			style:
				'<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://example.invalid/a.css);</style></svg>',
			notsvg: "<html>$(echo INJECTED)</html>",
		};
		const dir = folderWith(
			Object.fromEntries(
				Object.entries(hostile).map(([k, v]) => [`${k}.svg`, v]),
			),
		);
		for (const name of Object.keys(hostile)) {
			expect(await resolveIcon(dir, `./${name}.svg`), name).toBeNull();
		}
	});

	it("allows fragment references and url(#id)", () => {
		expect(
			svgRefusal(
				'<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"/></defs><use href="#g"/><rect fill="url(#g)"/></svg>',
			),
		).toBeNull();
	});

	it("caches per path+mtime and notices an edit", async () => {
		const dir = folderWith({ "icon.svg": GOOD_SVG });
		const first = await resolveIcon(dir, "./icon.svg");
		expect(await resolveIcon(dir, "./icon.svg")).toBe(first);
		const edited = GOOD_SVG.replace("M1 1", "M2 2");
		fs.writeFileSync(path.join(dir, "icon.svg"), edited);
		const later = new Date(Date.now() + 5000);
		fs.utimesSync(path.join(dir, "icon.svg"), later, later);
		const second = await resolveIcon(dir, "./icon.svg");
		expect(second).not.toEqual(first);
	});
});

describe("resolveIconPair", () => {
	it("dark falls back to light, and a bad dark file falls back too", async () => {
		const dir = folderWith({
			"l.svg": GOOD_SVG,
			"d.svg": GOOD_SVG.replace("M1 1", "M3 3"),
			"bad.svg": "<svg onload='x'/>",
		});
		const same = await resolveIconPair(dir, { icon: "./l.svg" });
		expect(same?.dark).toEqual(same?.light);
		const both = await resolveIconPair(dir, {
			icon: "./l.svg",
			iconDark: "./d.svg",
		});
		expect(both?.dark).not.toEqual(both?.light);
		const bad = await resolveIconPair(dir, {
			icon: "./l.svg",
			iconDark: "./bad.svg",
		});
		expect(bad?.dark).toEqual(bad?.light);
		expect(await resolveIconPair(dir, { icon: "./nope.svg" })).toBeNull();
		expect(await resolveIconPair(dir, {})).toBeNull();
	});
});

describe("manifest icon keys", () => {
	const base = (extra: Record<string, unknown>) =>
		JSON.stringify({
			id: "p",
			version: 1,
			contributes: {
				sidebar: [
					{
						id: "s",
						title: "S",
						list: { run: "x", columns: [{ key: "a", title: "A" }] },
						...extra,
					},
				],
			},
		});
	it("accepts names, paths, iconDark, iconStyle at both levels", () => {
		const r = parseManifest(
			JSON.stringify({
				id: "p",
				version: 1,
				icon: "./icon.svg",
				iconDark: "./dark/icon.png",
				iconStyle: "template",
				contributes: { tools: [] },
			}),
		);
		expect(r.ok).toBe(true);
		expect(
			parseManifest(
				base({
					icon: "graduationcap",
					iconDark: "./d.svg",
					iconStyle: "color",
				}),
			).ok,
		).toBe(true);
	});
	it("rejects traversal, absolute, wrong extension, bad style", () => {
		for (const extra of [
			{ icon: "./../x.svg" },
			{ icon: "/abs/x.svg" },
			{ icon: "./x.gif" },
			{ icon: "./a/./x.svg" },
			{ iconDark: "../x.svg" },
			{ icon: "x.svg" },
			{ iconStyle: "mono" },
		]) {
			expect(parseManifest(base(extra)).ok, JSON.stringify(extra)).toBe(false);
		}
	});
});

describe("host.screens() symbol vs image", () => {
	it("a symbol-only screen shows the plugin's image icon", async () => {
		const sb = sandbox();
		sb.install(
			"q",
			{
				id: "q",
				version: 1,
				icon: "./i.svg",
				iconStyle: "template",
				contributes: {
					sidebar: [
						{
							id: "s",
							title: "S",
							icon: "graduationcap",
							list: { run: "x", columns: [{ key: "a", title: "A" }] },
						},
					],
				},
			},
			{ "i.svg": GOOD_SVG },
		);
		await sb.host.setEnabled("q", true);
		const [entry] = await sb.host.screens();
		expect(entry.icon?.light).toMatchObject({ kind: "image", template: true });
	});
});

describe("host.screens()", () => {
	it("a screen icon wins over the plugin icon; falls back to it; null otherwise", async () => {
		const sb = sandbox();
		const manifest = {
			id: "p",
			version: 1,
			icon: "./plugin.svg",
			iconStyle: "template",
			contributes: {
				sidebar: [
					{
						id: "own",
						title: "Own",
						icon: "./own.svg",
						list: { run: "x", columns: [{ key: "a", title: "A" }] },
					},
					{
						id: "inherit",
						title: "Inherit",
						list: { run: "x", columns: [{ key: "a", title: "A" }] },
					},
				],
			},
		};
		sb.install("p", manifest, {
			"plugin.svg": GOOD_SVG,
			"own.svg": GOOD_SVG.replace("M1 1", "M4 4"),
		});
		await sb.host.setEnabled("p", true);
		const screens = await sb.host.screens();
		const own = screens.find((s) => s.screen.id === "own");
		const inherit = screens.find((s) => s.screen.id === "inherit");
		expect(own?.icon?.light).toMatchObject({ template: false });
		expect(inherit?.icon?.light).toMatchObject({ template: true });
		fs.rmSync(path.join(sb.pluginsDir, "p", "plugin.svg"));
		const again = await sb.host.screens();
		expect(again.find((s) => s.screen.id === "inherit")?.icon).toBeNull();
	});
});
