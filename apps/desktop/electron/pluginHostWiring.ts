/**
 * mdly's side of the theindie plugin spec. `@mdly/plugin-host` does the real
 * work (manifest, consent, running commands); this file only adapts it to
 * mdly's seams:
 *
 * - plugin tools are republished through the SAME tool table every transport
 *   reads (`getAgentTools`), so `mcpServer.ts`, the WebMCP bridge and
 *   `mdly mcp` need no plugin-specific code;
 * - where the first-party plugins ship from (`resolveFirstPartyPluginsDir`).
 *
 * No Electron imports, so all of it is testable headless.
 */
import fs from "node:fs";
import path from "node:path";
import type { PluginHost, PluginToolDescriptor } from "@mdly/plugin-host";
import {
	type AgentTool,
	errorResult,
	textResult,
	untrustedBlock,
} from "./agentToolContract";

export const PLUGIN_APP_NAME = "mdly";

const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/** One plugin tool as an `AgentTool`: the call re-checks consent on disk and runs the plugin. */
export function pluginAgentTool(
	host: PluginHost,
	descriptor: PluginToolDescriptor,
): AgentTool {
	return {
		name: descriptor.name,
		description: descriptor.description,
		inputSchema: descriptor.inputSchema,
		annotations: descriptor.annotations,
		async execute(input) {
			const outcome = await host.callTool(
				descriptor.pluginId,
				descriptor.toolName,
				input,
			);
			if (outcome.ok === false) return errorResult(outcome.error);
			return textResult(
				untrustedBlock(outcome.text),
				isRecord(outcome.value) ? outcome.value : { result: outcome.value },
			);
		},
	};
}

/**
 * The full tool table: built-in tools first (they always win a name), then
 * the enabled plugins' tools. A plugin host that fails never costs the
 * built-in tools.
 */
export function createAgentToolSource(
	host: PluginHost,
	builtins: readonly AgentTool[],
): () => Promise<AgentTool[]> {
	const reserved = new Set(builtins.map((tool) => tool.name));
	return async () => {
		try {
			const catalog = await host.toolCatalog(reserved);
			return [
				...builtins,
				...catalog.tools.map((tool) => pluginAgentTool(host, tool)),
			];
		} catch (error) {
			console.error("[plugins] tool discovery failed", error);
			return [...builtins];
		}
	};
}

export interface FirstPartyDirInput {
	packaged: boolean;
	resourcesPath: string;
	appPath: string;
	env: Record<string, string | undefined>;
	exists?: (p: string) => boolean;
}

/**
 * Where the first-party plugins come from: `MDLY_FIRST_PARTY_PLUGINS`, else
 * the packaged app's `Resources/plugins`, else (dev) the IndieLibKit checkout,
 * their one home. `null` = nothing to install.
 */
export function resolveFirstPartyPluginsDir(
	input: FirstPartyDirInput,
): string | null {
	const exists = input.exists ?? ((p: string) => fs.existsSync(p));
	const candidates = [
		input.env.MDLY_FIRST_PARTY_PLUGINS,
		input.packaged ? path.join(input.resourcesPath, "plugins") : undefined,
		// apps/desktop -> ~/01_Project/IndieLibKit/plugins
		input.packaged
			? undefined
			: path.resolve(input.appPath, "../../../../IndieLibKit/plugins"),
	];
	for (const candidate of candidates) {
		if (candidate && exists(candidate)) return candidate;
	}
	return null;
}
