import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ScreenData } from "./screens";

/**
 * What a screen run is cached under. `manifestSha` is the plugin's consented
 * manifest hash, so a new plugin version never serves the old version's rows.
 */
export interface ScreenCacheKey {
	pluginId: string;
	manifestSha: string;
	screenId: string;
	level: "list" | "open";
	rowId?: string;
}

export const SCREEN_CACHE_MAX_BYTES = 64_000_000;

export function screenCacheKey(k: ScreenCacheKey): string {
	return JSON.stringify([
		k.pluginId,
		k.manifestSha,
		k.screenId,
		k.level,
		k.rowId ?? "",
	]);
}

interface Entry {
	pluginId: string;
	screenId: string;
	data: ScreenData;
	bytes: number;
}

interface DiskEntry {
	key: string;
	pluginId: string;
	screenId: string;
	data: ScreenData;
}

/**
 * Stale-while-revalidate store for plugin screen results (main process).
 * - Memory: LRU bounded by total JSON bytes.
 * - Disk (optional): one file per key, so the first open after a relaunch is instant.
 * - `run`: single-flight per key; only successful results are stored, so a
 *   failed refresh leaves the last good rows in place.
 */
export class ScreenCache {
	private readonly entries = new Map<string, Entry>();
	private readonly inflight = new Map<
		string,
		{ pluginId: string; screenId: string; job: Promise<unknown> }
	>();
	/** Bumped by `invalidate`: a run started before it neither stores nor is shared after it. */
	private generation = 0;
	private total = 0;
	private readonly maxBytes: number;
	private readonly dir?: string;

	constructor(options: { maxBytes?: number; dir?: string } = {}) {
		this.maxBytes = options.maxBytes ?? SCREEN_CACHE_MAX_BYTES;
		this.dir = options.dir;
	}

	get bytes(): number {
		return this.total;
	}

	/** Last good result for the key (memory, then disk), or null. */
	async peek(k: ScreenCacheKey): Promise<ScreenData | null> {
		const key = screenCacheKey(k);
		const hit = this.entries.get(key);
		if (hit) {
			this.entries.delete(key);
			this.entries.set(key, hit);
			return hit.data;
		}
		if (!this.dir) return null;
		try {
			const raw = await readFile(this.fileOf(key), "utf8");
			const parsed = JSON.parse(raw) as DiskEntry;
			if (parsed.key !== key || !Array.isArray(parsed.data?.rows)) return null;
			this.remember(key, k.pluginId, k.screenId, parsed.data, raw.length);
			return parsed.data;
		} catch {
			return null;
		}
	}

	/**
	 * Runs `fetch` once per key at a time (concurrent callers share the run) and
	 * stores its data when `ok`. The outcome is returned unchanged.
	 */
	run<T extends { ok: true; data: ScreenData } | { ok: false }>(
		k: ScreenCacheKey,
		fetch: () => Promise<T>,
	): Promise<T> {
		const key = screenCacheKey(k);
		const pending = this.inflight.get(key);
		if (pending) return pending.job as Promise<T>;
		const generation = this.generation;
		let job: Promise<T> | undefined;
		job = (async () => {
			try {
				const outcome = await fetch();
				if (outcome.ok && generation === this.generation)
					await this.store(key, k, outcome.data);
				return outcome;
			} finally {
				if (this.inflight.get(key)?.job === job) this.inflight.delete(key);
			}
		})();
		this.inflight.set(key, { pluginId: k.pluginId, screenId: k.screenId, job });
		return job;
	}

	/** Drops every entry of a plugin (or just one screen of it), memory and disk. */
	async invalidate(pluginId: string, screenId?: string): Promise<void> {
		const drop = (e: { pluginId: string; screenId: string }) =>
			e.pluginId === pluginId &&
			(screenId === undefined || e.screenId === screenId);
		this.generation++;
		for (const [key, run] of this.inflight)
			if (drop(run)) this.inflight.delete(key);
		for (const [key, entry] of this.entries) {
			if (drop(entry)) {
				this.entries.delete(key);
				this.total -= entry.bytes;
			}
		}
		if (!this.dir) return;
		// Disk files are named by key hash; the plugin's subfolder holds them all.
		await rm(path.join(this.dir, safeName(pluginId)), {
			recursive: true,
			force: true,
		}).catch(() => {});
	}

	private async store(key: string, k: ScreenCacheKey, data: ScreenData) {
		const body: DiskEntry = {
			key,
			pluginId: k.pluginId,
			screenId: k.screenId,
			data,
		};
		const raw = JSON.stringify(body);
		this.remember(key, k.pluginId, k.screenId, data, raw.length);
		if (!this.dir || raw.length > this.maxBytes) return;
		const file = this.fileOf(key, k.pluginId);
		try {
			await mkdir(path.dirname(file), { recursive: true });
			const tmp = `${file}.${process.pid}.tmp`;
			await writeFile(tmp, raw);
			await rename(tmp, file);
		} catch {
			// Disk cache is best-effort; memory still serves this session.
		}
	}

	private remember(
		key: string,
		pluginId: string,
		screenId: string,
		data: ScreenData,
		bytes: number,
	) {
		const old = this.entries.get(key);
		if (old) {
			this.entries.delete(key);
			this.total -= old.bytes;
		}
		if (bytes > this.maxBytes) return;
		this.entries.set(key, { pluginId, screenId, data, bytes });
		this.total += bytes;
		for (const [oldest, entry] of this.entries) {
			if (this.total <= this.maxBytes) break;
			this.entries.delete(oldest);
			this.total -= entry.bytes;
		}
	}

	private fileOf(key: string, pluginId?: string): string {
		const id = pluginId ?? (JSON.parse(key) as string[])[0];
		const hash = createHash("sha256").update(key).digest("hex").slice(0, 32);
		return path.join(this.dir ?? "", safeName(id), `${hash}.json`);
	}
}

function safeName(id: string): string {
	return id.replace(/[^A-Za-z0-9._-]/g, "_") || "_";
}
