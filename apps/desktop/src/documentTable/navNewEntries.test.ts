import { describe, expect, it } from "vitest";
import {
	isNavEntryNew,
	markNavEntrySeen,
	NAV_SEEN_PRUNE_SLACK,
	pluginScreenSeenId,
	reconcileNavSeen,
	sanitizeNavSeenEntries,
} from "./navNewEntries";

describe("nav new-entry dots", () => {
	it("baselines every current entry the first time, so nothing lights up", () => {
		const state = reconcileNavSeen(undefined, "views", ["a", "b"], null);
		expect(state).toEqual({ views: ["a", "b"] });
		expect(isNavEntryNew(state, "views", "a")).toBe(false);
	});

	it("never shows a dot before the source is baselined", () => {
		expect(isNavEntryNew(undefined, "views", "x")).toBe(false);
		expect(isNavEntryNew({ plugins: [] }, "views", "x")).toBe(false);
	});

	it("baselines each source on its own", () => {
		const views = reconcileNavSeen(undefined, "views", ["a"], null);
		const both = reconcileNavSeen(views, "plugins", ["p/s"], null);
		expect(both).toEqual({ views: ["a"], plugins: ["p/s"] });
	});

	it("a new entry after the baseline gets a dot; clicking clears it", () => {
		const base = reconcileNavSeen(undefined, "views", ["a"], null);
		const later = reconcileNavSeen(base, "views", ["a", "b"], null);
		expect(later).toBe(base);
		expect(isNavEntryNew(later, "views", "b")).toBe(true);
		const clicked = markNavEntrySeen(later, "views", "b");
		expect(isNavEntryNew(clicked, "views", "b")).toBe(false);
		expect(markNavEntrySeen(clicked, "views", "b")).toBe(clicked);
	});

	it("becoming active by any path clears the dot", () => {
		const base = reconcileNavSeen(undefined, "views", ["a"], null);
		const next = reconcileNavSeen(base, "views", ["a", "b"], "b");
		expect(isNavEntryNew(next, "views", "b")).toBe(false);
	});

	it("an active id not in the list is not recorded", () => {
		const base = reconcileNavSeen(undefined, "views", ["a"], null);
		expect(reconcileNavSeen(base, "views", ["a"], "gone")).toBe(base);
	});

	it("keeps deleted ids until they pile up, then prunes them", () => {
		const base = reconcileNavSeen(undefined, "views", ["a", "b"], null);
		// A briefly empty views file must not wipe the set.
		expect(reconcileNavSeen(base, "views", [], null)).toBe(base);
		const many = Array.from(
			{ length: NAV_SEEN_PRUNE_SLACK + 2 },
			(_, i) => `old${i}`,
		);
		const pruned = reconcileNavSeen(
			{ views: [...many, "a"] },
			"views",
			["a"],
			null,
		);
		expect(pruned).toEqual({ views: ["a"] });
	});

	it("plugin screens use plugin id + screen id", () => {
		const id = pluginScreenSeenId("crm", "deals");
		const base = reconcileNavSeen(undefined, "plugins", [id], null);
		expect(isNavEntryNew(base, "plugins", id)).toBe(false);
		expect(isNavEntryNew(base, "plugins", pluginScreenSeenId("crm", "x"))).toBe(
			true,
		);
	});

	it("sanitizes persisted data", () => {
		expect(
			sanitizeNavSeenEntries({
				"/ws": { views: ["a", 1, "a"], plugins: "bad", other: ["x"] },
				"/bad": [],
			}),
		).toEqual({ "/ws": { views: ["a"] } });
		expect(sanitizeNavSeenEntries(null)).toEqual({});
	});
});
