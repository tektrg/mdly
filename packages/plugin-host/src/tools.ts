import type { InstalledPlugin } from "./discover";
import { MAX_TOOLS_PER_PLUGIN, type ToolSpec } from "./manifest";

/** What a transport publishes for one plugin tool (no implementation attached). */
export interface PluginToolDescriptor {
	/** Public name: `<pluginId>__<toolName>`, mangled to `[A-Za-z0-9_]`. */
	name: string;
	pluginId: string;
	toolName: string;
	description: string;
	inputSchema: {
		type: "object";
		properties: Record<string, unknown>;
		required?: string[];
		additionalProperties?: boolean;
	};
	annotations: { readOnlyHint: true; untrustedContentHint: true };
}

export interface ToolCatalog {
	tools: PluginToolDescriptor[];
	/** Tools left out because a built-in or an earlier plugin already owns the name. */
	conflicts: Array<{ pluginId: string; name: string; reason: string }>;
}

export const PLUGIN_TOOL_PERMISSION = "files.read";

/** `<id>__<name>` with every character outside `[A-Za-z0-9_]` turned into `_`. */
export function publicToolName(pluginId: string, toolName: string): string {
	return `${pluginId}__${toolName}`.replace(/[^A-Za-z0-9_]/g, "_");
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/** MCP wants `{type:"object", properties}`; a manifest may omit either. */
export function normalizeInputSchema(
	schema: Record<string, unknown>,
): PluginToolDescriptor["inputSchema"] {
	const required = Array.isArray(schema.required)
		? schema.required.filter((r): r is string => typeof r === "string")
		: undefined;
	return {
		type: "object",
		properties: isObject(schema.properties) ? schema.properties : {},
		...(required && required.length > 0 ? { required } : {}),
		...(typeof schema.additionalProperties === "boolean"
			? { additionalProperties: schema.additionalProperties }
			: {}),
	};
}

/** A plugin may publish tools only while enabled for its CURRENT manifest and holding `files.read`. */
export function mayPublishTools(plugin: InstalledPlugin): boolean {
	return (
		plugin.enabled &&
		plugin.manifest !== undefined &&
		(plugin.manifest.permissions ?? []).includes(PLUGIN_TOOL_PERMISSION)
	);
}

/**
 * The tools the enabled plugins contribute, in plugin-id order. Built-in names
 * (`reserved`) always win, then the earlier plugin; a loser is reported in
 * `conflicts`, never published.
 */
export function buildToolCatalog(
	plugins: InstalledPlugin[],
	reserved: ReadonlySet<string>,
): ToolCatalog {
	const taken = new Set(reserved);
	const catalog: ToolCatalog = { tools: [], conflicts: [] };
	for (const plugin of [...plugins].sort((a, b) => a.id.localeCompare(b.id))) {
		if (!mayPublishTools(plugin)) continue;
		const specs: ToolSpec[] = (plugin.manifest?.contributes?.tools ?? []).slice(
			0,
			MAX_TOOLS_PER_PLUGIN,
		);
		for (const spec of specs) {
			const name = publicToolName(plugin.id, spec.name);
			if (taken.has(name)) {
				catalog.conflicts.push({
					pluginId: plugin.id,
					name,
					reason: reserved.has(name)
						? "a built-in tool has this name"
						: "another plugin already published this name",
				});
				continue;
			}
			taken.add(name);
			catalog.tools.push({
				name,
				pluginId: plugin.id,
				toolName: spec.name,
				description: `(plugin ${plugin.id}) ${spec.description}`,
				inputSchema: normalizeInputSchema(spec.inputSchema),
				annotations: { readOnlyHint: true, untrustedContentHint: true },
			});
		}
	}
	return catalog;
}
