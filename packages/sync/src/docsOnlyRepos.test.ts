import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNodeFileSystem } from "./fs-node.js";
import { countDocsOnlyRepoSubtree, isOverPendingThreshold } from "./scope.js";

let root: string;
async function write(rel: string, content = "x") {
	const abs = path.join(root, rel);
	await fs.mkdir(path.dirname(abs), { recursive: true });
	await fs.writeFile(abs, content);
}

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "sync-docs-repos-"));
	await write("AGENTS.md");
	await write("acme-notes/.git/HEAD", "ref\n");
	await write("acme-notes/README.md");
	await write("acme-notes/src/app.ts");
});
afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

describe("node file system with docs-only repos", () => {
	it("lists a chosen repo's Markdown; dropping it from the list drops its files (sync then deletes the remote copies)", async () => {
		const chosen = createNodeFileSystem({ docsOnlyRepos: ["acme-notes"] });
		const withRepo = await chosen.listMarkdownFiles(root);
		expect(withRepo.map((f) => f.relativePath).sort()).toEqual([
			"AGENTS.md",
			"acme-notes/README.md",
		]);
		const removed = await createNodeFileSystem().listMarkdownFiles(root);
		expect(removed.map((f) => f.relativePath)).toEqual(["AGENTS.md"]);
	});
});

describe("pending threshold for a docs-only repo", () => {
	it("counts only the docs, so a code-heavy repo with few notes is not held", async () => {
		for (let i = 0; i < 1100; i++) await write(`acme-notes/src/f${i}.ts`);
		const count = await countDocsOnlyRepoSubtree(root, "acme-notes");
		expect(count.files).toBe(1);
		expect(isOverPendingThreshold(count)).toBe(false);
	});

	it("holds a repo with more than 1,000 notes", async () => {
		for (let i = 0; i < 1001; i++) await write(`acme-notes/n/n${i}.md`);
		const count = await countDocsOnlyRepoSubtree(root, "acme-notes");
		expect(isOverPendingThreshold(count)).toBe(true);
	});
});
