import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { discoverWorkspaceFiles } from "../file-discovery.js";
import { findNestedRepos, isDocsOnlyRepoFile } from "./docsOnlyRepos.js";
import { notesAndAssetsWalker } from "./notesAndAssetsWalker.js";
import { notesWalker } from "./notesWalker.js";

let root: string;

async function write(rel: string, content = "x") {
	const abs = path.join(root, rel);
	await fs.mkdir(path.dirname(abs), { recursive: true });
	await fs.writeFile(abs, content);
}

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "docs-only-repos-"));
	await write("AGENTS.md");
	// A made-up docs repo: notes, code, an image beside code, an image in a note's assets folder.
	await write("acme-notes/.git/HEAD", "ref: refs/heads/main\n");
	await write("acme-notes/README.md");
	await write("acme-notes/docs/plan.md");
	await write("acme-notes/src/index.ts");
	await write("acme-notes/src/logo.png");
	await write("acme-notes/docs/plan.assets/shot.png");
	await write("acme-notes/node_modules/pkg/README.md");
	await write("acme-notes/.gitignore", "ignored/\n");
	await write("acme-notes/ignored/secret.md");
	// A worktree-style nested repo inside it (gitlink file) stays pruned.
	await write("acme-notes/wt/.git", "gitdir: /elsewhere\n");
	await write("acme-notes/wt/inner.md");
	// A repo nobody chose.
	await write("other-repo/.git/HEAD", "ref\n");
	await write("other-repo/README.md");
	// A repo with no Markdown.
	await write("code-only/.git/HEAD", "ref\n");
	await write("code-only/main.go");
});

afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

describe("docs-only repos", () => {
	it("default (no list) prunes every nested repo", async () => {
		const notes = await notesWalker(root);
		expect(notes.files).toEqual(["AGENTS.md"]);
	});

	it("a chosen repo syncs its Markdown only, honoring its .gitignore and the excludes", async () => {
		const notes = await notesWalker(root, { docsOnlyRepos: ["acme-notes"] });
		expect(notes.files).toEqual([
			"AGENTS.md",
			"acme-notes/README.md",
			"acme-notes/docs/plan.md",
		]);
	});

	it("assets inside a chosen repo sync only from a note's *.assets folder", async () => {
		const { notes, assets } = await notesAndAssetsWalker(root, {
			docsOnlyRepos: ["acme-notes"],
		});
		expect(notes.files).toContain("acme-notes/docs/plan.md");
		expect(assets.files).toEqual(["acme-notes/docs/plan.assets/shot.png"]);
	});

	it("a symlink pointing at an unchosen repo stays pruned", async () => {
		await fs.symlink(path.join(root, "other-repo"), path.join(root, "alias"));
		const notes = await notesWalker(root, { docsOnlyRepos: ["acme-notes"] });
		expect(notes.files.some((f) => f.startsWith("alias/"))).toBe(false);
	});

	it("the docs filter applies to any discovery, not just the walkers", async () => {
		const result = await discoverWorkspaceFiles({
			workspaceRoot: root,
			isSupportedFile: () => true,
			pruneNestedRepos: true,
			docsOnlyRepos: ["acme-notes"],
		});
		const rels = result.files.map((f) => path.relative(root, f.path));
		expect(rels).not.toContain(path.join("acme-notes", "src", "index.ts"));
		expect(rels).toContain(path.join("acme-notes", "README.md"));
	});

	it("isDocsOnlyRepoFile keeps notes and *.assets images only", () => {
		expect(isDocsOnlyRepoFile("a/b.md")).toBe(true);
		expect(isDocsOnlyRepoFile("a/x.assets/i.png")).toBe(true);
		expect(isDocsOnlyRepoFile("a/i.png")).toBe(false);
		expect(isDocsOnlyRepoFile("a/b.ts")).toBe(false);
	});
});

describe("findNestedRepos", () => {
	it("lists repos (not inside other repos' internals) with a bounded Markdown count", async () => {
		const repos = await findNestedRepos(root);
		expect(repos.map((r) => r.path)).toEqual([
			"acme-notes",
			"code-only",
			"other-repo",
		]);
		const acme = repos.find((r) => r.path === "acme-notes");
		expect(acme?.markdownCount).toBe(2);
		expect(repos.find((r) => r.path === "code-only")?.markdownCount).toBe(0);
	});

	it("marks worktrees and skips excluded folders", async () => {
		await write(".claude/worktrees/feature/.git", "gitdir: /x\n");
		await write("nested/deeper/lib/.git", "gitdir: /y\n");
		const repos = await findNestedRepos(root, {
			excludedEntries: [".claude"],
		});
		expect(repos.map((r) => r.path)).toContain("nested/deeper/lib");
		expect(repos.find((r) => r.path === "nested/deeper/lib")?.isWorktree).toBe(
			true,
		);
		expect(repos.some((r) => r.path.startsWith(".claude"))).toBe(false);
	});

	it("reports null (too many) instead of walking a huge repo", async () => {
		for (let i = 0; i < 30; i++) await write(`acme-notes/many/n${i}.md`);
		const repos = await findNestedRepos(root, { maxMarkdownCount: 10 });
		expect(repos.find((r) => r.path === "acme-notes")?.markdownCount).toBe(
			null,
		);
	});
});
