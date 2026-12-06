/**
 * `plugins-enabled.json`: `{"version":1,"enabled":{"<id>":{"sha256","enabledAt"}}}`.
 *
 * The file is SHARED with File Views (and any other host on the Mac), so every
 * write is a read-modify-write that keeps what it does not own: other plugins'
 * entries, unknown top-level keys and unknown fields inside an entry. A file
 * we cannot parse is never overwritten (that would drop the other apps'
 * consent); the write fails instead and the caller shows the error.
 */
import fs from "node:fs/promises";
import path from "node:path";

export interface EnabledEntry {
	sha256: string;
	enabledAt?: string;
	[extra: string]: unknown;
}

type Doc = Record<string, unknown> & {
	version?: unknown;
	enabled?: Record<string, EnabledEntry>;
};

export class EnabledFileUnreadableError extends Error {
	constructor(file: string) {
		super(
			`${path.basename(file)} cannot be read, so it was left untouched. Fix or delete it, then try again.`,
		);
	}
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

async function readRaw(file: string): Promise<string | null> {
	try {
		return await fs.readFile(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

function parseDoc(raw: string | null, file: string): Doc {
	if (raw === null || raw.trim() === "") return { version: 1, enabled: {} };
	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		throw new EnabledFileUnreadableError(file);
	}
	if (!isRecord(json)) throw new EnabledFileUnreadableError(file);
	if (json.enabled !== undefined && !isRecord(json.enabled)) {
		throw new EnabledFileUnreadableError(file);
	}
	return json as Doc;
}

/** Read-only view: id -> entry. An unreadable file reads as "nothing enabled". */
export async function readEnabled(
	file: string,
): Promise<Record<string, EnabledEntry>> {
	try {
		const doc = parseDoc(await readRaw(file), file);
		const out: Record<string, EnabledEntry> = {};
		for (const [id, entry] of Object.entries(doc.enabled ?? {})) {
			if (isRecord(entry) && typeof entry.sha256 === "string") {
				out[id] = entry as EnabledEntry;
			}
		}
		return out;
	} catch {
		return {};
	}
}

const queues = new Map<string, Promise<unknown>>();

/** Serializes writers inside this process (per file); other processes are handled by the compare-before-rename retry. */
function serialized<T>(file: string, job: () => Promise<T>): Promise<T> {
	const previous = queues.get(file) ?? Promise.resolve();
	const next = previous.then(job, job);
	queues.set(
		file,
		next.catch(() => undefined),
	);
	return next;
}

async function mutate(
	file: string,
	change: (enabled: Record<string, EnabledEntry>) => void,
): Promise<void> {
	await fs.mkdir(path.dirname(file), { recursive: true });
	for (let attempt = 0; attempt < 6; attempt++) {
		const before = await readRaw(file);
		const doc = parseDoc(before, file);
		const enabled: Record<string, EnabledEntry> = { ...(doc.enabled ?? {}) };
		change(enabled);
		const next = `${JSON.stringify({ ...doc, version: doc.version ?? 1, enabled }, null, 2)}\n`;
		if (next === before) return;
		const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
		await fs.writeFile(tmp, next, { mode: 0o600 });
		try {
			// Someone else wrote since we read: start over from their version.
			if ((await readRaw(file)) !== before) continue;
			await fs.rename(tmp, file);
			return;
		} finally {
			await fs.rm(tmp, { force: true });
		}
	}
	throw new Error("plugins-enabled.json keeps changing; try again");
}

/** Consent to one exact manifest hash. Keeps `enabledAt` when the same hash is already enabled. */
export function enablePlugin(
	file: string,
	id: string,
	sha256: string,
	now: () => Date = () => new Date(),
): Promise<void> {
	return serialized(file, () =>
		mutate(file, (enabled) => {
			const existing = enabled[id];
			if (existing?.sha256 === sha256) return;
			enabled[id] = {
				...(existing ?? {}),
				sha256,
				enabledAt: now().toISOString(),
			};
		}),
	);
}

/** Withdraws consent (removes the entry; no other entry is touched). */
export function disablePlugin(file: string, id: string): Promise<void> {
	return serialized(file, () =>
		mutate(file, (enabled) => {
			delete enabled[id];
		}),
	);
}
