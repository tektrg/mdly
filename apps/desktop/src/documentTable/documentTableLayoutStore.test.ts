// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from "vitest";
import {
	LEGACY_WIDTH_STORAGE_KEY,
	resetDocumentTableColumnWidth,
	resetDocumentTableLayout,
	resetDocumentTableLayoutForTests,
	setDocumentTableColumnWidth,
} from "./documentTableLayout";

const stored = () =>
	JSON.parse(localStorage.getItem("mdly-doc-table-columns") ?? "null");

describe("document table width store", () => {
	beforeEach(() => {
		localStorage.clear();
		resetDocumentTableLayoutForTests();
	});

	it("keeps an existing user's widths but drops their saved Name width", () => {
		localStorage.setItem(
			LEGACY_WIDTH_STORAGE_KEY,
			JSON.stringify({ name: 420, folder: 240, "prop:due": 100 }),
		);
		resetDocumentTableLayoutForTests();
		expect(stored()).toEqual([
			{ fieldId: "folder", widthPx: 240 },
			{ fieldId: "prop:due", widthPx: 100 },
		]);
		expect(localStorage.getItem(LEGACY_WIDTH_STORAGE_KEY)).toBeNull();
	});

	it("clamps drags to 80..640, never saves Name, resets per column and all", () => {
		setDocumentTableColumnWidth("folder", 9999);
		setDocumentTableColumnWidth("modified", 10);
		setDocumentTableColumnWidth("name", 500);
		expect(stored()).toEqual([
			{ fieldId: "folder", widthPx: 640 },
			{ fieldId: "modified", widthPx: 80 },
		]);
		resetDocumentTableColumnWidth("folder");
		expect(stored()).toEqual([{ fieldId: "modified", widthPx: 80 }]);
		resetDocumentTableLayout();
		expect(stored()).toEqual([]);
	});
});
