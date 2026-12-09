import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { ScreenCache, type ScreenCacheKey, type ScreenData } from "../src";
import { tempDir } from "./helpers";

const key = (over: Partial<ScreenCacheKey> = {}): ScreenCacheKey => ({
	pluginId: "p",
	manifestSha: "v1",
	screenId: "s",
	level: "list",
	...over,
});
const data = (id: string, pad = 0): ScreenData => ({
	rows: [{ id, pad: "x".repeat(pad) }],
});
const ok = (d: ScreenData) => async () => ({ ok: true as const, data: d });

describe("ScreenCache", () => {
	it("keys by plugin, manifest hash, screen, level and row", async () => {
		const cache = new ScreenCache();
		await cache.run(key(), ok(data("a")));
		expect(await cache.peek(key())).toEqual(data("a"));
		expect(await cache.peek(key({ manifestSha: "v2" }))).toBeNull();
		expect(await cache.peek(key({ screenId: "t" }))).toBeNull();
		expect(await cache.peek(key({ level: "open", rowId: "a" }))).toBeNull();
		await cache.run(key({ level: "open", rowId: "a" }), ok(data("child")));
		expect(await cache.peek(key({ level: "open", rowId: "b" }))).toBeNull();
		expect(await cache.peek(key({ level: "open", rowId: "a" }))).toEqual(
			data("child"),
		);
	});

	it("evicts least recently used entries past the byte bound", async () => {
		const cache = new ScreenCache({ maxBytes: 3000 });
		await cache.run(key({ screenId: "a" }), ok(data("a", 1000)));
		await cache.run(key({ screenId: "b" }), ok(data("b", 1000)));
		await cache.peek(key({ screenId: "a" })); // a is now most recent
		await cache.run(key({ screenId: "c" }), ok(data("c", 1000)));
		expect(cache.bytes).toBeLessThanOrEqual(3000);
		expect(await cache.peek(key({ screenId: "b" }))).toBeNull();
		expect(await cache.peek(key({ screenId: "a" }))).not.toBeNull();
		expect(await cache.peek(key({ screenId: "c" }))).not.toBeNull();
		// Bigger than the whole bound: never cached.
		await cache.run(key({ screenId: "d" }), ok(data("d", 5000)));
		expect(await cache.peek(key({ screenId: "d" }))).toBeNull();
	});

	it("shares one in-flight run per key", async () => {
		const cache = new ScreenCache();
		let calls = 0;
		let release: () => void = () => {};
		const gate = new Promise<void>((r) => {
			release = r;
		});
		const fetch = async () => {
			calls++;
			await gate;
			return { ok: true as const, data: data("a") };
		};
		const one = cache.run(key(), fetch);
		const two = cache.run(key(), fetch);
		const other = cache.run(key({ screenId: "t" }), fetch);
		release();
		expect(await one).toBe(await two);
		await other;
		expect(calls).toBe(2);
		await cache.run(key(), fetch); // finished runs are not reused
		expect(calls).toBe(3);
	});

	it("a failed run keeps the last good rows", async () => {
		const cache = new ScreenCache();
		await cache.run(key(), ok(data("a")));
		const failed = await cache.run(key(), async () => ({
			ok: false as const,
			error: "boom",
		}));
		expect(failed).toEqual({ ok: false, error: "boom" });
		expect(await cache.peek(key())).toEqual(data("a"));
		// A throwing run does not wedge the single-flight slot.
		await expect(
			cache.run(key(), async () => {
				throw new Error("x");
			}),
		).rejects.toThrow("x");
		await cache.run(key(), ok(data("b")));
		expect(await cache.peek(key())).toEqual(data("b"));
	});

	it("persists to disk, survives a new instance, and misses on a version change", async () => {
		const dir = tempDir();
		try {
			await new ScreenCache({ dir }).run(key(), ok(data("a")));
			const reopened = new ScreenCache({ dir });
			expect(await reopened.peek(key())).toEqual(data("a"));
			expect(await reopened.peek(key({ manifestSha: "v2" }))).toBeNull();
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("invalidates one screen or a whole plugin, memory and disk", async () => {
		const dir = tempDir();
		try {
			const cache = new ScreenCache({ dir });
			await cache.run(key(), ok(data("a")));
			await cache.run(key({ screenId: "t" }), ok(data("t")));
			await cache.run(key({ pluginId: "q" }), ok(data("q")));
			await cache.invalidate("p", "s");
			expect(await cache.peek(key())).toBeNull();
			expect(await cache.peek(key({ screenId: "t" }))).not.toBeNull();
			await cache.invalidate("p");
			expect(await cache.peek(key({ screenId: "t" }))).toBeNull();
			const reopened = new ScreenCache({ dir });
			expect(await reopened.peek(key({ screenId: "t" }))).toBeNull();
			expect(await reopened.peek(key({ pluginId: "q" }))).toEqual(data("q"));
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("a run started before an invalidate is not shared or stored after it", async () => {
		const cache = new ScreenCache();
		let release: () => void = () => {};
		const gate = new Promise<void>((r) => {
			release = r;
		});
		const before = cache.run(key(), async () => {
			await gate;
			return { ok: true as const, data: data("old") };
		});
		await cache.invalidate("p", "s");
		const after = cache.run(key(), ok(data("new")));
		expect(await after).toEqual({ ok: true, data: data("new") });
		release();
		await before;
		expect(await cache.peek(key())).toEqual(data("new"));
	});
});
