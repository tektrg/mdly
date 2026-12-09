import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET_THEME_TOOL, SET_THEME_TOOL } from "./agentThemeTools";
import type { AgentToolContext } from "./agentToolContract";
import { themeFilePath } from "./workspaceThemeFile";

let root: string;
let ctx: AgentToolContext;

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "mdly-theme-"));
	ctx = {
		grantedRoots: new Set([root]),
		openDocumentPath: null,
	} as unknown as AgentToolContext;
});
afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

const readFile = async () =>
	JSON.parse(await fs.readFile(themeFilePath(root), "utf8"));

describe("set_theme / get_theme", () => {
	it("writes only accepted values, merges, and reports", async () => {
		const first = await SET_THEME_TOOL.execute(
			{
				light: { accent: "#2f6fed", "text.primary": "#eeeeee", nope: "#fff" },
				"font.body": "Wingdings",
			},
			ctx,
		);
		expect(first.isError).toBeFalsy();
		const sc = first.structuredContent as Record<string, { key: string }[]>;
		expect(sc.rejected?.map((r) => r.key)).toEqual(["light.nope", "font.body"]);
		expect(sc.adjusted?.map((a) => a.key)).toContain("light.text.primary");
		expect(await readFile()).toEqual({
			version: 1,
			light: { accent: "#2f6fed", "text.primary": "#eeeeee" },
		});

		await SET_THEME_TOOL.execute(
			{ "radius.md": 12, light: { accent: null } },
			ctx,
		);
		expect(await readFile()).toEqual({
			version: 1,
			light: { "text.primary": "#eeeeee" },
			"radius.md": 12,
		});

		const got = await GET_THEME_TOOL.execute({}, ctx);
		expect((got.structuredContent as { theme: unknown }).theme).toEqual(
			await readFile(),
		);
	});

	it("reset deletes the file", async () => {
		await SET_THEME_TOOL.execute({ "space.scale": 1.2 }, ctx);
		await SET_THEME_TOOL.execute({ reset: true }, ctx);
		await expect(fs.stat(themeFilePath(root))).rejects.toThrow();
	});

	it("recovers from a broken file and refuses ungranted workspaces", async () => {
		await fs.mkdir(path.dirname(themeFilePath(root)), { recursive: true });
		await fs.writeFile(themeFilePath(root), "{broken $(echo INJECTED)");
		await SET_THEME_TOOL.execute({ "font.code": "Lilex" }, ctx);
		expect(await readFile()).toEqual({ version: 1, "font.code": "Lilex" });
		const denied = await SET_THEME_TOOL.execute(
			{ workspace: os.tmpdir(), "font.code": "Lilex" },
			ctx,
		);
		expect(denied.isError).toBe(true);
	});
});
