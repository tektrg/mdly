import { describe, expect, it } from "vitest";
import { commentSummary } from "../src/model/commentSummary";

const th = (state: string) => ({ state }) as { state: string };

describe("commentSummary", () => {
	it("no threads: plain label, nothing open", () => {
		expect(commentSummary([])).toEqual({
			open: 0,
			resolved: 0,
			label: "Comments",
		});
	});
	it("counts open threads; resolved counted apart; deleted ignored", () => {
		const s = commentSummary([
			th("open"),
			th("open"),
			th("resolved"),
			th("deleted"),
		]);
		expect(s).toEqual({ open: 2, resolved: 1, label: "2 open comments" });
	});
	it("singular", () => {
		expect(commentSummary([th("open")]).label).toBe("1 open comment");
	});
	it("only resolved", () => {
		expect(commentSummary([th("resolved")]).label).toBe("1 resolved comment");
	});
});
