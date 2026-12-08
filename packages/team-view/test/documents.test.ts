import { describe, expect, it } from "vitest";
import {
	type DocMeta,
	docView,
	isNotePath,
	reviewTone,
	visibleDocs,
} from "../src/documents.js";

const doc = (path: string, updatedAt: number, pinned = false): DocMeta => ({
	path,
	updatedAt,
	size: 10,
	updatedByName: null,
	cached: false,
	pinned,
});

describe("document list", () => {
	it("lists notes only, pinned first, then most recent", () => {
		const rows = visibleDocs(
			[
				doc("a.md", 1),
				doc("b.md", 3),
				doc(".mdly/comments/x.jsonl", 9),
				doc("img.assets/x.png", 9),
				doc("pinned.md", 0, true),
				doc(".hidden/n.md", 9),
			],
			"",
		);
		expect(rows.map((r) => r.path)).toEqual(["pinned.md", "b.md", "a.md"]);
	});

	it("search is accent/case-insensitive, all words must match, over folder and title", () => {
		const docs = [doc("Projets/Café notes.md", 1), doc("ops/cafe.md", 2)];
		expect(visibleDocs(docs, "CAFE projets").map((d) => d.path)).toEqual([
			"Projets/Café notes.md",
		]);
		expect(visibleDocs(docs, "  ")).toHaveLength(2);
		expect(visibleDocs(docs, "$(echo INJECTED)")).toEqual([]);
	});

	it("isNotePath", () => {
		expect(isNotePath("x/y.MD")).toBe(true);
		expect(isNotePath("x/.obsidian/y.md")).toBe(false);
		expect(isNotePath("y.txt")).toBe(false);
	});
});

describe("docView", () => {
	it("splits front matter into properties and pulls review: out as a status", () => {
		const v = docView(
			"---\ntitle: Plan\ntags: [a, b]\nreview: changes requested\n---\n# Hi\n",
		);
		expect(v.properties).toEqual([
			{ key: "title", value: "Plan" },
			{ key: "tags", value: "a, b" },
		]);
		expect(v.review).toEqual({ value: "changes requested", tone: "need" });
		expect(v.body).toContain("# Hi");
	});

	it("no front matter / invalid front matter never hide the body", () => {
		expect(docView("# Just text").body).toBe("# Just text");
		const bad = docView("---\n: : :\n  - [\n---\nbody");
		expect(bad.invalidFrontMatter).not.toBeNull();
		expect(bad.body).toContain("body");
	});

	it("review tones keep status meaning", () => {
		expect(reviewTone("Approved")).toBe("park");
		expect(reviewTone("in review")).toBe("run");
		expect(reviewTone("needs changes")).toBe("need");
	});
});

import { resolveMarkdownAssetPath } from "../src/assets.js";

describe("resolveMarkdownAssetPath", () => {
	it("resolves relative to the note and passes absolute refs through", () => {
		expect(resolveMarkdownAssetPath("docs/n.md", "n.assets/a.png")).toBe(
			"docs/n.assets/a.png",
		);
		expect(resolveMarkdownAssetPath("docs/n.md", "../x/./b.png")).toBe(
			"x/b.png",
		);
		expect(resolveMarkdownAssetPath("n.md", "https://e.x/a.png")).toBe(
			"https://e.x/a.png",
		);
	});
});
