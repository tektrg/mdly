/**
 * `check_plugin`'s engine: lints a plugin folder the way mdly's host will
 * treat it, then dry-runs every sidebar `list` (and one `open`) with the
 * host's own runner (argv, no shell, same timeouts and output caps) and
 * reports timings and payload sizes against `IndieLibKit/spec/plugins/AUTHORING.md`.
 *
 * Never enables or approves anything and never touches the real config: runs
 * get a throwaway `THEINDIE_CONFIG_DIR` and a temp copy of `settings.json`,
 * so the plugin's own cache (kept beside its settings) starts cold. Actions,
 * hooks and tools are NOT run (they may have side effects or need arguments).
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
	type ListSpec,
	type PluginManifest,
	parseManifest,
	parseScreenOutput,
	type RunSpec,
	resolveIcon,
	resolveRun,
	runCommand,
	SCREEN_OUTPUT_CAP,
	svgRefusal,
} from "@mdly/plugin-host";

export type FindingLevel = "error" | "warning" | "info";

export interface CheckFinding {
	level: FindingLevel;
	/** Manifest path or run name, e.g. `contributes.sidebar[0].list.run`. */
	where: string;
	message: string;
}

export interface CheckRun {
	/** `<screenId>.list` or `<screenId>.open`. */
	name: string;
	/** `cold` = first run on an empty cache; `warm` = right after. */
	pass: "cold" | "warm";
	status: "ok" | "failed" | "timeout";
	durationMs: number;
	bytes: number;
	rows?: number;
	error?: string;
}

export interface PluginCheckReport {
	ok: boolean;
	folder: string;
	pluginId?: string;
	manifestSha256?: string;
	errors: number;
	warnings: number;
	findings: CheckFinding[];
	runs: CheckRun[];
}

/** Thresholds from AUTHORING.md §4 (measured 2026-12-09). */
export const LIMITS = {
	warmTargetMs: 300,
	listMaxMs: 1000,
	payloadWarnBytes: 500_000,
	payloadTargetBytes: 100_000,
	detailWarnBytes: 100_000,
	detailMaxChars: 20_000,
} as const;

const SPEC_ONLY_HINTS: Array<[RegExp, string]> = [
	[/unknown key "priority"/, "column `priority`"],
	[/unknown key "progress"/, "action `progress`"],
	[/unknown key "editors"/, "`contributes.editors`"],
	[/selection: "none"/, 'selection "none"'],
	[/files\.(trash_folders|edit)/, "that permission"],
];

const SHELLS = /^(\/(usr\/)?bin\/)?(sh|bash|zsh|dash|fish)$/;
const kb = (n: number) => `${Math.round(n / 1000)} KB`;
const secs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

interface Ctx {
	folder: string;
	findings: CheckFinding[];
}

const add = (
	c: Ctx,
	level: FindingLevel,
	where: string,
	message: string,
): void => {
	c.findings.push({ level, where, message });
};

