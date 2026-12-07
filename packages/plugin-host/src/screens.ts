import type { InstalledPlugin } from "./discover";
import type { PluginIconPair } from "./icon";
import type { SidebarSpec } from "./manifest";
import { resolveScreenView, type ScreenView } from "./screenView";

/** One sidebar screen an enabled plugin contributes. */
export interface ScreenEntry {
	pluginId: string;
	pluginName: string;
	screen: SidebarSpec;
	/** The screen's own icon, else the plugin's; null = show the generic plugin icon. Filled by `PluginHost.screens()`. */
	icon?: PluginIconPair | null;
	/** The screen's `view` cleaned against its columns (spec "Screen view"); default = plain table. */
	view: ScreenView;
}

export type ScreenRow = { id: string; [key: string]: unknown };

export interface ScreenData {
	rows: ScreenRow[];
	/** Heads a drill-down (`open` may return it). */
	title?: string;
}

export const MAX_SCREEN_ROWS = 250_000;
export const SCREEN_OUTPUT_CAP = 64_000_000;
export const DETAIL_MAX_CHARS = 20_000;

export function screenEntries(plugins: InstalledPlugin[]): ScreenEntry[] {
	const out: ScreenEntry[] = [];
	for (const plugin of [...plugins].sort((a, b) => a.id.localeCompare(b.id))) {
		if (!plugin.enabled || !plugin.manifest) continue;
		for (const screen of plugin.manifest.contributes?.sidebar ?? []) {
			out.push({
				pluginId: plugin.id,
				pluginName: plugin.manifest.name ?? plugin.id,
				screen,
				view: resolveScreenView(screen.view, screen.list.columns),
			});
		}
	}
	return out;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/** `{"rows":[{"id":…}]}` (+ optional `title`). Rows without an id are dropped; ids become strings; `detail` is cut. */
export function parseScreenOutput(
	stdout: string,
): { ok: true; data: ScreenData } | { ok: false; error: string } {
	let json: unknown;
	try {
		json = JSON.parse(stdout);
	} catch {
		return { ok: false, error: "the plugin did not print valid JSON" };
	}
	if (!isObject(json) || !Array.isArray(json.rows)) {
		return { ok: false, error: 'the plugin output has no "rows" list' };
	}
	const rows: ScreenRow[] = [];
	for (const raw of json.rows) {
		if (rows.length >= MAX_SCREEN_ROWS) break;
		if (!isObject(raw)) continue;
		const id = raw.id;
		if (typeof id !== "string" && typeof id !== "number") continue;
		const row = { ...raw, id: String(id) } as ScreenRow;
		if (
			typeof row.detail === "string" &&
			row.detail.length > DETAIL_MAX_CHARS
		) {
			row.detail = row.detail.slice(0, DETAIL_MAX_CHARS);
		}
		rows.push(row);
	}
	return {
		ok: true,
		data: {
			rows,
			...(typeof json.title === "string" && json.title
				? { title: json.title }
				: {}),
		},
	};
}

export interface ActionOutcome {
	ok: boolean;
	message?: string;
	results?: unknown;
}

export function parseActionOutput(stdout: string): ActionOutcome {
	try {
		const json = JSON.parse(stdout);
		if (isObject(json)) {
			return {
				ok: json.ok !== false,
				...(typeof json.message === "string" ? { message: json.message } : {}),
				...(json.results !== undefined ? { results: json.results } : {}),
			};
		}
	} catch {
		// fall through
	}
	return { ok: false, message: "the plugin did not print valid JSON" };
}
