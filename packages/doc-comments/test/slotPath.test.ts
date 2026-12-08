import { describe, expect, it } from "vitest";
import {
	commentLogPath,
	commentLogSlotOf,
	slotCommentLogPath,
} from "../src/commentLog.js";

describe("comment-log file names (one shared definition)", () => {
	it("slotted path is `<docId> <slot>.jsonl` and parses back to its slot", () => {
		const path = slotCommentLogPath("", "abc", 3);
		expect(path).toBe(".mdly/comments/abc 3.jsonl");
		expect(commentLogSlotOf(path)).toBe(3);
	});
	it("canonical path parses as slotless", () => {
		expect(commentLogSlotOf(commentLogPath("", "abc"))).toBeNull();
	});
	it("the old parenthesised web form is NOT a slotted log", () => {
		expect(commentLogSlotOf(".mdly/comments/abc (3).jsonl")).toBeNull();
	});
	it("non-comment paths are undefined", () => {
		expect(commentLogSlotOf("notes/a.md")).toBeUndefined();
	});
	it("rejects nonsense slots", () => {
		expect(() => slotCommentLogPath("", "abc", 0)).toThrow();
		expect(() => slotCommentLogPath("", "abc", 1.5)).toThrow();
	});
});