async function isExecutable(file: string): Promise<boolean> {
	try {
		await fs.access(file, fs.constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

async function lintRun(c: Ctx, where: string, run: RunSpec): Promise<void> {
	const argv = typeof run === "string" ? [run] : run;
	const first = argv[0] ?? "";
	if (typeof run === "string" && /\s/.test(run)) {
		add(
			c,
			"error",
			where,
			`"${run}" is one executable name, not a command line (no shell). Use an argv array, e.g. ["./run.sh", "main.mjs", "list"].`,
		);
		return;
	}
	if (SHELLS.test(first) && argv.includes("-c")) {
		add(
			c,
			"error",
			where,
			"runs through a shell (-c). Plugins must not use a shell: point run at a script with an argv array.",
		);
	}
	if (/^(\/\S+\/)?(node|bun|deno|python3?)$/.test(first)) {
		add(
			c,
			"warning",
			where,
			`starts "${first}" from PATH; a GUI app often has a bare PATH. Ship a launcher (run.sh) that finds the runtime (AUTHORING.md §2).`,
		);
	}
	const resolved = resolveRun(c.folder, run);
	if (resolved.ok === false) {
		add(c, "error", where, resolved.error);
		return;
	}
	if (first.startsWith("./") && !(await isExecutable(resolved.command))) {
		add(c, "error", where, `"${first}" is not executable (chmod +x).`);
	}
}

async function lintIcon(
	c: Ctx,
	where: string,
	ref: string | undefined,
	style: PluginManifest["iconStyle"],
): Promise<void> {
	if (!ref) return;
	if (!ref.startsWith("./")) {
		add(
			c,
			"info",
			where,
			`"${ref}" is a symbol name; mdly does not draw symbols (shows the generic icon). Ship ./icon.svg (ADR 0011).`,
		);
		return;
	}
	if (await resolveIcon(c.folder, ref, style)) return;
	let why = "missing, outside the folder, too large or not a real PNG";
	if (ref.toLowerCase().endsWith(".svg")) {
		try {
			const text = await fs.readFile(path.join(c.folder, ref), "utf8");
			const refusal = svgRefusal(text);
			if (refusal) why = `SVG refused: ${refusal}`;
			else if (Buffer.byteLength(text) > 64 * 1024) why = "SVG over 64 KB";
		} catch {
			why = "file not found";
		}
	}
	add(
		c,
		"warning",
		where,
		`icon "${ref}" will show as the generic icon (${why}).`,
	);
}

function lintPermissions(c: Ctx, m: PluginManifest): void {
	const perms = m.permissions ?? [];
	if (new Set(perms).size !== perms.length) {
		add(c, "warning", "permissions", "lists a permission twice.");
	}
	const tools = m.contributes?.tools ?? [];
	if (tools.length > 0 && !perms.includes("files.read")) {
		add(
			c,
			"error",
			"permissions",
			'has tools but no "files.read": mdly will not publish them to agents.',
		);
	}
	const writes = perms.filter((p) => p !== "files.read");
	const hasActions = (m.contributes?.sidebar ?? []).some(
		(s) => (s.list.actions?.length ?? 0) + (s.open?.actions?.length ?? 0) > 0,
	);
	if (writes.length > 0 && !hasActions && !m.hooks) {
		add(
			c,
			"warning",
			"permissions",
			`asks for ${writes.join(", ")} but has no actions or hooks that could use it. Ask for the least (AUTHORING.md §5).`,
		);
	}
}

function lintSettings(c: Ctx, m: PluginManifest): void {
	const schema = m.settings?.schema;
	if (!schema) return;
	if (
		schema.type !== "object" ||
		typeof schema.properties !== "object" ||
		schema.properties === null
	) {
		add(
			c,
			"warning",
			"settings.schema",
			'should be {"type":"object","properties":{…}} so the host can render a form.',
		);
	}
}

function lintTools(c: Ctx, m: PluginManifest): void {
	for (const [i, t] of (m.contributes?.tools ?? []).entries()) {
		const where = `contributes.tools[${i}]`;
		if (t.inputSchema.type !== undefined && t.inputSchema.type !== "object") {
			add(
				c,
				"warning",
				`${where}.inputSchema`,
				'should be type "object"; agents only see properties/required/additionalProperties.',
			);
		}
		if (t.description.length < 20) {
			add(
				c,
				"warning",
				`${where}.description`,
				"is very short; say what it returns and when to call it.",
			);
		}
	}
}

/** Runs one screen command the way `PluginHost.runScreen` does, in a sandbox env. */
async function dryRun(
	folder: string,
	spec: ListSpec,
	stdin: unknown,
	env: Record<string, string>,
) {
	const result = await runCommand({
		folder,
		run: spec.run,
		stdin: JSON.stringify(stdin),
		timeoutMs: (spec.timeoutSec ?? 30) * 1000,
		maxOutputBytes: SCREEN_OUTPUT_CAP,
		env,
	});
	const bytes = Buffer.byteLength(result.stdout);
	if (result.status !== "ok") return { result, bytes, parsed: null };
	return { result, bytes, parsed: parseScreenOutput(result.stdout) };
}

function rowDetailBytes(stdout: string): {
	total: number;
	longest: number;
} {
	try {
		const json = JSON.parse(stdout) as { rows?: Array<{ detail?: unknown }> };
		let total = 0;
		let longest = 0;
		for (const row of json.rows ?? []) {
			if (typeof row?.detail === "string") {
				total += Buffer.byteLength(row.detail);
				longest = Math.max(longest, row.detail.length);
			}
		}
		return { total, longest };
	} catch {
		return { total: 0, longest: 0 };
	}
}

async function runScreens(
	c: Ctx,
	m: PluginManifest,
	runs: CheckRun[],
): Promise<void> {
	const sidebar = m.contributes?.sidebar ?? [];
	if (sidebar.length === 0) return;
	const sandbox = await fs.mkdtemp(
		path.join(os.tmpdir(), "mdly-plugin-check-"),
	);
	try {
		const settings = path.join(sandbox, "settings.json");
		try {
			await fs.copyFile(path.join(c.folder, "settings.json"), settings);
		} catch {
			// no settings yet: the plugin must cope (AUTHORING.md §9)
		}
		const env = {
			THEINDIE_PLUGIN_DIR: c.folder,
			THEINDIE_APP: "mdly",
			THEINDIE_PLUGIN_SETTINGS: settings,
			THEINDIE_CONFIG_DIR: sandbox,
		};
		for (const [i, screen] of sidebar.entries()) {
			const where = `contributes.sidebar[${i}]`;
			const name = `${screen.id}.list`;
			let firstRowId: string | undefined;
			for (const pass of ["cold", "warm"] as const) {
				const { result, bytes, parsed } = await dryRun(
					c.folder,
					screen.list,
					{},
					env,
				);
				const run: CheckRun = {
					name,
					pass,
					status: result.status,
					durationMs: result.durationMs,
					bytes,
				};
				if (result.status !== "ok") {
					run.error = result.error ?? "failed";
					runs.push(run);
					const tail = result.stderrTail.trim().slice(-400);
					add(
						c,
						"error",
						`${where}.list`,
						`${pass} run ${result.status}: ${run.error}${tail ? ` (stderr: ${tail})` : ""}`,
					);
					break;
				}
				if (parsed && parsed.ok === false) {
					run.status = "failed";
					run.error = parsed.error;
					runs.push(run);
					add(c, "error", `${where}.list`, `output: ${parsed.error}.`);
					break;
				}
				run.rows = parsed?.ok ? parsed.data.rows.length : 0;
				runs.push(run);
				if (pass === "warm") {
					if (result.durationMs > LIMITS.listMaxMs) {
						add(
							c,
							"warning",
							`${where}.list`,
							`warm run took ${secs(result.durationMs)}; target < ${LIMITS.warmTargetMs} ms. The list re-runs every time the screen opens: cache by path+mtime (AUTHORING.md §4).`,
						);
					} else if (result.durationMs > LIMITS.warmTargetMs) {
						add(
							c,
							"info",
							`${where}.list`,
							`warm run took ${secs(result.durationMs)}; target < ${LIMITS.warmTargetMs} ms.`,
						);
					}
					continue;
				}
				// Cold-run-only checks: the output does not change between passes.
				if (result.durationMs > LIMITS.listMaxMs) {
					add(
						c,
						"warning",
						`${where}.list`,
						`cold run took ${secs(result.durationMs)}; target < 1 s. Move full scans to an action or schedule.tick hook.`,
					);
				}
				if (bytes > LIMITS.payloadWarnBytes) {
					add(
						c,
						"warning",
						`${where}.list`,
						`prints ${kb(bytes)}; keep lists < 500 KB (ideally < 100 KB): only column fields, heavy text in the open level.`,
					);
				} else if (bytes > LIMITS.payloadTargetBytes) {
					add(
						c,
						"info",
						`${where}.list`,
						`prints ${kb(bytes)}; ideally < 100 KB.`,
					);
				}
				const detail = rowDetailBytes(result.stdout);
				if (detail.longest > LIMITS.detailMaxChars) {
					add(
						c,
						"warning",
						`${where}.list`,
						`a row's detail has ${detail.longest} chars; the host cuts it at ${LIMITS.detailMaxChars}.`,
					);
				}
				if (detail.total > LIMITS.detailWarnBytes) {
					add(
						c,
						"warning",
						`${where}.list`,
						screen.open
							? `rows carry ${kb(detail.total)} of detail; move it to the open level.`
							: `rows carry ${kb(detail.total)} of detail and there is no open level; add "open" and print detail there.`,
					);
				}
				if (parsed?.ok) {
					const rows = parsed.data.rows;
					firstRowId = rows[0]?.id;
					const ids = new Set(rows.map((r) => r.id));
					if (ids.size !== rows.length) {
						add(c, "warning", `${where}.list`, "row ids are not unique.");
					}
					const keys = screen.list.columns.map((col) => col.key);
					const missing = keys.filter(
						(k) => rows.length > 0 && !rows.some((r) => k in r),
					);
					if (missing.length > 0) {
						add(
							c,
							"warning",
							`${where}.list`,
							`no row has column ${missing.map((k) => `"${k}"`).join(", ")}.`,
						);
					}
				}
			}
			if (screen.open && firstRowId !== undefined) {
				const { result, bytes, parsed } = await dryRun(
					c.folder,
					screen.open,
					{ id: firstRowId },
					env,
				);
				const run: CheckRun = {
					name: `${screen.id}.open`,
					pass: "cold",
					status: result.status,
					durationMs: result.durationMs,
					bytes,
				};
				if (result.status !== "ok") run.error = result.error ?? "failed";
				else if (parsed && parsed.ok === false) {
					run.status = "failed";
					run.error = parsed.error;
				} else if (parsed?.ok) run.rows = parsed.data.rows.length;
				runs.push(run);
				if (run.error) {
					add(
						c,
						"error",
						`${where}.open`,
						`run for row "${firstRowId}": ${run.error}`,
					);
				} else if (result.durationMs > LIMITS.listMaxMs) {
					add(
						c,
						"warning",
						`${where}.open`,
						`took ${secs(result.durationMs)} for one row; target < 1 s.`,
					);
				}
			}
		}
	} finally {
		await fs.rm(sandbox, { recursive: true, force: true });
	}
}

/** Lints + dry-runs the plugin at `folder` (absolute). Never throws for plugin faults. */
export async function checkPlugin(
	folder: string,
	options: { run?: boolean } = {},
): Promise<PluginCheckReport> {
	const c: Ctx = { folder, findings: [] };
	const runs: CheckRun[] = [];
	const report = (
		extra: Partial<PluginCheckReport> = {},
	): PluginCheckReport => {
		const errors = c.findings.filter((f) => f.level === "error").length;
		const warnings = c.findings.filter((f) => f.level === "warning").length;
		return {
			ok: errors === 0,
			folder,
			...extra,
			errors,
			warnings,
			findings: c.findings,
			runs,
		};
	};

	let bytes: Buffer;
	try {
		bytes = await fs.readFile(path.join(folder, "plugin.json"));
	} catch {
		add(c, "error", "plugin.json", "not found in this folder.");
		return report();
	}
	const parsed = parseManifest(bytes);
	if (parsed.ok === false) {
		const hint = SPEC_ONLY_HINTS.find(([re]) => re.test(parsed.error));
		add(
			c,
			"error",
			"plugin.json",
			`mdly rejects this manifest: ${parsed.error}${hint ? ` (${hint[1]} is in the spec, but mdly does not accept it yet)` : ""}.`,
		);
		return report({ manifestSha256: parsed.sha256 });
	}
	const m = parsed.manifest;
	if (path.basename(folder) !== m.id) {
		add(
			c,
			"warning",
			"id",
			`folder is "${path.basename(folder)}" but id is "${m.id}"; installed under ~/.config/theindie/plugins it must be named "${m.id}" or it is ignored.`,
		);
	}
	if (!m.name) add(c, "info", "name", "no display name; the id is shown.");

	const runSpecs: Array<[string, RunSpec]> = [];
	for (const [name, h] of Object.entries(m.hooks ?? {})) {
		if (h.run) runSpecs.push([`hooks.${name}.run`, h.run]);
	}
	for (const [i, s] of (m.contributes?.sidebar ?? []).entries()) {
		const at = `contributes.sidebar[${i}]`;
		for (const level of ["list", "open"] as const) {
			const spec = s[level];
			if (!spec) continue;
			runSpecs.push([`${at}.${level}.run`, spec.run]);
			for (const [j, a] of (spec.actions ?? []).entries()) {
				runSpecs.push([`${at}.${level}.actions[${j}].run`, a.run]);
				if (a.destructive && !a.confirm) {
					add(
						c,
						"warning",
						`${at}.${level}.actions[${j}]`,
						"is destructive but has no confirm text.",
					);
				}
			}
		}
	}
	for (const [i, t] of (m.contributes?.tools ?? []).entries()) {
		runSpecs.push([`contributes.tools[${i}].run`, t.run]);
	}
	for (const [where, run] of runSpecs) await lintRun(c, where, run);

	lintPermissions(c, m);
	lintSettings(c, m);
	lintTools(c, m);
	await lintIcon(c, "icon", m.icon, m.iconStyle);
	await lintIcon(c, "iconDark", m.iconDark, m.iconStyle);
	for (const [i, s] of (m.contributes?.sidebar ?? []).entries()) {
		// A symbol-only screen icon yields to the plugin's image icon (resolveScreenIcon).
		const symbolOnly = s.icon !== undefined && !s.icon.startsWith("./");
		if (!(symbolOnly && m.icon?.startsWith("./")))
			await lintIcon(c, `contributes.sidebar[${i}].icon`, s.icon, s.iconStyle);
		await lintIcon(
			c,
			`contributes.sidebar[${i}].iconDark`,
			s.iconDark,
			s.iconStyle,
		);
	}
	if (!m.icon) {
		add(c, "info", "icon", "no plugin icon; the generic one is shown.");
	}

	const runnable = !c.findings.some(
		(f) => f.level === "error" && f.where.includes("sidebar"),
	);
	if (options.run !== false && runnable) await runScreens(c, m, runs);
	return report({ pluginId: m.id, manifestSha256: parsed.sha256 });
}

/** Plain-text summary for the MCP answer. */
export function formatCheckReport(r: PluginCheckReport): string {
	const lines = [
		`${r.ok ? "PASS" : "FAIL"} ${r.pluginId ?? path.basename(r.folder)}: ${r.errors} error(s), ${r.warnings} warning(s).`,
	];
	for (const f of r.findings) {
		lines.push(`- ${f.level.toUpperCase()} ${f.where}: ${f.message}`);
	}
	if (r.runs.length > 0) {
		lines.push("Runs:");
		for (const run of r.runs) {
			lines.push(
				`- ${run.name} (${run.pass}): ${run.status}, ${secs(run.durationMs)}, ${kb(run.bytes)}${run.rows !== undefined ? `, ${run.rows} rows` : ""}`,
			);
		}
	}
	lines.push(
		"Not run: actions, hooks, tools (side effects / need arguments). Nothing was enabled or approved.",
	);
	return lines.join("\n");
}
