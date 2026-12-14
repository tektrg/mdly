import { describe, expect, it } from "vitest";
import {
	markKeyRead,
	restoreReadState,
	threadKey,
} from "../src/model/inboxReadState";

describe("inbox read state (phone glue)", () => {
	it("first run (nothing stored) starts tracking now: old threads count as read", () => {
		expect(restoreReadState(null, 1000)).toEqual({ since: 1000, seen: {} });
	});

	it("restores stored state and drops bad entries", () => {
		const raw = { since: 5, seen: { "d/t": 9, bad: "x", neg: -1 } };
		expect(restoreReadState(raw, 1000)).toEqual({
			since: 5,
			seen: { "d/t": 9 },
		});
	});

	it("garbage storage falls back to a fresh first run", () => {
		expect(restoreReadState("nope", 7)).toEqual({ since: 7, seen: {} });
		expect(restoreReadState({ seen: {} }, 7)).toEqual({ since: 7, seen: {} });
	});

	it("marks a thread read by key, also without an Inbox row", () => {
		const key = threadKey("doc1", "th1");
		expect(key).toBe("doc1/th1");
		const next = markKeyRead({ since: 1, seen: { [key]: 0 } }, key, [], 500);
		expect(next.seen[key]).toBe(500);
	});
});
