import { describe, expect, it } from "vitest";
import {
	activate,
	applyParkedDisk,
	drop,
	EMPTY_MOUNTED,
	MAX_MOUNTED_DOCS,
	park,
	setCommentsOpenFor,
	shouldAutoOpenComments,
	touchLru,
} from "./mountedDocs";

const clean = (text: string) => ({
	content: text,
	diskContent: text,
	externalChange: { kind: "none" } as const,
});

describe("warm editors LRU", () => {
	it("keeps the last 5 notes, most recent first, and evicts the oldest", () => {
		let paths: string[] = [];
		const evicted: string[] = [];
		for (const p of ["a", "b", "c", "d", "e", "f"]) {
			const r = touchLru(paths, p);
			paths = r.paths;
			evicted.push(...r.evicted);
		}
		expect(MAX_MOUNTED_DOCS).toBe(5);
		expect(paths).toEqual(["f", "e", "d", "c", "b"]);
		expect(evicted).toEqual(["a"]);
	});

	it("re-touching a mounted note moves it to the front without evicting", () => {
		const r = touchLru(["a", "b", "c"], "c");
		expect(r).toEqual({ paths: ["c", "a", "b"], evicted: [] });
	});

	it("activating unparks the note and drops evicted parked state", () => {
		let s = EMPTY_MOUNTED;
		for (const p of ["a", "b", "c", "d", "e"]) {
			s = activate(s, p);
			s = park(s, p, clean(p));
		}
		s = activate(s, "f");
		expect(s.paths).not.toContain("a");
		expect(s.parked.a).toBeUndefined();
		s = activate(s, "c");
		expect(s.parked.c).toBeUndefined();
		expect(s.parked.b).toEqual(clean("b"));
	});

	it("parks only mounted notes", () => {
		expect(park(EMPTY_MOUNTED, "x", clean("x"))).toBe(EMPTY_MOUNTED);
	});
});

describe("disk changes for hidden notes", () => {
	const parkedA = park(activate(EMPTY_MOUNTED, "a"), "a", clean("one"));

	it("applies the new text and remembers the old for the fade-in", () => {
		const s = applyParkedDisk(parkedA, "a", "two");
		expect(s.parked.a).toEqual({
			content: "two",
			diskContent: "two",
			externalChange: { kind: "applied", previousContent: "one" },
		});
		// A second change keeps the original baseline for the fade.
		const s2 = applyParkedDisk(s, "a", "three");
		expect(s2.parked.a.externalChange).toEqual({
			kind: "applied",
			previousContent: "one",
		});
	});

	it("never overwrites unsaved text (left to the conflict path on reopen)", () => {
		const dirty = park(activate(EMPTY_MOUNTED, "a"), "a", {
			...clean("one"),
			content: "one + edit",
		});
		expect(applyParkedDisk(dirty, "a", "two")).toBe(dirty);
	});

	it("ignores notes that are not parked and unchanged disk", () => {
		expect(applyParkedDisk(parkedA, "zz", "x")).toBe(parkedA);
		expect(applyParkedDisk(parkedA, "a", "one")).toBe(parkedA);
	});
});

describe("drop and comments", () => {
	it("drops a file, or a whole folder", () => {
		let s = EMPTY_MOUNTED;
		for (const p of ["/w/a.md", "/w/f/b.md", "/w/f/c.md"]) s = activate(s, p);
		s = setCommentsOpenFor(s, "/w/f/b.md", true);
		expect(drop(s, "/w/a.md").paths).toEqual(["/w/f/c.md", "/w/f/b.md"]);
		const noFolder = drop(s, "/w/f", true);
		expect(noFolder.paths).toEqual(["/w/a.md"]);
		expect(noFolder.commentsOpen).toEqual({});
	});

	it("remembers the comments panel per note", () => {
		const s = setCommentsOpenFor(EMPTY_MOUNTED, "a", true);
		expect(s.commentsOpen.a).toBe(true);
		expect(setCommentsOpenFor(s, "a", true)).toBe(s);
	});
});

describe("comments open by default", () => {
	const base = { openThreadCount: 2, open: false, dismissed: false };
	it("opens when the note has open threads", () => {
		expect(shouldAutoOpenComments(base)).toBe(true);
	});
	it("stays hidden with no open threads", () => {
		expect(shouldAutoOpenComments({ ...base, openThreadCount: 0 })).toBe(false);
	});
	it("stays closed once the user closed it for this note", () => {
		expect(shouldAutoOpenComments({ ...base, dismissed: true })).toBe(false);
	});
	it("does nothing when already open", () => {
		expect(shouldAutoOpenComments({ ...base, open: true })).toBe(false);
	});
});
