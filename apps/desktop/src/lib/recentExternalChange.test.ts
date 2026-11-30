import { describe, expect, it } from "vitest";
import type { HistoryRevision } from "../desktopApi/types";
import {
	EXTERNAL_CHANGE_RECENT_WINDOW_MS,
	findRecentExternalRevision,
} from "./recentExternalChange";

function makeRevision(
	overrides: Partial<HistoryRevision> & { id: string; at: number },
): HistoryRevision {
	return {
		hash: `hash-${overrides.id}`,
		by: { kind: "human", id: "user" },
		cause: "manual",
		bytes: 10,
		prev: null,
		...overrides,
	};
}

describe("findRecentExternalRevision", () => {
	const now = 1_700_000_000_000;

	it("returns null when there are no revisions or no external-write revisions", () => {
		expect(findRecentExternalRevision([], now)).toBeNull();
		expect(
			findRecentExternalRevision(
				[makeRevision({ id: "r1", at: now - 1000, cause: "manual" })],
				now,
			),
		).toBeNull();
	});

	it("returns the latest external-write revision within 24 hours even if later manual revisions exist", () => {
		const ext1 = makeRevision({
			id: "r1",
			at: now - 5 * 60 * 60 * 1000,
			cause: "external-write",
			by: { kind: "external", id: "external-tool" },
		});
		const ext2 = makeRevision({
			id: "r2",
			at: now - 60 * 60 * 1000,
			cause: "external-write",
			by: { kind: "external", id: "external-tool" },
			prev: "r1",
		});
		const manual = makeRevision({
			id: "r3",
			at: now - 10 * 60 * 1000,
			cause: "manual",
			prev: "r2",
		});

		expect(findRecentExternalRevision([ext1, ext2, manual], now)).toEqual(ext2);
	});

	it("includes an external-write revision at the exact 24-hour boundary and excludes older ones", () => {
		const atBoundary = makeRevision({
			id: "r1",
			at: now - EXTERNAL_CHANGE_RECENT_WINDOW_MS,
			cause: "external-write",
		});
		const tooOld = makeRevision({
			id: "r0",
			at: now - EXTERNAL_CHANGE_RECENT_WINDOW_MS - 1,
			cause: "external-write",
		});

		expect(findRecentExternalRevision([atBoundary], now)).toEqual(atBoundary);
		expect(findRecentExternalRevision([tooOld], now)).toBeNull();
	});
});
