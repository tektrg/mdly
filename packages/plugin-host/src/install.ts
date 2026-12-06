/**
 * First-party plugin install, same rules as File Views' `FirstPartyPlugins`
 * (the two apps share one plugin folder and one consent file):
 *
 * - `<bundle>/<id>` is copied into `<config>/plugins/<id>`, only files whose
 *   bytes differ; the person's `settings.json` / `state.json` are never touched.
 * - Enabled on first install; re-approved automatically when an app update
 *   changes the manifest (it was enabled for the old one); NEVER re-enabled
 *   once the person turned it off.
 * - A first install that cannot be enabled is removed again, so the next
 *   launch retries instead of looking like "the person turned it off".
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { PluginHost } from "./host";

const KEEP = new Set(["settings.json", "state.json"]);

async function exists(p: string): Promise<boolean> {
	try {
		await fs.stat(p);
		return true;
	} catch {
		return false;
	}
}

/** Ids of every folder in `bundleDir` that holds a `plugin.json`. */
export async function bundledPluginIds(bundleDir: string): Promise<string[]> {
	let names: string[];
	try {
		names = await fs.readdir(bundleDir);
	} catch {
		return [];
	}
	const ids: string[] = [];
	for (const n of names.sort()) {
		if (n.startsWith(".")) continue;
		if (await exists(path.join(bundleDir, n, "plugin.json"))) ids.push(n);
	}
	return ids;
}

/** Copies every file whose bytes differ (keeps user files). True when anything changed. */
export async function copyIfDifferent(
	src: string,
	dst: string,
): Promise<boolean> {
	await fs.mkdir(dst, { recursive: true });
	let changed = false;
	for (const entry of await fs.readdir(src, { withFileTypes: true })) {
		const n = entry.name;
		if (KEEP.has(n) || n.startsWith(".") || n === "test") continue;
		const s = path.join(src, n);
		const d = path.join(dst, n);
		if (entry.isDirectory()) {
			if (await copyIfDifferent(s, d)) changed = true;
			continue;
		}
		const a = await fs.readFile(s);
		let b: Buffer | null = null;
		try {
			b = await fs.readFile(d);
		} catch {
			// missing
		}
		if (b === null || !a.equals(b)) {
			await fs.writeFile(d, a);
			await fs.chmod(d, (await fs.stat(s)).mode & 0o777);
			changed = true;
		}
	}
	return changed;
}

export interface InstallReport {
	/** Ids installed or updated. */
	changed: string[];
	/** Ids that were left alone because the person turned them off. */
	leftOff: string[];
	/** Ids that could not be enabled (first install removed again). */
	failed: Array<{ id: string; error: string }>;
}

export async function installFirstPartyPlugins(
	host: PluginHost,
	bundleDir: string,
): Promise<InstallReport> {
	const report: InstallReport = { changed: [], leftOff: [], failed: [] };
	for (const id of await bundledPluginIds(bundleDir)) {
		try {
			const dst = path.join(host.paths.pluginsDir, id);
			const before = await host.get(id);
			const fresh = before === null && !(await exists(dst));
			const wasOn = before ? before.enabled || before.manifestChanged : false;
			if (await copyIfDifferent(path.join(bundleDir, id), dst)) {
				report.changed.push(id);
			}
			if (!(fresh || wasOn)) {
				report.leftOff.push(id);
				continue;
			}
			try {
				await host.setEnabled(id, true);
			} catch (error) {
				if (fresh) {
					await fs.rm(dst, { recursive: true, force: true });
					report.changed = report.changed.filter((c) => c !== id);
				}
				report.failed.push({
					id,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		} catch (error) {
			report.failed.push({
				id,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}
	return report;
}
