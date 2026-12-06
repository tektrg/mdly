import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	disablePlugin,
	EnabledFileUnreadableError,
	enablePlugin,
	readEnabled,
} from "../src";
import { tempDir } from "./helpers";

const file = () => path.join(tempDir(), "plugins-enabled.json");

describe("plugins-enabled.json", () => {
	it("creates the file and records the hash", async () => {
		const f = file();
		await enablePlugin(f, "skills", "abc");
		const read = await readEnabled(f);
		expect(read.skills?.sha256).toBe("abc");
		expect(JSON.parse(fs.readFileSync(f, "utf8")).version).toBe(1);
	});

	it("never drops or rewrites another app's entries or unknown keys", async () => {
		const f = file();
		fs.writeFileSync(
			f,
			JSON.stringify({
				version: 1,
				futureKey: { keep: true },
				enabled: {
					"auto-tidy": {
						sha256: "t",
						enabledAt: "2026-01-01T00:00:00Z",
						by: "file-views",
					},
				},
			}),
		);
		await enablePlugin(f, "skills", "s");
		await disablePlugin(f, "skills");
		await enablePlugin(f, "other", "o");
		const doc = JSON.parse(fs.readFileSync(f, "utf8"));
		expect(doc.futureKey).toEqual({ keep: true });
		expect(doc.enabled["auto-tidy"]).toEqual({
			sha256: "t",
			enabledAt: "2026-01-01T00:00:00Z",
			by: "file-views",
		});
		expect(Object.keys(doc.enabled).sort()).toEqual(["auto-tidy", "other"]);
	});

	it("keeps enabledAt when the same hash is enabled again", async () => {
		const f = file();
		await enablePlugin(f, "p", "h", () => new Date("2026-02-02T00:00:00Z"));
		await enablePlugin(f, "p", "h", () => new Date("2027-01-01T00:00:00Z"));
		expect((await readEnabled(f)).p?.enabledAt).toBe(
			"2026-02-02T00:00:00.000Z",
		);
	});

	it("leaves an unreadable file untouched and refuses to write", async () => {
		const f = file();
		fs.writeFileSync(f, "{ not json");
		await expect(enablePlugin(f, "p", "h")).rejects.toBeInstanceOf(
			EnabledFileUnreadableError,
		);
		expect(fs.readFileSync(f, "utf8")).toBe("{ not json");
		expect(await readEnabled(f)).toEqual({});
	});

	it("keeps every entry when many writers race", async () => {
		const f = file();
		await Promise.all(
			Array.from({ length: 25 }, (_, i) => enablePlugin(f, `p${i}`, `h${i}`)),
		);
		expect(Object.keys(await readEnabled(f))).toHaveLength(25);
	});

	it("keeps an entry another process writes between our read and rename", async () => {
		const f = file();
		await enablePlugin(f, "a", "1");
		// A second host (File Views) writes straight to the file, outside our queue.
		const doc = JSON.parse(fs.readFileSync(f, "utf8"));
		doc.enabled.fv = { sha256: "x" };
		fs.writeFileSync(f, JSON.stringify(doc));
		await enablePlugin(f, "b", "2");
		expect(Object.keys(await readEnabled(f)).sort()).toEqual(["a", "b", "fv"]);
	});
});
