import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNodeFileSystem } from "./fs-node.js";
import {
	countSkippedByGitignore,
	decideGitignoredScope,
	GITIGNORED_ROOT_FILES,
	isSecretPath,
	listGitignoredTops,
	normalizeGitignoredInclude,
} from "./gitignoredScope.js";
import { countSubtreeWithEarlyBail, isOverPendingThreshold } from "./scope.js";
import { WorkspaceConfigSchema } from "./types.js";

let root: string;
async function write(rel: string, content = "x") {
	const abs = path.join(root, rel);
	await fs.mkdir(path.dirname(abs), { recursive: true });
	await fs.writeFile(abs, content);
}
async function synced(options?: Parameters<typeof createNodeFileSystem>[0]) {
	const files = await createNodeFileSystem(options).listMarkdownFiles(root);
	return files.map((f) => f.relativePath).sort();
}

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "sync-gitignored-"));
	// The owner's shape: a notes repo whose root .gitignore hides everything
	// but a re-included folder.
	await write(".gitignore", "/*\n!/.gitignore\n!/public/\n");
	await write("public/open.md");
	await write("loose.md");
	await write("memory/a.md");
	await write("memory/deep/b.md");
	await write("memory/.ssh/notes.md");
	await write("memory/.env.md");
	await write("drafts/c.md");
});
afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

describe("sync scope with files hidden by .gitignore", () => {
	it("default (Skip) syncs only what .gitignore allows", async () => {
		expect(await synced()).toEqual(["public/open.md"]);
	});

	it("an old config (no gitignoredInclude) means Skip", async () => {
		const parsed = WorkspaceConfigSchema.parse({
			cloudSync: {
				provider: "cloudflare",
				deploymentUrl: "https://x",
				workspaceId: "w",
				deviceId: "d",
				backgroundSync: true,
			},
		});
		const include = normalizeGitignoredInclude(
			parsed.cloudSync?.gitignoredInclude,
		);
		expect(include).toEqual([]);
		expect(await synced({ gitignoredInclude: include })).toEqual([
			"public/open.md",
		]);
	});

	it("a ticked folder is included, nested paths too; others stay skipped", async () => {
		expect(await synced({ gitignoredInclude: ["memory"] })).toEqual([
			"memory/a.md",
			"memory/deep/b.md",
			"public/open.md",
		]);
	});

	it("loose root files sync only when the root-files row is ticked", async () => {
		expect(
			await synced({ gitignoredInclude: [GITIGNORED_ROOT_FILES] }),
		).toEqual(["loose.md", "public/open.md"]);
	});

	it("a secret inside a ticked folder is still denied", async () => {
		const files = await synced({ gitignoredInclude: ["memory"] });
		expect(files).not.toContain("memory/.ssh/notes.md");
		expect(files).not.toContain("memory/.env.md");
	});

	it("a nested repo under a ticked folder still needs Sync docs", async () => {
		await write("memory/repo/.git/HEAD", "ref\n");
		await write("memory/repo/README.md");
		expect(await synced({ gitignoredInclude: ["memory"] })).not.toContain(
			"memory/repo/README.md",
		);
		expect(
			await synced({
				gitignoredInclude: ["memory"],
				docsOnlyRepos: ["memory/repo"],
			}),
		).toContain("memory/repo/README.md");
	});

	it("the large-folder hold still applies to a ticked folder", async () => {
		for (let i = 0; i < 1001; i++) await write(`memory/bulk/n${i}.md`);
		expect(
			isOverPendingThreshold(countSubtreeWithEarlyBail(root, "memory")),
		).toBe(true);
		// Held folders are passed as exclusions to the sync walk (cloudSyncWiring).
		const files = await synced({
			gitignoredInclude: ["memory"],
			excludedFolders: ["memory"],
		});
		expect(files.some((f) => f.startsWith("memory/"))).toBe(false);
	});

	it("a negated ! rule re-includes without ticking; nested .gitignore still applies inside a ticked folder", async () => {
		await write("memory/.gitignore", "*.md\n!keep.md\n");
		await write("memory/keep.md");
		expect(await synced({ gitignoredInclude: ["memory"] })).toEqual([
			"memory/keep.md",
			"public/open.md",
		]);
	});

	it("user exclude patterns still apply inside a ticked folder", async () => {
		expect(
			await synced({
				gitignoredInclude: ["memory"],
				excludedFolders: ["deep"],
			}),
		).toEqual(["memory/a.md", "public/open.md"]);
	});

	it("secrets are denied even outside .gitignore", async () => {
		await write("public/.ssh/x.md");
		expect(await synced()).toEqual(["public/open.md"]);
	});
});

