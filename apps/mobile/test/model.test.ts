import { describe, expect, it } from "vitest";
import {
	type BodyRow,
	bodiesToEvict,
	openPlan,
	pinnedToRefresh,
} from "../src/model/cachePolicy";
import {
	isDeviceToken,
	normalizeServerUrl,
	parseAuthParams,
} from "../src/model/deepLink";
import {
	docPlainText,
	findQuoteBlock,
	parseBlocks,
} from "../src/model/markdownBlocks";

const hex = "ab".repeat(32);

describe("deep links", () => {
	it("accepts login/invite tokens, rejects anything else", () => {
		expect(parseAuthParams({ login: hex })).toEqual({
			kind: "login",
			token: hex,
		});
		expect(parseAuthParams({ invite: [hex] })).toEqual({
			kind: "invite",
			token: hex,
		});
		expect(parseAuthParams({ login: "$(echo INJECTED)" })).toBeNull();
		expect(parseAuthParams({})).toBeNull();
	});
	it("device tokens and server URLs", () => {
		expect(isDeviceToken(` mdly_dt_${hex} `)).toBe(true);
		expect(isDeviceToken("hunter2")).toBe(false);
		expect(normalizeServerUrl("https://garden.theindie.app/")).toBe(
			"https://garden.theindie.app",
		);
		expect(normalizeServerUrl("http://evil.example")).toBeNull();
		expect(normalizeServerUrl("http://127.0.0.1:8787")).toBe(
			"http://127.0.0.1:8787",
		);
		expect(normalizeServerUrl("https://x.app/path")).toBeNull();
		expect(normalizeServerUrl("not a url")).toBeNull();
	});
});

describe("markdown blocks", () => {
	it("renders headings, styled inline, lists, tasks, quotes, code, tables, images", () => {
		const blocks = parseBlocks(
			[
				"# Title",
				"",
				"Some **bold** and _it_ with `code` and [link](https://x.y).",
				"",
				"- one",
				"  - nested",
				"- [x] done",
				"",
				"1. first",
				"2. second",
				"",
				"> quoted",
				"",
				"```ts",
				"const a = 1;",
				"```",
				"",
				"| a | b |",
				"|---|---|",
				"| 1 | 2 |",
				"",
				"Text ![pic](n.assets/p.png) after",
				"",
				"---",
			].join("\n"),
		);
		expect(blocks.map((b) => b.kind)).toEqual([
			"heading",
			"paragraph",
			"listItem",
			"listItem",
			"listItem",
			"listItem",
			"listItem",
			"quote",
			"code",
			"table",
			"paragraph",
			"image",
			"paragraph",
			"rule",
		]);
		const para = blocks[1];
		expect(
			para?.kind === "paragraph" &&
				para.inlines.some((i) => i.kind === "text" && i.bold),
		).toBe(true);
		expect(blocks[3]).toMatchObject({ kind: "listItem", depth: 1 });
		expect(blocks[4]).toMatchObject({ kind: "listItem", checked: true });
		expect(blocks[5]).toMatchObject({ marker: "1." });
		expect(blocks[11]).toEqual({
			kind: "image",
			src: "n.assets/p.png",
			alt: "pic",
		});
	});

	it("finds the block holding a comment quote, tolerant of whitespace/case", () => {
		const blocks = parseBlocks(
			"# A\n\nfirst para\n\nThe quick   brown\nfox jumps",
		);
		expect(findQuoteBlock(blocks, "quick brown FOX")).toBe(2);
		expect(findQuoteBlock(blocks, "gone text")).toBe(-1);
		expect(findQuoteBlock(blocks, "  ")).toBe(-1);
	});

	it("survives hostile / huge input", () => {
		expect(() => parseBlocks("$(echo INJECTED)\n".repeat(2000))).not.toThrow();
		expect(parseBlocks("")).toEqual([]);
	});
});

describe("cache policy", () => {
	const row = (p: Partial<BodyRow>): BodyRow => ({
		path: "a.md",
		contentHash: "h",
		bodyHash: "h",
		pinned: false,
		openedAt: 1,
		...p,
	});
	it("opens from cache instantly; fetches only when it must; offline without body is unavailable", () => {
		expect(openPlan(row({}), false)).toEqual({ kind: "show", stale: false });
		expect(openPlan(row({ bodyHash: "old" }), true)).toMatchObject({
			kind: "show",
			stale: true,
		});
		expect(openPlan(row({ bodyHash: null }), true)).toEqual({ kind: "fetch" });
		expect(openPlan(row({ bodyHash: null }), false)).toEqual({
			kind: "unavailable",
		});
		expect(openPlan(null, false)).toEqual({ kind: "unavailable" });
	});
	it("refreshes outdated pinned bodies; evicts oldest unpinned beyond the cap", () => {
		expect(
			pinnedToRefresh([
				row({ pinned: true, bodyHash: null }),
				row({ path: "b.md", pinned: true }),
			]),
		).toEqual(["a.md"]);
		const rows = [
			row({ path: "old.md", openedAt: 1 }),
			row({ path: "new.md", openedAt: 5 }),
			row({ path: "pin.md", openedAt: 0, pinned: true }),
		];
		expect(bodiesToEvict(rows, 1)).toEqual(["old.md"]);
	});
});

describe("docPlainText (quote uniqueness space)", () => {
	it("renders blocks as plain lines, markdown syntax stripped", () => {
		const text = docPlainText(
			parseBlocks(
				"# Title\n\nSome **bold** and `code`.\n\n- item one\n\n---\n",
			),
		);
		expect(text).toBe("Title\nSome bold and code.\nitem one");
	});
});
