import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	discoverWorkspaceFiles,
	type WorkspaceDiscoveryOptions,
	WorkspaceWalkCache,
} from "./file-discovery";

// A cached re-walk must equal a fresh walk after ANY change to the tree.
// racyWindowMs = 0 so the just-written fixture is cacheable at all; the
// stat fingerprint (mtime/ctime ms, size, inode) is what must catch changes.

let root: string;
const put = async (rel: string, content = "x") => {
	const abs = path.join(root, rel);
	await fs.mkdir(path.dirname(abs), { recursive: true });
	await fs.writeFile(abs, content);
};
// Filesystems with coarse timestamps need a tick between write and re-walk.
const tick = () => new Promise((r) => setTimeout(r, 15));

function view(result: Awaited<ReturnType<typeof discoverWorkspaceFiles>>) {
	const { durationMs: _d, ...stats } = result.stats;
	return {
		files: result.files,
		folders: result.folders,
		stats,
		errors: result.errors,
	};
}

async function expectSameAsFresh(
	cache: WorkspaceWalkCache,
	extra: Partial<WorkspaceDiscoveryOptions> = {},
) {
	const options = {
		workspaceRoot: root,
		isSupportedFile: (p: string) => p.endsWith(".md"),
		...extra,
	};
	const cached = await discoverWorkspaceFiles({ ...options, cache });
	const fresh = await discoverWorkspaceFiles(options);
	expect(view(cached)).toEqual(view(fresh));
	return cached;
}

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "walk-cache-"));
	await put(".gitignore", "ignored/\n");
	await put("a.md");
	await put("sub/b.md");
	await put("sub/deep/c.md");
	await put("ignored/x.md");
});
afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

const mutations: [string, () => Promise<void>][] = [
	["add a file", () => put("sub/new.md")],
	["delete a file", () => fs.rm(path.join(root, "sub/b.md"))],
	[
		"rename a file",
		() => fs.rename(path.join(root, "sub/b.md"), path.join(root, "sub/z.md")),
	],
	["edit a file (modified_at/size)", () => put("sub/deep/c.md", "longer body")],
	["edit the root .gitignore", () => put(".gitignore", "sub/\n")],
	["add a nested .gitignore", () => put("sub/.gitignore", "deep/\n")],
	[
		"replace a dir with a file",
		async () => {
			await fs.rm(path.join(root, "sub/deep"), { recursive: true });
			await put("sub/deep", "now a file");
		},
	],
	[
		"un-ignore via negation",
		() => put(".gitignore", "ignored/*\n!ignored/x.md\n"),
	],
];

describe("WorkspaceWalkCache", () => {
	for (const [name, mutate] of mutations) {
		it(`re-walk after "${name}" equals a fresh walk`, async () => {
			const cache = new WorkspaceWalkCache(0);
			await expectSameAsFresh(cache);
			await expectSameAsFresh(cache); // warm hit path
			await tick();
			await mutate();
			await expectSameAsFresh(cache);
		});
	}

	it("reuses listings and matchers on an unchanged tree", async () => {
		const cache = new WorkspaceWalkCache(0);
		await expectSameAsFresh(cache);
		const listing = cache.listings.get(path.join(root, "sub"));
		const matcher = cache.matchers.get(root)?.matcher;
		expect(listing).toBeDefined();
		expect(matcher).toBeTruthy();
		await expectSameAsFresh(cache);
		expect(cache.listings.get(path.join(root, "sub"))?.entries).toBe(
			listing?.entries,
		);
		expect(cache.matchers.get(root)?.matcher).toBe(matcher);
	});

	it("forgets deleted directories", async () => {
		const cache = new WorkspaceWalkCache(0);
		await expectSameAsFresh(cache);
		const deep = path.join(root, "sub/deep");
		expect(cache.listings.has(deep)).toBe(true);
		await fs.rm(deep, { recursive: true });
		await tick();
		await expectSameAsFresh(cache);
		expect(cache.listings.has(deep)).toBe(false);
	});

	it("never caches entries inside the racy window", async () => {
		const cache = new WorkspaceWalkCache(60_000);
		await expectSameAsFresh(cache);
		expect(cache.listings.size).toBe(0);
	});

	it("verdicts follow changed exclusions with a shared cache", async () => {
		const cache = new WorkspaceWalkCache(0);
		await expectSameAsFresh(cache);
		const narrowed = await expectSameAsFresh(cache, {
			alwaysIgnoredDirectoryNames: ["deep"],
		});
		expect(narrowed.files.some((f) => f.path.includes("deep"))).toBe(false);
		await expectSameAsFresh(cache, { includeIgnoredWorkspaceFiles: true });
	});
});
