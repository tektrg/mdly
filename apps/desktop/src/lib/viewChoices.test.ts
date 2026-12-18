import { describe, expect, it } from "vitest";
import { buildViewChoices, type ViewChoiceSources } from "./viewChoices";

const sources: ViewChoiceSources = {
	builtIns: [
		{ view: "recent", label: "Recent" },
		{ view: "folder", label: "Folder" },
		{ view: "tag", label: "Tag" },
		{ view: "inbox", label: "Inbox" },
	],
	hidden: ["tag"],
	saved: [
		{ id: "a", name: "Drafts", icon: "pencil" },
		{ id: "b", name: "Inbox" },
	],
	plugins: [
		{ pluginId: "p1", pluginName: "Kanban", screenId: "s1", title: "Board" },
		{ pluginId: "p2", pluginName: "Notes", screenId: "s1", title: "Drafts" },
	],
	activeKey: "recent",
};

describe("buildViewChoices", () => {
	it("lists every view in switcher order for an empty query, current marked", () => {
		const choices = buildViewChoices({ ...sources, query: "  " });
		expect(choices.map((choice) => choice.key)).toEqual([
			"recent",
			"folder",
			"tag",
			"inbox",
			"saved:a",
			"saved:b",
			"plugin:p1/s1",
			"plugin:p2/s1",
		]);
		expect(
			choices.filter((choice) => choice.current).map((c) => c.key),
		).toEqual(["recent"]);
	});

	it("matches the name or the source text, case-insensitively", () => {
		expect(
			buildViewChoices({ ...sources, query: "BOA" }).map((c) => c.key),
		).toEqual(["plugin:p1/s1"]);
		expect(
			buildViewChoices({ ...sources, query: "kanban" }).map((c) => c.key),
		).toEqual(["plugin:p1/s1"]);
		expect(
			buildViewChoices({ ...sources, query: "saved" }).map((c) => c.key),
		).toEqual(["saved:a", "saved:b"]);
		expect(
			buildViewChoices({ ...sources, query: "all doc" }).map((c) => c.key),
		).toEqual(["recent"]);
		expect(buildViewChoices({ ...sources, query: "zzz" })).toEqual([]);
	});

	it("keeps hidden built-ins selectable and says they are hidden", () => {
		const [tag] = buildViewChoices({ ...sources, query: "tag" });
		expect(tag).toMatchObject({ key: "tag", hidden: true });
		expect(tag.detail).toContain("Hidden");
	});

	it("keeps views with the same name from different sources apart", () => {
		const drafts = buildViewChoices({ ...sources, query: "drafts" });
		expect(drafts.map((c) => c.key)).toEqual(["saved:a", "plugin:p2/s1"]);
		expect(drafts[0].detail).not.toEqual(drafts[1].detail);
		const inbox = buildViewChoices({ ...sources, query: "inbox" });
		expect(inbox.map((c) => c.key)).toEqual(["inbox", "saved:b"]);
	});

	it("marks the open plugin screen current, and respects the limit", () => {
		const choices = buildViewChoices({
			...sources,
			activeKey: "plugin:p2/s1",
			query: "",
			limit: 3,
		});
		expect(choices).toHaveLength(3);
		expect(
			buildViewChoices({ ...sources, activeKey: "plugin:p2/s1", query: "" })
				.filter((c) => c.current)
				.map((c) => c.key),
		).toEqual(["plugin:p2/s1"]);
	});
});
