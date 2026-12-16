import { describe, expect, it } from "vitest";
import { frontMatterProps, toViewDocs } from "../src/model/viewDocs";

describe("frontMatterProps", () => {
	it("typed values from front matter", () => {
		const md = "---\nstatus: Draft\ntags: [a, b]\nn: 3\ndone: true\n---\n# Hi";
		expect(frontMatterProps(md)).toEqual({
			status: "Draft",
			tags: ["a", "b"],
			n: 3,
			done: true,
		});
	});
	it("no front matter = known, empty; invalid = known, empty", () => {
		expect(frontMatterProps("# Hi")).toEqual({});
		expect(frontMatterProps("---\n: [\n---\nx")).toEqual({});
	});
});

describe("toViewDocs", () => {
	it("notes only; null props when never synced", () => {
		const docs = toViewDocs([
			{ path: "a.md", updatedAt: 2, props: '{"s":"x"}' },
			{ path: "b.md", updatedAt: 1, props: null },
			{ path: ".hubble/views.json", updatedAt: 1, props: null },
			{ path: "img.png", updatedAt: 1, props: null },
		]);
		expect(docs).toEqual([
			{ path: "a.md", modified: 2, properties: { s: "x" } },
			{ path: "b.md", modified: 1, properties: null },
		]);
	});
	it("corrupt stored props count as not synced", () => {
		expect(
			toViewDocs([{ path: "a.md", updatedAt: 1, props: "{" }])[0].properties,
		).toBeNull();
	});
});

import { propsToFill } from "../src/model/viewDocs";

describe("propsToFill", () => {
	it("missing or outdated front matter, newest first, notes only", () => {
		expect(
			propsToFill([
				{
					path: "old.md",
					updatedAt: 1,
					contentHash: "h",
					props: null,
					propsHash: null,
				},
				{
					path: "new.md",
					updatedAt: 5,
					contentHash: "h2",
					props: "{}",
					propsHash: "h1",
				},
				{
					path: "ok.md",
					updatedAt: 9,
					contentHash: "h",
					props: "{}",
					propsHash: "h",
				},
				{
					path: ".hubble/views.json",
					updatedAt: 9,
					contentHash: "h",
					props: null,
					propsHash: null,
				},
			]),
		).toEqual(["new.md", "old.md"]);
	});
});
