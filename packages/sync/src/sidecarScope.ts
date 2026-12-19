import { commentLogSlotOf } from "@mdly/doc-comments";
/**
 * Step 1 fence (codename tombstone-then-403-fence): keeps hidden `.mdly`
 * sidecar rows out of the note/asset sync paths.
 *
 * WHY: a remote `.mdly/comments/x 2.jsonl` row gets pulled, then on the next
 * run looks locally deleted because both walkers prune `.mdly`, then
 * `execute()` calls `backend.softDeleteFile` with no try/catch, the worker
 * slot invariant returns 403, and desktop sync dies permanently. The fence
 * below makes such rows cause zero ops instead.
 *
 * Scope split (deliberate, two widths):
 * - `isSidecarPath` (BROAD fence): anything under `.mdly/`. This is what the
 *   sync loop wires in — every remote `.mdly` row is ignored, so no current
 *   or future sidecar kind can ever become a fatal tombstone op.
 * - `isSyncedSidecarPath` (NARROW allowlist): only
 *   `.mdly/comments/**\/*.jsonl` + `.mdly/history/index*.jsonl`. Revision
 *   blobs (`.mdly/history/objects/**`) never leave the Mac. Wired in Step 3,
 *   not yet.
 */

/** Every sidecar path lives under this workspace-relative prefix. */
export const SIDECAR_PREFIX = ".mdly/";

/**
 * Broad fence predicate: true for any path inside `.mdly/` (plus the bare
 * `.mdly` dir entry itself). Case-sensitive — matches the walkers' pruning,
 * which compares the exact folder name `.mdly`.
 */
export function isSidecarPath(path: string): boolean {
	const normalized = path.replace(/\\/g, "/");
	return (
		normalized === ".mdly" ||
		normalized.startsWith(SIDECAR_PREFIX) ||
		SYNCED_HUBBLE_FILES.includes(normalized)
	);
}

/**
 * The workspace's saved views (mdly saved-views R24): the one `.hubble` file
 * cloud sync carries, so views travel with the folder. Exact path only —
 * `.hubble/config.json` and `views.json.corrupt-*` backups stay local.
 */
export const VIEWS_FILE_PATH = ".hubble/views.json";

/**
 * The workspace's field settings (`review:` options, notify flags). Synced so
 * mdly Mobile offers the same review values as the Mac. Edited on the Mac
 * only; when both sides changed, the Mac's copy wins (see sync.ts).
 */
export const SCHEMA_FILE_PATH = ".hubble/schema.json";

/**
 * The workspace's look (`theme.json`: colours, fonts, spacing, radius) so
 * mdly Mobile follows the Mac. Edited on the Mac only; the Mac's copy wins,
 * and deleting it on the Mac deletes it everywhere (the phone goes back to
 * defaults). The reader validates it again: the file is untrusted.
 */
export const THEME_FILE_PATH = ".hubble/theme.json";

/** Every `.hubble` file sync carries, by exact path (config.json never). */
export const SYNCED_HUBBLE_FILES: readonly string[] = [
	VIEWS_FILE_PATH,
	SCHEMA_FILE_PATH,
	THEME_FILE_PATH,
];

/** Workspace-relative prefix for per-document comment logs. */
const COMMENTS_PREFIX = ".mdly/comments/";

/** Workspace-relative prefix for the note path→id map shards. */
const HISTORY_PREFIX = ".mdly/history/";

/**
 * Narrow allowlist predicate: true only for the sidecar kinds cloud sync
 * will ever carry — comment logs at any depth under `.mdly/comments/` plus
 * the history index shards directly under `.mdly/history/`. Everything else
 * under `.mdly/` (revision blobs, config, locks) stays local forever.
 */
export function isSyncedSidecarPath(path: string): boolean {
	const normalized = path.replace(/\\/g, "/");
	if (SYNCED_HUBBLE_FILES.includes(normalized)) return true;
	if (
		normalized.startsWith(COMMENTS_PREFIX) &&
		normalized.length > COMMENTS_PREFIX.length
	) {
		return normalized.toLowerCase().endsWith(".jsonl");
	}
	if (normalized.startsWith(HISTORY_PREFIX)) {
		const rest = normalized.slice(HISTORY_PREFIX.length);
		// Top level only (`index*.jsonl`): no nested shards, no objects dir.
		if (rest.includes("/")) return false;
		return /^index[^/]*\.jsonl$/i.test(rest);
	}
	return false;
}

/**
 * Slot owning a comment log — the shared grammar the server invariant uses
 * (`@mdly/doc-comments`): `undefined` not a comment log, `null` canonical
 * (desktop/CLI), `number` the browser/phone registered for that slot.
 */
export { commentLogSlotOf };

/**
 * True for the synced sidecars THIS device (desktop/CLI, slotless) may
 * push: the canonical comment log plus the history index shards. Slotted
 * browser siblings are never pushable here — the server would reject them,
 * correctly — and unsynced sidecars are never pushable anywhere.
 */
export function isPushableSidecarPath(path: string): boolean {
	if (!isSyncedSidecarPath(path)) return false;
	const slot = commentLogSlotOf(path);
	if (slot === undefined) return true; // history index: no slot invariant
	return slot === null; // canonical: pushable; slotted sibling: not
}
