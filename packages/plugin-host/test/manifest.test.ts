import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { manifestHash, parseManifest } from "../src";

/** The shared spec lives in IndieLibKit; the tests skip (loudly) where it is not checked out. */
const SPEC =
	process.env.THEINDIE_SPEC_DIR ??
	path.join(os.homedir(), "01_Project", "IndieLibKit", "spec", "plugins");
const haveSpec = fs.existsSync(
	path.join(SPEC, "fixtures", "manifest-hash.json"),
);

describe.skipIf(!haveSpec)("spec fixtures (IndieLibKit/spec/plugins)", () => {
	const files = (dir: string) =>
		fs.readdirSync(path.join(SPEC, "fixtures", "manifests", dir)).sort();

	it("accepts every valid fixture", () => {
		const names = files("valid");
		expect(names.length).toBeGreaterThan(5);
		for (const name of names) {
			const bytes = fs.readFileSync(
				path.join(SPEC, "fixtures/manifests/valid", name),
			);
			const result = parseManifest(bytes);
			expect(result.ok, `${name}: ${result.ok ? "" : result.error}`).toBe(true);
		}
	});

	it("rejects every invalid fixture", () => {
		const names = files("invalid");
		expect(names.length).toBeGreaterThan(10);
		for (const name of names) {
			const bytes = fs.readFileSync(
				path.join(SPEC, "fixtures/manifests/invalid", name),
			);
			// A bad screen `view` is an author error for the spec test, but a host
			// is tolerant: the plugin still loads and the bad key is dropped
			// (screenView.test.ts proves the cleaning).
			if (name.startsWith("view-")) {
				expect(parseManifest(bytes).ok, name).toBe(true);
				continue;
			}
			expect(parseManifest(bytes).ok, name).toBe(false);
		}
	});

	it("hashes the fixture file to the expected sha256", () => {
		const expected = JSON.parse(
			fs.readFileSync(path.join(SPEC, "fixtures/manifest-hash.json"), "utf8"),
		);
		const bytes = fs.readFileSync(path.join(SPEC, "fixtures", expected.file));
		expect(manifestHash(bytes)).toBe(expected.sha256);
	});
});

describe("parseManifest", () => {
	const minimal = {
		id: "x",
		version: 1,
		hooks: { "doc.sent": { run: "./a.sh" } },
	};

	it("hashes the exact bytes, so any edit changes the consent key", () => {
		const a = JSON.stringify(minimal);
		const b = `${a}\n`;
		const ra = parseManifest(a);
		const rb = parseManifest(b);
		expect(ra.ok && rb.ok).toBe(true);
		if (ra.ok && rb.ok) expect(ra.sha256).not.toBe(rb.sha256);
	});

	it("rejects an id that differs from its folder", () => {
		const r = parseManifest(JSON.stringify(minimal), "other");
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.error).toContain("does not match folder");
	});

	it("rejects bad JSON, still reporting the hash", () => {
		const r = parseManifest("{nope");
		expect(r.ok).toBe(false);
		expect(r.sha256).toBe(manifestHash("{nope"));
	});

	it("rejects 33 tools and a tool name with a dash", () => {
		const tool = (name: string) => ({
			name,
			description: "d",
			inputSchema: { type: "object" },
			run: "./t.sh",
		});
		const many = {
			id: "x",
			version: 1,
			contributes: {
				tools: Array.from({ length: 33 }, (_, i) => tool(`t${i}`)),
			},
		};
		expect(parseManifest(JSON.stringify(many)).ok).toBe(false);
		const dash = { id: "x", version: 1, contributes: { tools: [tool("a-b")] } };
		expect(parseManifest(JSON.stringify(dash)).ok).toBe(false);
	});

	it("accepts files.trash_folders and a destructive action with confirm text (the Skills plugin's Move to Trash)", () => {
		const m = {
			id: "x",
			version: 1,
			permissions: ["files.read", "files.trash_folders"],
			contributes: {
				sidebar: [
					{
						id: "s",
						title: "S",
						list: {
							run: ["./a.sh"],
							columns: [{ key: "name", title: "Name" }],
							actions: [
								{
									id: "trash",
									title: "Move to Trash",
									run: ["./a.sh"],
									confirm: "Move to Trash?",
									destructive: true,
								},
							],
						},
					},
				],
			},
		};
		expect(parseManifest(JSON.stringify(m)).ok).toBe(true);
		const edit = { ...m, permissions: ["files.edit"] };
		expect(parseManifest(JSON.stringify(edit)).ok).toBe(false);
	});

	it("accepts the shipped Skills plugin manifest", () => {
		const f = path.join(SPEC, "..", "..", "plugins", "skills", "plugin.json");
		if (!fs.existsSync(f)) return;
		const r = parseManifest(fs.readFileSync(f, "utf8"), "skills");
		expect(r.ok ? true : r.error).toBe(true);
	});

	it("accepts contributes-only and ignores nothing unknown at the top level", () => {
		const ok = { id: "x", version: 1, contributes: {} };
		expect(parseManifest(JSON.stringify(ok)).ok).toBe(true);
		expect(parseManifest(JSON.stringify({ ...ok, surprise: 1 })).ok).toBe(
			false,
		);
	});
});
