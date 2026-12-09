import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNodeFileSystem, nodeContentHash } from "./fs-node.js";

// The snapshot text cache must never serve stale content: any write moves
// the stat fingerprint (mtime/ctime ms, size, inode), and a file written
// inside the racy window is always re-read.

let root: string;
const old = new Date(Date.now() - 60 * 60 * 1000);

async function put(rel: string, content: string, settled = true) {
	const abs = path.join(root, rel);
	await fs.mkdir(path.dirname(abs), { recursive: true });
	await fs.writeFile(abs, content);
	if (settled) await fs.utimes(abs, old, old);
}

async function notes(sys: ReturnType<typeof createNodeFileSystem>) {
	const list = await sys.listMarkdownFiles(root);
	return Object.fromEntries(list.map((f) => [f.relativePath, f]));
}

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "mdly-textcache-"));
});
afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

describe("listMarkdownFiles text cache", () => {
	it("sees a same-size edit even when the mtime is restored", async () => {
		const sys = createNodeFileSystem();
		await put("a.md", "aaaa");
		expect((await notes(sys))["a.md"].content).toBe("aaaa");
		await put("a.md", "bbbb"); // same size, mtime reset to `old`
		const after = (await notes(sys))["a.md"];
		expect(after.content).toBe("bbbb");
		expect(after.hash).toBe(nodeContentHash("bbbb"));
	});

	it("sees an edit to a recently modified file (racy window)", async () => {
		const sys = createNodeFileSystem();
		await put("r.md", "one", false);
		expect((await notes(sys))["r.md"].content).toBe("one");
		await put("r.md", "two", false);
		expect((await notes(sys))["r.md"].content).toBe("two");
	});

	it("returns cached content unchanged and drops deleted files", async () => {
		const sys = createNodeFileSystem();
		await put("keep.md", "keep");
		await put("gone.md", "gone");
		const first = await notes(sys);
		await fs.rm(path.join(root, "gone.md"));
		const second = await notes(sys);
		expect(Object.keys(second)).toEqual(["keep.md"]);
		expect(second["keep.md"]).toEqual(first["keep.md"]);
	});

	it("keeps separate workspaces apart", async () => {
		const sys = createNodeFileSystem();
		const other = await fs.mkdtemp(path.join(os.tmpdir(), "mdly-textcache-"));
		try {
			await put("x.md", "root");
			await fs.writeFile(path.join(other, "x.md"), "other");
			await fs.utimes(path.join(other, "x.md"), old, old);
			await notes(sys);
			const list = await sys.listMarkdownFiles(other);
			expect(list[0].content).toBe("other");
			expect((await notes(sys))["x.md"].content).toBe("root");
		} finally {
			await fs.rm(other, { recursive: true, force: true });
		}
	});
});
