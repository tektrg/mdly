import { describe, expect, it } from "vitest";
import { visibleReplies } from "../visibleReplies.js";

const replies = (n: number) => Array.from({ length: n }, (_, i) => i);

describe("visibleReplies", () => {
	it.each([0, 1, 2])("shows all %i replies, nothing hidden", (n) => {
		expect(visibleReplies(replies(n), false)).toEqual({
			hiddenCount: 0,
			shown: replies(n),
		});
	});
	it("3 replies: hides the oldest, shows the latest 2", () => {
		expect(visibleReplies(replies(3), false)).toEqual({
			hiddenCount: 1,
			shown: [1, 2],
		});
	});
	it("10 replies: hides 8, shows the latest 2 in order", () => {
		expect(visibleReplies(replies(10), false)).toEqual({
			hiddenCount: 8,
			shown: [8, 9],
		});
	});
	it("expanded shows everything", () => {
		expect(visibleReplies(replies(10), true)).toEqual({
			hiddenCount: 0,
			shown: replies(10),
		});
	});
});
