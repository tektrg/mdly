import { describe, expect, it } from "vitest";
import {
	closeExternalInlineReview,
	externalChangeInlineRequestStore,
	externalReviewChipAction,
	requestExternalInlineReview,
} from "./externalChangeUi";

describe("external review chip toggle", () => {
	it("opens when no review shows, closes when this note's review shows", () => {
		expect(externalReviewChipAction(null, "/a.md")).toBe("open");
		expect(externalReviewChipAction("/b.md", "/a.md")).toBe("open");
		expect(externalReviewChipAction("/a.md", "/a.md")).toBe("close");
	});

	it("open and close requests get increasing seqs so each click is handled", () => {
		requestExternalInlineReview("/a.md", "before");
		const open = externalChangeInlineRequestStore.get();
		closeExternalInlineReview("/a.md");
		const close = externalChangeInlineRequestStore.get();
		expect(open).toMatchObject({ kind: "open", previousContent: "before" });
		expect(close).toMatchObject({ kind: "close", path: "/a.md" });
		expect(close?.seq).toBeGreaterThan(open?.seq ?? 0);
	});
});
