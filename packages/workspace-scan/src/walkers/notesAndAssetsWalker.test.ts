import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assetsWalker } from "./assetsWalker.js";
import { notesAndAssetsWalker } from "./notesAndAssetsWalker.js";
import { notesWalker } from "./notesWalker.js";

let root: string;
async function put(rel: string, content = "x") {
	const abs = path.join(root, rel);
	await fs.mkdir(path.dirname(abs), { recursive: true });
	await fs.writeFile(abs, content);
}

const strip = (r: Awaited<ReturnType<typeof notesWalker>>) => ({
	files: r.files,
	details: r.details,
	errors: r.errors,
});

describe("notesAndAssetsWalker equals the two separate walks", () => {
	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "notes-assets-"));
		await put(".gitignore", "ignored/\n*.tmp.md\n");
		await put("a.md");
		await put("a.assets/img.png");
		await put("a.assets/inner.md"); // hidden from notes, not from assets
		await put("deep/x.assets/sub/pic.jpg");
		await put("deep/x.assets/sub/n.md");
		await put("deep/keep.markdown");
		await put("deep/skip.tmp.md");
		await put("ignored/no.md");
		await put("ignored/no.png");
		await put(".mdly/comments/c.jsonl");
		await put(".hubble/views.json");
		await put(".hubble/hidden.md");
		await put("repo/.git/HEAD");
		await put("repo/in-repo.md");
		await put("excluded/e.md");
		await put("excluded/e.png");
		await put(".dot/visible.md");
		await put("big.png", "x".repeat(16));
	});
	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	for (const excludedFolders of [undefined, ["excluded"]]) {
		it(`matches with excludedFolders=${JSON.stringify(excludedFolders)}`, async () => {
			const both = await notesAndAssetsWalker(root, { excludedFolders });
			expect(strip(both.notes)).toEqual(
				strip(await notesWalker(root, { excludedFolders })),
			);
			expect(strip(both.assets)).toEqual(
				strip(await assetsWalker(root, { excludedFolders })),
			);
			expect(both.notes.files).toContain("a.md");
			expect(both.assets.files).toContain("deep/x.assets/sub/pic.jpg");
		});
	}
});
