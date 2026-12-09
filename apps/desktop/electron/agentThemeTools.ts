/**
 * Agent tools `get_theme` / `set_theme`: read and write the workspace theme
 * file (`.hubble/theme.json`). Input is untrusted: it is merged, validated by
 * `src/lib/workspaceTheme.ts`, and only accepted values are written. The app's
 * theme watcher picks the write up and restyles live.
 */
import {
	describeThemeReport,
	mergeThemePatch,
	normalizeTheme,
	type ThemeReport,
} from "../src/lib/workspaceTheme";
import {
	type AgentTool,
	type AgentToolResult,
	errorResult,
	textResult,
	untrustedBlock,
} from "./agentToolContract";
import { resolveViewsWorkspace } from "./agentViewTools";
import {
	deleteThemeFile,
	readThemeFileText,
	writeThemeFile,
} from "./workspaceThemeFile";

const WORKSPACE_PROPERTY = {
	type: "string",
	description:
		"Absolute path of the workspace to theme. Defaults to the only open workspace, or the one holding the note the human has open.",
} as const;

const colorSet = {
	type: "object",
	description:
		"Colours for this mode. Keys: accent, surface.canvas, surface.sidebar, surface.raised, surface.sunken, text.primary, text.muted, border.default. Values: #rrggbb, rgb(r g b) or oklch(L C H). null removes a key.",
} as const;

function reportPayload(report: ThemeReport) {
	return {
		applied: report.applied,
		adjusted: report.adjusted,
		rejected: report.rejected,
	};
}

async function run(build: () => Promise<AgentToolResult>) {
	try {
		return await build();
	} catch (error) {
		return errorResult(error instanceof Error ? error.message : String(error));
	}
}

/** Drops `null` (= delete) entries so they are not reported as invalid. */
function withoutNulls(patch: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(patch)) {
		if (value === null) continue;
		if (
			(key === "light" || key === "dark") &&
			typeof value === "object" &&
			!Array.isArray(value)
		) {
			out[key] = Object.fromEntries(
				Object.entries(value as Record<string, unknown>).filter(
					([, v]) => v !== null,
				),
			);
		} else out[key] = value;
	}
	return out;
}

/** Parsed current file object, or `{}` when missing/broken. */
async function currentFileObject(workspace: string): Promise<unknown> {
	const text = await readThemeFileText(workspace);
	if (text === null) return {};
	try {
		return JSON.parse(text);
	} catch {
		return {};
	}
}

export const GET_THEME_TOOL: AgentTool = {
	name: "get_theme",
	description:
		"Returns the workspace theme (`.hubble/theme.json`): the file's accepted values plus what is applied, adjusted for contrast, or rejected. Empty = app defaults.",
	inputSchema: {
		type: "object",
		properties: { workspace: WORKSPACE_PROPERTY },
		additionalProperties: false,
	},
	annotations: { readOnlyHint: true, untrustedContentHint: true },
	async execute(input, ctx) {
		return run(async () => {
			const workspace = resolveViewsWorkspace(input, ctx);
			const file = mergeThemePatch(await currentFileObject(workspace), {});
			const report = normalizeTheme(file);
			return textResult(
				`${untrustedBlock(JSON.stringify(file, null, 2))}\n${describeThemeReport(report)}`,
				{ workspace, theme: file, ...reportPayload(report) },
			);
		});
	},
};

export const SET_THEME_TOOL: AgentTool = {
	name: "set_theme",
	description:
		'Restyles the mdly app for a workspace by writing `.hubble/theme.json`; the open app updates within about a second. Pass a PARTIAL theme: it merges onto the current one (null removes a key). Keys: "light"/"dark" colour sets, "font.body" / "font.heading" / "font.code" (one of: Inter, Fraunces, Instrument Serif, Lilex, Geist Mono, Georgia, system, system-serif, system-rounded, system-mono), "space.scale" (0.75–1.5), "radius.md" (px, 0–24). `reset: true` deletes the file (app defaults). Invalid values are dropped (default kept); text colours too close to their background are darkened/lightened to meet WCAG AA. The result lists applied, adjusted and rejected keys.',
	inputSchema: {
		type: "object",
		properties: {
			workspace: WORKSPACE_PROPERTY,
			reset: {
				type: "boolean",
				description: "Delete the theme and return to app defaults.",
			},
			light: colorSet,
			dark: colorSet,
			"font.body": { type: ["string", "null"] },
			"font.heading": { type: ["string", "null"] },
			"font.code": { type: ["string", "null"] },
			"space.scale": { type: ["number", "null"] },
			"radius.md": { type: ["number", "null"] },
		},
		additionalProperties: true,
	},
	annotations: { readOnlyHint: false },
	async execute(input, ctx) {
		return run(async () => {
			const workspace = resolveViewsWorkspace(input, ctx);
			if (input.reset === true) {
				await deleteThemeFile(workspace);
				return textResult("Theme removed; app defaults in use.", {
					workspace,
					applied: [],
					adjusted: [],
					rejected: [],
				});
			}
			const { workspace: _w, reset: _r, ...patch } = input;
			// Report on the patch itself so unknown/invalid keys the agent sent are named.
			const patchReport = normalizeTheme({
				...withoutNulls(patch),
				version: 1,
			});
			const next = mergeThemePatch(await currentFileObject(workspace), patch);
			await writeThemeFile(workspace, next);
			const report = normalizeTheme(next);
			const rejected = patchReport.rejected;
			const result = { ...reportPayload(report), rejected };
			return textResult(describeThemeReport({ ...report, rejected }), {
				workspace,
				theme: next,
				...result,
			});
		});
	},
};

export const THEME_AGENT_TOOLS: AgentTool[] = [GET_THEME_TOOL, SET_THEME_TOOL];
