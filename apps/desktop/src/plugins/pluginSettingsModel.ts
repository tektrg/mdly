import type { PluginSummary } from "../desktopApi/types";

const PERMISSION_LABELS: Record<string, string> = {
	"files.read": "Read your files",
	"files.annotate": "Add notes and statuses to files",
	"files.trash": "Move files to the Trash",
	"files.replace": "Replace the contents of files",
	"files.frontmatter": "Edit front matter fields in Markdown files",
	"files.move": "Move files to another folder",
	"files.restore": "Restore earlier versions of files",
	"files.trash_folders": "Move whole folders to the Trash",
};

/** Plain-English permission name; an unknown key shows as written, so nothing is ever hidden from the person. */
export function permissionLabel(permission: string): string {
	return PERMISSION_LABELS[permission] ?? permission;
}

export type PluginState = "on" | "off" | "needs-approval" | "ignored";

export function pluginState(plugin: PluginSummary): PluginState {
	if (plugin.error) return "ignored";
	if (plugin.manifestChanged && !plugin.enabled) return "needs-approval";
	return plugin.enabled ? "on" : "off";
}

/** One line on what the plugin adds, e.g. "2 agent tools, 1 sidebar screen". */
export function contributionSummary(plugin: PluginSummary): string {
	const parts: string[] = [];
	if (plugin.toolCount > 0) {
		parts.push(
			`${plugin.toolCount} agent ${plugin.toolCount === 1 ? "tool" : "tools"}`,
		);
	}
	if (plugin.screenTitles.length > 0) {
		parts.push(
			`${plugin.screenTitles.length} sidebar ${plugin.screenTitles.length === 1 ? "screen" : "screens"}`,
		);
	}
	return parts.join(", ");
}

const UNITS: Array<[number, string]> = [
	[86_400, "day"],
	[3_600, "hour"],
	[60, "minute"],
];

export function relativeTime(iso: string, now: number = Date.now()): string {
	const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
	if (Number.isNaN(seconds)) return "";
	for (const [size, name] of UNITS) {
		if (seconds >= size) {
			const n = Math.floor(seconds / size);
			return `${n} ${name}${n === 1 ? "" : "s"} ago`;
		}
	}
	return "just now";
}

/** "Last run: ok, 120 ms, 3 minutes ago" or the reason it failed. */
export function lastRunSummary(
	plugin: PluginSummary,
	now: number = Date.now(),
): string | null {
	const run = plugin.lastRun;
	if (!run) return null;
	const when = relativeTime(run.at, now);
	if (run.status === "ok")
		return `Last run worked (${run.durationMs} ms), ${when}`;
	return `Last run ${run.status === "timeout" ? "timed out" : "failed"}${run.error ? `: ${run.error}` : ""}, ${when}`;
}