describe("decideGitignoredScope (pure)", () => {
	const base = {
		ignoredByWorkspaceRules: true,
		include: [] as string[],
	};
	it("defaults to skip", () => {
		expect(
			decideGitignoredScope({ ...base, relativePath: "memory/a.md" }),
		).toBe("gitignored");
	});
	it("includes a ticked folder and nested paths", () => {
		expect(
			decideGitignoredScope({
				...base,
				relativePath: "memory/x/y/a.md",
				include: ["memory"],
			}),
		).toBe("sync");
		expect(
			decideGitignoredScope({
				...base,
				relativePath: "memory",
				isDirectory: true,
				include: ["memory"],
			}),
		).toBe("sync");
	});
	it("denies secrets inside a ticked folder", () => {
		for (const rel of [
			"memory/AuthKey_ABC.p8",
			"memory/.env.local",
			"memory/.ssh/id_rsa",
			"memory/id_ed25519.pub",
			"memory/credentials.json",
			"memory/login.keychain-db",
		])
			expect(
				decideGitignoredScope({
					...base,
					relativePath: rel,
					include: ["memory"],
				}),
			).toBe("secret");
	});
	it("keeps nested repos, holds and exclusions ahead of the tick", () => {
		const ticked = {
			...base,
			relativePath: "memory/r/a.md",
			include: ["memory"],
		};
		expect(decideGitignoredScope({ ...ticked, nestedRepo: "memory/r" })).toBe(
			"nested-repo",
		);
		expect(
			decideGitignoredScope({
				...ticked,
				nestedRepo: "memory/r",
				docsOnlyRepos: ["memory/r"],
			}),
		).toBe("sync");
		expect(
			decideGitignoredScope({ ...ticked, pendingFolders: ["memory"] }),
		).toBe("pending");
		expect(decideGitignoredScope({ ...ticked, excluded: true })).toBe(
			"excluded",
		);
	});
	it("an old config value normalizes to skip", () => {
		expect(normalizeGitignoredInclude(undefined)).toEqual([]);
		expect(
			normalizeGitignoredInclude(["a/b", "", 3, "..", "ok", "ok"]),
		).toEqual(["ok"]);
	});
});

describe("isSecretPath", () => {
	it("matches the deny list and leaves notes alone", () => {
		expect(isSecretPath("AuthKey_X.p8")).toBe(true);
		expect(isSecretPath("a/b/server.pem")).toBe(true);
		expect(isSecretPath(".ssh")).toBe(true);
		expect(isSecretPath("notes/keys.md")).toBe(false);
		expect(isSecretPath("memory/a.md")).toBe(false);
	});
});

describe("listGitignoredTops", () => {
	it("lists gitignored tops with Markdown counts and the root-files row", async () => {
		await write(".ssh/config.md");
		await write("node_modules/x.md");
		const rows = await listGitignoredTops(root, {
			gitignoredInclude: ["drafts"],
		});
		const byPath = Object.fromEntries(rows.map((r) => [r.path, r]));
		expect(byPath.public).toBeUndefined();
		expect(byPath.memory?.markdownCount).toBe(2);
		expect(byPath.drafts?.ticked).toBe(true);
		expect(byPath[".ssh"]?.alwaysExcluded).toBe(true);
		expect(byPath.node_modules?.alwaysExcluded).toBe(true);
		expect(byPath[GITIGNORED_ROOT_FILES]?.markdownCount).toBe(1);
		expect(countSkippedByGitignore(rows)).toBe(3);
	});
});
