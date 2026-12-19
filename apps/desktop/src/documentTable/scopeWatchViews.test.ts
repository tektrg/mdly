import { describe, expect, it } from "vitest";
import type { FileEntry } from "../store/state";
import { buildDocumentRows, resetDocumentRowsMemo } from "./documentTableView";
import type { SavedDocumentView } from "./properties/documentViews";
import { publishedScopeViews } from "./scopeWatchViews";

const WS = "/ws";
const file = (rel: string): FileEntry =>
	({ path: `${WS}/${rel}`, modified_at: 1, is_symlink: false }) as FileEntry;

const view = (id: string, name: string, pattern: string) =>
	({
		id,
		name,
		sort: { column: "name", direction: "asc" },
		filters: [{ kind: "path", pattern }],
		groupBy: null,
	}) as unknown as SavedDocumentView;

describe("publishedScopeViews (agent scope watches)", () => {
	it("names every view; matched docs only for watched ones, from the view engine", () => {
		resetDocumentRowsMemo();
		const rows = buildDocumentRows(
			["memory/a.md", "memory/b.md", "docs/c.md"].map(file),
			WS,
		);
		const out = publishedScopeViews(
			[view("v1", "Memory", "memory/*"), view("v2", "Docs", "docs/*")],
			new Set(["v1"]),
			rows,
			[],
		);
		expect(out).toEqual([
			{
				id: "v1",
				name: "Memory",
				paths: ["/ws/memory/a.md", "/ws/memory/b.md"],
			},
			{ id: "v2", name: "Docs" },
		]);
	});
});
