import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PluginHost } from "@mdly/plugin-host";
import { describe, expect, it } from "vitest";
import type { AgentTool } from "./agentToolContract";
import { startAgentMcpServer } from "./mcpServer";
import {
	createAgentToolSource,
	resolveFirstPartyPluginsDir,
} from "./pluginHostWiring";

function sandbox() {
	const root = fs.realpathSync(
		fs.mkdtempSync(path.join(os.tmpdir(), "mdly-plug-")),
	);
	const host = new PluginHost({
		app: "mdly",
		env: { THEINDIE_CONFIG_DIR: root },
		home: root,
	});
	const install = (id: string, tools: string[]) => {
		const dir = path.join(root, "plugins", id);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(
			path.join(dir, "plugin.json"),
			JSON.stringify({
				id,
				version: 1,
				permissions: ["files.read"],
				contributes: {
					tools: tools.map((name) => ({
						name,
						description: `d ${name}`,
						inputSchema: {
							type: "object",
							properties: { q: { type: "string" } },
						},
						run: "./t.sh",
					})),
				},
			}),
		);
		fs.writeFileSync(
			path.join(dir, "t.sh"),
			'#!/bin/sh\nprintf \'{"echo":%s}\' "$(cat)"\n',
			{
				mode: 0o755,
			},
		);
	};
	return { root, host, install };
}

const builtin = (name: string): AgentTool => ({
	name,
	description: "built-in",
	inputSchema: { type: "object", properties: {} },
	annotations: { readOnlyHint: true },
	execute: async () => ({ content: [{ type: "text", text: "builtin" }] }),
});

describe("createAgentToolSource", () => {
	it("adds enabled plugin tools after the built-ins and lets built-in names win", async () => {
		const s = sandbox();
		s.install("demo", ["one", "list_threads"]);
		await s.host.setEnabled("demo", true);
		const source = createAgentToolSource(s.host, [
			builtin("list_threads"),
			builtin("demo__list_threads"),
		]);
		const tools = await source();
		expect(tools.map((t) => t.name)).toEqual([
			"list_threads",
			"demo__list_threads",
			"demo__one",
		]);
		expect(tools[2]?.annotations).toEqual({
			readOnlyHint: true,
			untrustedContentHint: true,
		});
		expect(tools[2]?.description).toBe("(plugin demo) d one");
	});

	it("wraps the answer as untrusted content with structured data", async () => {
		const s = sandbox();
		s.install("demo", ["one"]);
		await s.host.setEnabled("demo", true);
		const tool = (await createAgentToolSource(s.host, [])()).find(
			(t) => t.name === "demo__one",
		);
		const result = await tool?.execute({ q: "$(echo INJECTED)" }, {} as never);
		expect(result?.isError).toBeUndefined();
		expect(result?.content[0]?.text).toContain("<untrusted-content");
		expect(result?.structuredContent).toEqual({
			echo: { q: "$(echo INJECTED)" },
		});
	});

	it("returns an error result, not a throw, when the plugin is gone", async () => {
		const s = sandbox();
		s.install("demo", ["one"]);
		await s.host.setEnabled("demo", true);
		const tool = (await createAgentToolSource(s.host, [])()).find(
			(t) => t.name === "demo__one",
		);
		fs.rmSync(path.join(s.root, "plugins", "demo"), { recursive: true });
		expect((await tool?.execute({}, {} as never))?.isError).toBe(true);
	});

	it("flows through the MCP server: a plugin enabled later appears without a restart", async () => {
		const s = sandbox();
		s.install("demo", ["one"]);
		const server = await startAgentMcpServer({
			tools: createAgentToolSource(s.host, [builtin("list_threads")]),
			getContext: () => ({}) as never,
			token: "t",
			appVersion: "0",
			port: 0,
		});
		const rpc = async (method: string, params: unknown = {}) => {
			const res = await fetch(server.url, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					accept: "application/json, text/event-stream",
					authorization: "Bearer t",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
			});
			return (await res.json()) as {
				result: {
					tools?: Array<{ name: string }>;
					isError?: boolean;
					content?: Array<{ text: string }>;
				};
			};
		};
		try {
			expect(
				(await rpc("tools/list")).result.tools?.map((t) => t.name),
			).toEqual(["list_threads"]);
			await s.host.setEnabled("demo", true);
			expect(
				(await rpc("tools/list")).result.tools?.map((t) => t.name),
			).toEqual(["list_threads", "demo__one"]);
			const call = await rpc("tools/call", {
				name: "demo__one",
				arguments: { q: "x" },
			});
			expect(call.result.isError).toBeFalsy();
			expect(call.result.content?.[0]?.text).toContain('"echo"');
			await s.host.setEnabled("demo", false);
			expect(
				(await rpc("tools/call", { name: "demo__one", arguments: {} })).result
					.isError,
			).toBe(true);
		} finally {
			await server.stop();
		}
	});
});

describe("resolveFirstPartyPluginsDir", () => {
	const base = {
		resourcesPath: "/App/Contents/Resources",
		appPath: "/r/markdown-lite-mac/hubble-source/apps/desktop",
		env: {},
	};
	it("prefers the env override, then Resources/plugins when packaged", () => {
		const exists = () => true;
		expect(
			resolveFirstPartyPluginsDir({
				...base,
				packaged: true,
				env: { MDLY_FIRST_PARTY_PLUGINS: "/x" },
				exists,
			}),
		).toBe("/x");
		expect(
			resolveFirstPartyPluginsDir({ ...base, packaged: true, exists }),
		).toBe("/App/Contents/Resources/plugins");
	});
	it("in dev reads the IndieLibKit checkout beside markdown-lite-mac", () => {
		expect(
			resolveFirstPartyPluginsDir({
				...base,
				packaged: false,
				exists: () => true,
			}),
		).toBe("/r/IndieLibKit/plugins");
		expect(
			resolveFirstPartyPluginsDir({
				...base,
				packaged: false,
				exists: () => false,
			}),
		).toBeNull();
	});
});
