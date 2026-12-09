import path from "node:path";
import {
	discoverPlugins,
	type InstalledPlugin,
	readInstalledPlugin,
} from "./discover";
import { disablePlugin, enablePlugin, readEnabled } from "./enabledStore";
import { resolveScreenIcon } from "./icon";
import type { ListSpec, RunSpec } from "./manifest";
import { type ConfigPaths, configPaths } from "./paths";
import {
	appendRunLog,
	type RunLogLine,
	readLastRuns,
	runLogLine,
} from "./runLog";
import {
	type RunResult,
	runCommand,
	TOOL_OUTPUT_CAP,
	TOOL_TIMEOUT_MS,
} from "./runner";
import { ScreenCache } from "./screenCache";
import {
	type ActionOutcome,
	parseActionOutput,
	parseScreenOutput,
	SCREEN_OUTPUT_CAP,
	type ScreenData,
	type ScreenEntry,
	screenEntries,
} from "./screens";
import { buildToolCatalog, mayPublishTools, type ToolCatalog } from "./tools";

export interface PluginHostOptions {
	/** `THEINDIE_APP` and the `app` of every run-log line. */
	app: string;
	env?: Record<string, string | undefined>;
	home?: string;
	now?: () => Date;
	/** Folder for the on-disk screen cache (e.g. under the app's userData); omitted = memory only. */
	screenCacheDir?: string;
	screenCacheMaxBytes?: number;
}

export type ToolOutcome =
	| { ok: true; value: unknown; text: string }
	| { ok: false; error: string };

export type ScreenOutcome =
	| { ok: true; data: ScreenData }
	| { ok: false; error: string };

export class PluginHost {
	readonly paths: ConfigPaths;
	private readonly app: string;
	private readonly now: () => Date;
	private readonly screenCache: ScreenCache;

	constructor(options: PluginHostOptions) {
		this.app = options.app;
		this.screenCache = new ScreenCache({
			dir: options.screenCacheDir,
			maxBytes: options.screenCacheMaxBytes,
		});
		this.paths = configPaths(options.env ?? process.env, options.home);
		this.now = options.now ?? (() => new Date());
	}

	list(): Promise<InstalledPlugin[]> {
		return discoverPlugins(this.paths.pluginsDir, this.paths.enabledFile);
	}

	/** A fresh read of one plugin from disk (consent and manifest bytes as they are NOW). */
	async get(id: string): Promise<InstalledPlugin | null> {
		if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return null;
		return readInstalledPlugin(
			this.paths.pluginsDir,
			id,
			await readEnabled(this.paths.enabledFile),
		);
	}

	/** Consent to the manifest as it is now, or withdraw it. Throws when the manifest is invalid. */
	async setEnabled(
		id: string,
		enabled: boolean,
	): Promise<InstalledPlugin | null> {
		const plugin = await this.get(id);
		if (!plugin) throw new Error(`No plugin "${id}" is installed.`);
		if (enabled) {
			if (!plugin.manifest || !plugin.sha256) {
				throw new Error(
					`Plugin "${id}" cannot be enabled: ${plugin.error ?? "invalid manifest"}.`,
				);
			}
			await enablePlugin(this.paths.enabledFile, id, plugin.sha256, this.now);
		} else {
			await disablePlugin(this.paths.enabledFile, id);
		}
		return this.get(id);
	}

	async toolCatalog(reserved: ReadonlySet<string>): Promise<ToolCatalog> {
		return buildToolCatalog(await this.list(), reserved);
	}

	/**
	 * Runs one plugin tool. Re-checks consent against the manifest bytes on
	 * disk at call time (a hash change since `tools/list` stops the call), and
	 * resolves the command from that fresh manifest.
	 */
	async callTool(
		pluginId: string,
		toolName: string,
		args: unknown,
	): Promise<ToolOutcome> {
		const plugin = await this.get(pluginId);
		if (!plugin || !mayPublishTools(plugin) || !plugin.manifest) {
			return { ok: false, error: `Plugin "${pluginId}" is not enabled.` };
		}
		const spec = plugin.manifest.contributes?.tools?.find(
			(t) => t.name === toolName,
		);
		if (!spec)
			return {
				ok: false,
				error: `Plugin "${pluginId}" has no tool "${toolName}".`,
			};
		const result = await this.run(plugin, `tool.${toolName}`, spec.run, {
			stdin: JSON.stringify(args ?? {}),
			timeoutMs: TOOL_TIMEOUT_MS,
			maxOutputBytes: TOOL_OUTPUT_CAP,
		});
		if (result.status !== "ok") {
			return { ok: false, error: describeFailure(plugin.id, result) };
		}
		const text = result.stdout.trim();
		try {
			return { ok: true, value: JSON.parse(text), text };
		} catch {
			return {
				ok: false,
				error: `Plugin "${plugin.id}" did not print valid JSON.`,
			};
		}
	}

	async screens(): Promise<ScreenEntry[]> {
		const plugins = await this.list();
		const byId = new Map(plugins.map((p) => [p.id, p]));
		return Promise.all(
			screenEntries(plugins).map(async (entry) => {
				const plugin = byId.get(entry.pluginId);
				return {
					...entry,
					icon: plugin ? await resolveScreenIcon(plugin, entry.screen) : null,
				};
			}),
		);
	}

