import { describe, expect, it } from "vitest";
import { windowTitleForPath } from "./windowTitle";

describe("windowTitleForPath", () => {
	it("returns the base app title when no file or workspace is open", () => {
		expect(windowTitleForPath(null)).toBe("mdly");
		expect(windowTitleForPath("", null)).toBe("mdly");
	});

	it("formats the opened file name with the mdly prefix when no workspace is open", () => {
		expect(windowTitleForPath("/Users/test/notes/roadmap.md")).toBe(
			"mdly - roadmap.md",
		);
		expect(windowTitleForPath("/Users/test/notes/My Note.md", null)).toBe(
			"mdly - My Note.md",
		);
		expect(windowTitleForPath("C:\\notes\\demo.html", null)).toBe(
			"mdly - demo.html",
		);
	});

	it("appends the workspace name at the end", () => {
		expect(
			windowTitleForPath("/Users/test/notes/roadmap.md", "/Users/test/notes"),
		).toBe("mdly - roadmap.md - notes");
		expect(
			windowTitleForPath("/Users/test/notes/roadmap.md", "/Users/test/notes/"),
		).toBe("mdly - roadmap.md - notes");
		expect(
			windowTitleForPath("C:\\work\\docs\\spec.md", "C:\\work\\docs\\"),
		).toBe("mdly - spec.md - docs");
	});

	it("shows the workspace name when no file is open", () => {
		expect(windowTitleForPath(null, "/Users/test/notes")).toBe("mdly - notes");
	});

	it("falls back cleanly when a path has no trailing name segment", () => {
		expect(windowTitleForPath("/Users/test/notes/", null)).toBe("mdly");
		expect(windowTitleForPath("/Users/test/notes/", "/Users/test/notes")).toBe(
			"mdly - notes",
		);
	});
});
