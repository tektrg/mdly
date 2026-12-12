/**
 * Plugin-authoring tools for agents:
 * - `plugin_guide`: the rules in `IndieLibKit/spec/plugins/AUTHORING.md` (one
 *   home, shared with File Views). Packaged apps read the copy that
 *   `scripts/stage-first-party-plugins.mjs` stages into `Resources/plugins`;
 *   dev reads the IndieLibKit checkout. Never hand-copied.
 * - `check_plugin`: lint + timed dry run (`pluginCheck.ts`). Never enables.
 *   Only folders inside a granted workspace or the theindie plugins folder.
 */
import fs from "node:fs";
import path from "node:path";
import { configPaths } from "@mdly/plugin-host";
import {
	type AgentTool,
	errorResult,
	textResult,
	untrustedBlock,
} from "./agentToolContract";
import { checkPlugin, formatCheckReport } from "./pluginCheck";

const GUIDE_REL = path.join("IndieLibKit", "spec", "plugins", "AUTHORING.md");

/** Candidate guide files, first existing wins: env override, packaged copy, then any ancestor's IndieLibKit checkout. */
export function pluginGuideCandidates(
	env: Record<string, string | undefined> = process.env,
	resourcesPath: string | undefined = process.resourcesPath,
	from: string = __dirname,
): string[] {
	const out: string[] = [];
	if (env.MDLY_PLUGIN_GUIDE) out.push(env.MDLY_PLUGIN_GUIDE);
	if (resourcesPath)
		out.push(path.join(resourcesPath, "plugins", "AUTHORING.md"));
	let dir = path.resolve(from);
	for (;;) {
		out.push(path.join(dir, GUIDE_REL));
		const up = path.dirname(dir);
		if (up === dir) break;
		dir = up;
	}
	return out;
}

export function readPluginGuide(
	candidates = pluginGuideCandidates(),
): string | null {
	for (const file of candidates) {
		try {
			return fs.readFileSync(file, "utf8");
		} catch {
			// next
		}
	}
	return null;
}

const inside = (root: string, target: string) => {
	const rel = path.relative(root, target);
	return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

const real = (p: string) => {
	try {
		return fs.realpathSync(p);
	} catch {
		return null;
	}
};

/** The real folder when it lies inside an allowed root (also through symlinks), else an error. */
export function resolveCheckFolder(
	input: string,
	grantedRoots: Iterable<string>,
	pluginsDir: string = configPaths().pluginsDir,
): { ok: true; folder: string } | { ok: false; error: string } {
	if (!path.isAbsolute(input)) {
		return { ok: false, error: '"path" must be an absolute folder path.' };
	}
	const target = real(input);
	if (!target || !fs.statSync(target).isDirectory()) {
		return { ok: false, error: `"${input}" is not a folder.` };
	}
	for (const root of [...grantedRoots, pluginsDir]) {
		const r = real(root);
		if (r && inside(r, target)) return { ok: true, folder: target };
	}
	return {
		ok: false,
		error: `"${input}" is outside every granted workspace and ${pluginsDir}. Put the plugin in an open workspace or the plugins folder.`,
	};
}

export const PLUGIN_GUIDE_TOOL: AgentTool = {
	name: "plugin_guide",
	description:
		"Best practices for writing a theindie plugin (mdly / File Views): manifest, argv/no shell, node launcher, stdin/stdout JSON, fast small lists (<300 ms warm, <500 KB), caching, permissions, consent, actions, tools, settings, icons, dev install. Read before building or changing a plugin; then call check_plugin.",
	inputSchema: { type: "object", properties: {}, additionalProperties: false },
	// The text is a file read from disk (env override, bundle, or any ancestor
	// IndieLibKit checkout), so it is flagged like every other read tool. It is
	// not wrapped in an untrusted block: it is first-party guidance, and the
	// block's "written by workspace users" note would be wrong.
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	execute: async () => {
		const guide = readPluginGuide();
		if (!guide) {
			return errorResult(
				"The plugin guide is not bundled in this build (IndieLibKit/spec/plugins/AUTHORING.md not found).",
			);
		}
		return textResult(guide);
	},
};

export const CHECK_PLUGIN_TOOL: AgentTool = {
	name: "check_plugin",
	description:
		"Checks a plugin folder (with plugin.json) the way mdly will run it: manifest validation, permissions, run commands (no shell, executable, launcher), icons, then a timed cold + warm dry run of each sidebar list (and one open) with the host's runner, timeouts and caps in a temp config. Returns errors, warnings, timings and sizes. Never enables or approves the plugin; does not run actions, hooks or tools. path: absolute folder inside a granted workspace or ~/.config/theindie/plugins.",
	inputSchema: {
		type: "object",
		properties: {
			path: {
				type: "string",
				description: "Absolute path of the plugin folder.",
			},
			run: {
				type: "boolean",
				description: "Dry-run the sidebar lists (default true).",
			},
		},
		required: ["path"],
		additionalProperties: false,
	},
	annotations: { untrustedContentHint: true },
	execute: async (input, ctx) => {
		if (typeof input.path !== "string" || input.path.length === 0) {
			return errorResult('"path" must be a string.');
		}
		const where = resolveCheckFolder(input.path, ctx.grantedRoots);
		if (where.ok === false) return errorResult(where.error);
		const report = await checkPlugin(where.folder, {
			run: input.run !== false,
		});
		// Plugin output (stderr, errors) is author content: fence it.
		return textResult(untrustedBlock(formatCheckReport(report)), {
			...report,
		});
	},
};

export const PLUGIN_AGENT_TOOLS: AgentTool[] = [
	PLUGIN_GUIDE_TOOL,
	CHECK_PLUGIN_TOOL,
];
