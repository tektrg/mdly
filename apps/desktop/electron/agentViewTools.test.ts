/**
 * Saved views outside the app R15/R16: the `list_views` / `create_view` agent
 * tools against a real temp workspace (no mocks of the file layer).
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { sanitizeSavedView } from "@tektrg/table-core";
import { runViewCommand } from "@tektrg/table-core/node";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentToolContext } from "./agentToolContract";
import { AGENT_TOOLS } from "./agentTools";
import { viewsFilePath } from "./workspaceViewsFile";

let ws: string;
let other: string;
beforeEach(async () => {
	ws = await fs.realpath(
		await fs.mkdtemp(path.join(os.tmpdir(), "mdly-agent-views-")),
	);
	other = await fs.realpath(
		await fs.mkdtemp(path.join(os.tmpdir(), "mdly-agent-other-")),
	);
	await fs.mkdir(path.join(ws, "notes/sub"), { recursive: true });
	await fs.mkdir(path.join(other, "notes"), { recursive: true });
});
afterEach(async () => {
	await fs.rm(ws, { recursive: true, force: true });
	await fs.rm(other, { recursive: true, force: true });
});

function ctx(
	roots: string[] = [ws],
	notified: string[] = [],
	openDocumentPath: string | null = null,
): AgentToolContext {
	return {
		grantedRoots: roots,
		actorId: "agent",
		openDocumentPath,
		notifyCommentsChanged: () => {},
		notifyViewsChanged: (root) => notified.push(root),
	};
}

const tool = (name: string) => {
	const found = AGENT_TOOLS.find((candidate) => candidate.name === name);
	if (!found) throw new Error(`${name} not registered`);
	return found;
};

const exists = (p: string) =>
	fs.stat(p).then(
		() => true,
		() => false,
	);

describe("saved-view agent tools (R15)", () => {
	it("registers list_views + create_view next to every comment tool (R16)", () => {
		const names = AGENT_TOOLS.map((t) => t.name);
		for (const name of [
			"list_documents",
			"list_threads",
			"read_thread",
			"create_thread",
			"reply",
			"resolve",
			"reopen",
			"list_views",
			"create_view",
		]) {
			expect(names).toContain(name);
		}
		expect(tool("list_views").annotations?.readOnlyHint).toBe(true);
	});

	it("create_view writes the file, notifies the open app, and list_views returns it (mcp-tool)", async () => {
		const notified: string[] = [];
		const created = await tool("create_view").execute(
			{
				name: "Open notes",
				folders: ["notes"],
				group_by: "status",
				filters: ["status=open"],
			},
			ctx([ws], notified),
		);
		expect(created.isError).toBeUndefined();
		expect(notified).toEqual([ws]);
		const onDisk = JSON.parse(await fs.readFile(viewsFilePath(ws), "utf8"));
		expect(onDisk.views).toHaveLength(1);
		expect(sanitizeSavedView(onDisk.views[0])).toEqual(onDisk.views[0]);

		const listed = await tool("list_views").execute({}, ctx());
		expect(listed.structuredContent?.views).toEqual([
			{
				id: onDisk.views[0].id,
				name: "Open notes",
				folders: ["notes"],
				groupBy: "prop:status",
				paths: [],
				group: null,
				icon: null,
				listDensity: "auto",
				filters: [{ fieldId: "prop:status", kind: "is", value: "open" }],
			},
		]);
	});

	it('create_view: "!key" filter persists as missingFilters and lists as kind missing', async () => {
		const created = await tool("create_view").execute(
			{ name: "Review", group_by: "review", filters: ["!Review", "agent"] },
			ctx(),
		);
		expect(created.isError).toBeUndefined();
		const onDisk = JSON.parse(await fs.readFile(viewsFilePath(ws), "utf8"));
		expect(onDisk.views[0].missingFilters).toEqual(["prop:review"]);
		expect(onDisk.views[0].filters).toEqual([
			{ fieldId: "prop:agent", kind: "has" },
		]);
		const listed = await tool("list_views").execute({}, ctx());
		expect(
			(listed.structuredContent?.views as { filters: unknown[] }[])[0].filters,
		).toEqual([
			{ fieldId: "prop:agent", kind: "has" },
			{ kind: "missing", fieldId: "prop:review" },
		]);
		const bad = await tool("create_view").execute(
			{ name: "Bad", filters: ["!a=b"] },
			ctx(),
		);
		expect(bad.isError).toBe(true);
	});

	it("writes the same record as the CLI command (R8-mcp-tools-unchanged)", async () => {
		const args = { folders: ["notes"], groupBy: "status", filters: ["tag=x"] };
		const mcp = await tool("create_view").execute(
			{
				name: "Same",
				folders: args.folders,
				group_by: args.groupBy,
				filters: args.filters,
			},
			ctx(),
		);
		const cli = await runViewCommand(other, {
			kind: "create",
			name: "Same",
			...args,
		});
		if (!("record" in cli)) throw new Error("cli failed");
		const { id: _a, ...mcpRecord } = mcp.structuredContent?.record as Record<
			string,
			unknown
		>;
		const { id: _b, ...cliRecord } = cli.record;
		expect(mcpRecord).toEqual(cliRecord);
	});

	it("errors are structured, never thrown, and write nothing (EC9, QA12, QA5-c)", async () => {
		const outside = await fs.mkdtemp(path.join(os.tmpdir(), "mdly-outside-"));
		await fs.symlink(outside, path.join(ws, "link"));
		const cases: [Record<string, unknown>, string][] = [
			[{ name: "" }, "invalid_name"],
			[{ name: "Recent" }, "invalid_name"],
			[{ name: "X", folders: ["missing"] }, "invalid_folder"],
			[{ name: "X", folders: ["../x"] }, "invalid_folder"],
			[{ name: "X", folders: [outside] }, "invalid_folder"],
			[{ name: "X", folders: ["link"] }, "invalid_folder"],
			[{ name: "X", filters: ["=v"] }, "invalid_filter"],
			[{ name: "X", folders: "notes" }, "invalid_input"],
			[{ name: "X", workspace: other }, "workspace_not_granted"],
			[{ name: 42 }, "invalid_input"],
		];
		for (const [input, code] of cases) {
			const result = await tool("create_view").execute(input, ctx());
			expect(result.isError, JSON.stringify(input)).toBe(true);
			expect(result.structuredContent?.error).toMatchObject({ code });
		}
		expect(await exists(path.join(ws, ".hubble"))).toBe(false);
		expect(await fs.readdir(outside)).toEqual([]);
		await fs.rm(outside, { recursive: true, force: true });
	});

	it("no granted workspace / ambiguous workspace are structured errors", async () => {
		const none = await tool("list_views").execute({}, ctx([]));
		expect(none.structuredContent?.error).toMatchObject({
			code: "no_workspace",
		});
		const two = await tool("create_view").execute(
			{ name: "X" },
			ctx([ws, other]),
		);
		expect(two.structuredContent?.error).toMatchObject({
			code: "ambiguous_workspace",
		});
		const byOpenDoc = await tool("create_view").execute(
			{ name: "X" },
			ctx([ws, other], [], path.join(other, "notes/a.md")),
		);
		expect(byOpenDoc.isError).toBeUndefined();
		expect(await exists(viewsFilePath(other))).toBe(true);
		expect(await exists(viewsFilePath(ws))).toBe(false);
	});

	it("list_views on a corrupt file reports it and changes nothing", async () => {
		await fs.mkdir(path.join(ws, ".hubble"));
		await fs.writeFile(viewsFilePath(ws), "not json{");
		const result = await tool("list_views").execute({}, ctx());
		expect(result.structuredContent?.error).toMatchObject({ code: "corrupt" });
		expect(await fs.readdir(path.join(ws, ".hubble"))).toEqual(["views.json"]);
	});
});

describe("create_view path patterns + path grouping", () => {
	it("writes pathFilters and groupByKind beside the core record; list_views returns them", async () => {
		const created = await tool("create_view").execute(
			{ name: "Specs", paths: ["memory/*, *spec*.md"], group: "top-folder" },
			ctx(),
		);
		expect(created.isError).toBeFalsy();
		const file = JSON.parse(await fs.readFile(viewsFilePath(ws), "utf8"));
		const record = file.views.find((v: { name: string }) => v.name === "Specs");
		expect(record.pathFilters).toEqual(["memory/*, *spec*.md"]);
		expect(record.groupByKind).toBe("topFolder");
		expect(record.groupBy).toBeNull();
		const listed = await tool("list_views").execute({}, ctx());
		const view = (
			listed.structuredContent as {
				views: { name: string; paths: string[]; group: string | null }[];
			}
		).views.find((v) => v.name === "Specs");
		expect(view?.paths).toEqual(["memory/*, *spec*.md"]);
		expect(view?.group).toBe("top-folder");
	});

	it("group linked-from round-trips as groupByKind linked-from", async () => {
		const created = await tool("create_view").execute(
			{ name: "Hubs", group: "linked-from" },
			ctx(),
		);
		expect(created.isError).toBeFalsy();
		const file = JSON.parse(await fs.readFile(viewsFilePath(ws), "utf8"));
		expect(file.views[0]).toMatchObject({
			groupBy: null,
			groupByKind: "linked-from",
		});
		const listed = await tool("list_views").execute({}, ctx());
		const view = (
			listed.structuredContent as { views: { group: string | null }[] }
		).views[0];
		expect(view?.group).toBe("linked-from");
	});

	it("old calls write no extra keys (backward compatible)", async () => {
		await tool("create_view").execute({ name: "Plain" }, ctx());
		const file = JSON.parse(await fs.readFile(viewsFilePath(ws), "utf8"));
		expect(file.views[0]).not.toHaveProperty("pathFilters");
		expect(file.views[0]).not.toHaveProperty("groupByKind");
	});

	it("rejects a bad group, group+group_by together, and an empty or invalid pattern", async () => {
		for (const input of [
			{ name: "A", group: "color" },
			{ name: "B", group: "tag", group_by: "status" },
			{ name: "C", paths: ["  "] },
			{ name: "D", paths: ["/(unclosed/"] },
		]) {
			const result = await tool("create_view").execute(input, ctx());
			expect(result.isError).toBe(true);
		}
		expect(await exists(viewsFilePath(ws))).toBe(false);
	});

	it("icon round-trips; list_views shows null for the default", async () => {
		const created = await tool("create_view").execute(
			{ name: "Reading", icon: "book" },
			ctx(),
		);
		expect(created.isError).toBeFalsy();
		await tool("create_view").execute({ name: "Plain" }, ctx());
		const file = JSON.parse(await fs.readFile(viewsFilePath(ws), "utf8"));
		expect(file.views[0]).toMatchObject({ icon: "book" });
		expect(file.views[1]).not.toHaveProperty("icon");
		const listed = await tool("list_views").execute({}, ctx());
		const icons = (
			listed.structuredContent as { views: { icon: string | null }[] }
		).views.map((view) => view.icon);
		expect(icons).toEqual(["book", null]);
	});

	it("list_density locks the shape; auto stores nothing; junk is refused", async () => {
		await tool("create_view").execute(
			{ name: "Grid", list_density: "table" },
			ctx(),
		);
		await tool("create_view").execute(
			{ name: "Free", list_density: "auto" },
			ctx(),
		);
		const bad = await tool("create_view").execute(
			{ name: "Bad", list_density: "huge" },
			ctx(),
		);
		expect(bad.isError).toBe(true);
		const file = JSON.parse(await fs.readFile(viewsFilePath(ws), "utf8"));
		expect(file.views).toHaveLength(2);
		expect(file.views[0]).toMatchObject({ listDensity: "table" });
		expect(file.views[1]).not.toHaveProperty("listDensity");
		const listed = await tool("list_views").execute({}, ctx());
		expect(
			(
				listed.structuredContent as { views: { listDensity: string }[] }
			).views.map((view) => view.listDensity),
		).toEqual(["table", "auto"]);
	});

	it("rejects an unknown icon and lists the valid ones", async () => {
		const result = await tool("create_view").execute(
			{ name: "X", icon: "unicorn" },
			ctx(),
		);
		expect(result.isError).toBe(true);
		expect(JSON.stringify(result.content)).toMatch(
			/Unknown icon .*unicorn.*Valid icons: .*bookmark.*star/,
		);
		expect(await exists(viewsFilePath(ws))).toBe(false);
	});
});
