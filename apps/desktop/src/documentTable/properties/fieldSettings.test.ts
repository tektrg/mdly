import { describe, expect, it } from "vitest";
import type { ScannedFrontMatterProperty } from "../../desktopApi/types";
import {
	applyFieldSettings,
	DEFAULT_FIELD_SETTINGS,
	notifyFieldChanges,
	optionsForKey,
	parseFieldSettings,
	REVIEW_OPTIONS,
} from "./fieldSettings";
import { inferPropertyFields } from "./propertyFields";

const t = (value: string): ScannedFrontMatterProperty => ({
	type: "text",
	value,
});

describe("parseFieldSettings", () => {
	it("no file / bad JSON / wrong shape → built-in review defaults", () => {
		for (const text of [null, "{oops", "[]", '{"fields": 3}']) {
			const settings = parseFieldSettings(text);
			expect(settings).toEqual(DEFAULT_FIELD_SETTINGS);
			expect(settings.get("prop:review")).toMatchObject({
				options: [...REVIEW_OPTIONS],
				notifyAgent: true,
				declared: false,
			});
		}
	});

	it("file entries override; notifyAgent defaults true only for review", () => {
		const settings = parseFieldSettings(
			JSON.stringify({
				version: 1,
				fields: {
					Status: { options: ["todo", " doing ", "", "TODO", 3] },
					review: { options: ["open", "closed"] },
					stage: { notifyAgent: true },
					bad: "nope",
				},
			}),
		);
		expect(settings.get("prop:status")).toEqual({
			key: "Status",
			options: ["todo", "doing", "3"],
			notifyAgent: false,
			declared: true,
		});
		expect(settings.get("prop:review")).toMatchObject({
			options: ["open", "closed"],
			notifyAgent: true,
		});
		expect(settings.get("prop:stage")?.notifyAgent).toBe(true);
		expect(settings.has("prop:bad")).toBe(false);
	});
});

describe("applyFieldSettings (options merge)", () => {
	it("settings options first, then inferred extras; text becomes select", () => {
		const fields = inferPropertyFields({
			"/a.md": { review: t("approved"), title: t("A") },
			"/b.md": { review: t("blocked"), title: t("B") },
			"/c.md": { review: t("blocked"), title: t("C") },
		});
		const merged = applyFieldSettings(fields, DEFAULT_FIELD_SETTINGS);
		const review = merged.find((field) => field.id === "prop:review");
		expect(review?.type).toBe("select");
		expect(review?.options).toEqual([...REVIEW_OPTIONS, "blocked"]);
		expect(merged.find((field) => field.id === "prop:title")).toEqual(
			fields.find((field) => field.id === "prop:title"),
		);
	});

	it("a declared field nobody uses yet is added; a built-in default is not", () => {
		expect(applyFieldSettings([], DEFAULT_FIELD_SETTINGS)).toEqual([]);
		const settings = parseFieldSettings(
			JSON.stringify({ fields: { review: {}, stage: { options: ["a"] } } }),
		);
		const merged = applyFieldSettings([], settings);
		expect(merged.map((field) => field.id)).toEqual(["prop:stage"]);
		expect(merged[0]).toMatchObject({ type: "select", documentCount: 0 });
	});

	it("non-text fields keep their inferred type", () => {
		const fields = inferPropertyFields({
			"/a.md": { review: { type: "number", value: 1 } },
		});
		expect(applyFieldSettings(fields, DEFAULT_FIELD_SETTINGS)).toEqual(fields);
	});

	it("optionsForKey is case-insensitive; unknown key → undefined", () => {
		expect(optionsForKey(DEFAULT_FIELD_SETTINGS, "Review")).toEqual([
			...REVIEW_OPTIONS,
		]);
		expect(optionsForKey(DEFAULT_FIELD_SETTINGS, "status")).toBeUndefined();
	});
});

describe("notifyFieldChanges", () => {
	it("reports set / changed / removed for notify fields only", () => {
		const settings = DEFAULT_FIELD_SETTINGS;
		expect(
			notifyFieldChanges(
				{ review: t("needs-review"), title: t("x") },
				{ Review: t("approved"), title: t("y") },
				settings,
			),
		).toEqual([{ field: "Review", from: "needs-review", to: "approved" }]);
		expect(notifyFieldChanges({}, { review: t("done") }, settings)).toEqual([
			{ field: "review", from: null, to: "done" },
		]);
		expect(notifyFieldChanges({ review: t("done") }, {}, settings)).toEqual([
			{ field: "review", from: "done", to: null },
		]);
		expect(
			notifyFieldChanges(
				{ review: t("done") },
				{ review: t(" done ") },
				settings,
			),
		).toEqual([]);
	});

	it("notifyAgent false silences the field", () => {
		const settings = parseFieldSettings(
			JSON.stringify({ fields: { review: { notifyAgent: false } } }),
		);
		expect(
			notifyFieldChanges({ review: t("a") }, { review: t("b") }, settings),
		).toEqual([]);
	});
});