	private async screenOf(pluginId: string, screenId: string) {
		const plugin = await this.get(pluginId);
		if (!plugin?.enabled || !plugin.manifest) return null;
		const screen = plugin.manifest.contributes?.sidebar?.find(
			(s) => s.id === screenId,
		);
		return screen ? { plugin, screen } : null;
	}

	/**
	 * The last good result of a screen level, without running the plugin
	 * (stale-while-revalidate: show this, then `runScreen` for fresh rows).
	 * Keyed by the manifest hash, so a plugin update never shows old rows.
	 */
	async peekScreen(
		pluginId: string,
		screenId: string,
		level: "list" | "open",
		rowId?: string,
	): Promise<ScreenData | null> {
		const found = await this.screenOf(pluginId, screenId);
		if (!found?.plugin.sha256) return null;
		return this.screenCache.peek({
			pluginId,
			manifestSha: found.plugin.sha256,
			screenId,
			level,
			rowId,
		});
	}

	/** `list` runs the screen's list command; `open` runs its drill-down with the row id on stdin. */
	async runScreen(
		pluginId: string,
		screenId: string,
		level: "list" | "open",
		rowId?: string,
	): Promise<ScreenOutcome> {
		const found = await this.screenOf(pluginId, screenId);
		if (!found)
			return {
				ok: false,
				error: `Screen ${pluginId}/${screenId} is not available.`,
			};
		const spec: ListSpec | undefined =
			level === "open" ? found.screen.open : found.screen.list;
		if (!spec) return { ok: false, error: "This screen has no drill-down." };
		const run = () =>
			this.runScreenSpec(found.plugin, screenId, level, spec, rowId);
		if (!found.plugin.sha256) return run();
		return this.screenCache.run(
			{ pluginId, manifestSha: found.plugin.sha256, screenId, level, rowId },
			run,
		);
	}

	private async runScreenSpec(
		plugin: InstalledPlugin,
		screenId: string,
		level: "list" | "open",
		spec: ListSpec,
		rowId?: string,
	): Promise<ScreenOutcome> {
		const pluginId = plugin.id;
		const found = { plugin };
		const result = await this.run(
			found.plugin,
			`screen.${screenId}.${level}`,
			spec.run,
			{
				stdin: JSON.stringify(level === "open" ? { id: rowId ?? "" } : {}),
				timeoutMs: (spec.timeoutSec ?? 30) * 1000,
				maxOutputBytes: SCREEN_OUTPUT_CAP,
			},
		);
		if (result.status !== "ok") {
			return { ok: false, error: describeFailure(pluginId, result) };
		}
		const parsed = parseScreenOutput(result.stdout);
		return parsed.ok
			? parsed
			: { ok: false, error: `Plugin "${pluginId}": ${parsed.error}.` };
	}

	async runAction(
		pluginId: string,
		screenId: string,
		level: "list" | "open",
		actionId: string,
		ids: string[],
		openId?: string,
	): Promise<ActionOutcome> {
		const found = await this.screenOf(pluginId, screenId);
		const spec = level === "open" ? found?.screen.open : found?.screen.list;
		const action = spec?.actions?.find((a) => a.id === actionId);
		if (!found || !action)
			return { ok: false, message: "That action is not available." };
		const result = await this.run(
			found.plugin,
			`action.${actionId}`,
			action.run,
			{
				stdin: JSON.stringify({
					action: actionId,
					ids,
					...(level === "open" ? { open: openId ?? "" } : {}),
				}),
				timeoutMs: (action.timeoutSec ?? 30) * 1000,
				maxOutputBytes: TOOL_OUTPUT_CAP,
			},
		);
		if (result.status !== "ok") {
			return { ok: false, message: describeFailure(pluginId, result) };
		}
		// The action may have changed what the screen shows: drop its cached rows.
		await this.screenCache.invalidate(pluginId, screenId);
		return parseActionOutput(result.stdout);
	}

	lastRuns(): Promise<Record<string, RunLogLine>> {
		return readLastRuns(this.paths.runLog, this.app);
	}

	private async run(
		plugin: InstalledPlugin,
		event: string,
		run: RunSpec,
		opts: { stdin: string; timeoutMs: number; maxOutputBytes: number },
	): Promise<RunResult> {
		const result = await runCommand({
			folder: plugin.folder,
			run,
			stdin: opts.stdin,
			timeoutMs: opts.timeoutMs,
			maxOutputBytes: opts.maxOutputBytes,
			env: {
				THEINDIE_PLUGIN_DIR: plugin.folder,
				THEINDIE_APP: this.app,
				THEINDIE_PLUGIN_SETTINGS: path.join(plugin.folder, "settings.json"),
				THEINDIE_CONFIG_DIR: this.paths.root,
			},
		});
		await appendRunLog(
			this.paths.runLog,
			runLogLine(this.app, plugin.id, event, result, this.now()),
		);
		return result;
	}
}

function describeFailure(pluginId: string, result: RunResult): string {
	const why = result.error ?? "failed";
	return `Plugin "${pluginId}" ${result.status === "timeout" ? why : `failed: ${why}`}.`;
}
