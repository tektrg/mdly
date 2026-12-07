import { describe, expect, it } from "vitest";
import type { PluginSummary } from "../desktopApi/types";
import {
	contributionSummary,
	lastRunSummary,
	permissionLabel,
	pluginState,
	relativeTime,
} from "./pluginSettingsModel";

const base: PluginSummary = {
	id: "skills",
	name: "Skills",
	description: null,
	permissions: ["files.read"],
	enabled: true,
	manifestChanged: false,
	error: null,
	toolCount: 2,
	screenTitles: ["Skills"],
	icon: null,
	lastRun: null,
};

describe("plugin settings model", () => {
	it("names permissions in plain English and shows unknown ones as written", () => {
		expect(permissionLabel("files.read")).toBe("Read your files");
		expect(permissionLabel("files.trash")).toBe("Move files to the Trash");
		expect(permissionLabel("files.future")).toBe("files.future");
	});

	it("derives one state per plugin", () => {
		expect(pluginState(base)).toBe("on");
		expect(pluginState({ ...base, enabled: false })).toBe("off");
		expect(
			pluginState({ ...base, enabled: false, manifestChanged: true }),
		).toBe("needs-approval");
		expect(pluginState({ ...base, error: "bad" })).toBe("ignored");
	});

	it("summarises what a plugin adds", () => {
		expect(contributionSummary(base)).toBe("2 agent tools, 1 sidebar screen");
		expect(
			contributionSummary({ ...base, toolCount: 1, screenTitles: ["A", "B"] }),
		).toBe("1 agent tool, 2 sidebar screens");
		expect(
			contributionSummary({ ...base, toolCount: 0, screenTitles: [] }),
		).toBe("");
	});

	it("words the last run", () => {
		const now = Date.parse("2026-12-06T12:00:00Z");
		expect(relativeTime("2026-12-06T11:57:00Z", now)).toBe("3 minutes ago");
		expect(relativeTime("2026-12-06T11:59:59Z", now)).toBe("just now");
		expect(lastRunSummary(base, now)).toBeNull();
		const run = {
			at: "2026-12-06T11:00:00Z",
			event: "tool.x",
			durationMs: 120,
			status: "ok" as const,
			error: null,
		};
		expect(lastRunSummary({ ...base, lastRun: run }, now)).toBe(
			"Last run worked (120 ms), 1 hour ago",
		);
		expect(
			lastRunSummary(
				{
					...base,
					lastRun: { ...run, status: "timeout", error: "timed out after 30 s" },
				},
				now,
			),
		).toBe("Last run timed out: timed out after 30 s, 1 hour ago");
	});
});
