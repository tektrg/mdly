import fs from "node:fs/promises";
import path from "node:path";
import { type EnabledEntry, readEnabled } from "./enabledStore";
import { type PluginManifest, parseManifest } from "./manifest";

export interface InstalledPlugin {
	/** Folder name; equals the manifest id when the manifest is valid. */
	id: string;
	folder: string;
	/** Present only when the manifest is valid. */
	manifest?: PluginManifest;
	sha256?: string;
	/** Why the manifest is ignored (invalid JSON/schema, id mismatch). */
	error?: string;
	/** Consent matches the CURRENT manifest bytes. */
	enabled: boolean;
	/** Consent exists for an older manifest: the person has to approve again. */
	manifestChanged: boolean;
}

export async function readInstalledPlugin(
	pluginsDir: string,
	id: string,
	enabledMap: Record<string, EnabledEntry>,
): Promise<InstalledPlugin | null> {
	const folder = path.join(pluginsDir, id);
	let bytes: Buffer;
	try {
		if (!(await fs.stat(folder)).isDirectory()) return null;
		bytes = await fs.readFile(path.join(folder, "plugin.json"));
	} catch {
		return null;
	}
	const parsed = parseManifest(bytes, id);
	const entry = enabledMap[id];
	if (!parsed.ok) {
		return {
			id,
			folder,
			error: parsed.error,
			sha256: parsed.sha256,
			enabled: false,
			manifestChanged: false,
		};
	}
	return {
		id,
		folder,
		manifest: parsed.manifest,
		sha256: parsed.sha256,
		enabled: entry?.sha256 === parsed.sha256,
		manifestChanged: entry !== undefined && entry.sha256 !== parsed.sha256,
	};
}

/** Every `plugins/<id>/plugin.json` folder, sorted by id. A bad one is returned with `error`, never thrown. */
export async function discoverPlugins(
	pluginsDir: string,
	enabledFile: string,
): Promise<InstalledPlugin[]> {
	let names: string[];
	try {
		names = await fs.readdir(pluginsDir);
	} catch {
		return [];
	}
	const enabledMap = await readEnabled(enabledFile);
	const found = await Promise.all(
		names
			.filter((n) => !n.startsWith("."))
			.sort()
			.map((n) => readInstalledPlugin(pluginsDir, n, enabledMap)),
	);
	return found.filter((p): p is InstalledPlugin => p !== null);
}
