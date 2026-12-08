/**
 * "New" dots on nav entries (saved views, plugin screens): pure seen-set
 * logic. An entry is new while its stable id is missing from the workspace's
 * seen set for its source. Built-in views have no id here, so never get a dot.
 *
 * Each source baselines on its own: the first time a source's list is known
 * for a workspace (no seen list stored yet), every current entry is marked
 * seen, so an update or a first-opened workspace never lights everything up.
 */

export type NavSeenSource = "views" | "plugins";

/** One workspace's seen ids, per source. A missing source = not baselined. */
export type NavSeenState = Partial<Record<NavSeenSource, string[]>>;

/**
 * Ids of deleted entries are kept up to this many beyond the current count
 * before pruning. Pruning eagerly would be wrong: a views file briefly read as
 * missing/empty while an agent rewrites it would wipe the set and light up
 * every view on the next read.
 */
export const NAV_SEEN_PRUNE_SLACK = 50;

export function pluginScreenSeenId(pluginId: string, screenId: string) {
	return `${pluginId}/${screenId}`;
}

export function isNavEntryNew(
	state: NavSeenState | undefined,
	source: NavSeenSource,
	id: string,
): boolean {
	const seen = state?.[source];
	return seen !== undefined && !seen.includes(id);
}

/** Marks one id seen; returns `state` itself when nothing changes. */
export function markNavEntrySeen(
	state: NavSeenState | undefined,
	source: NavSeenSource,
	id: string,
): NavSeenState | undefined {
	const seen = state?.[source];
	if (seen === undefined || seen.includes(id)) return state;
	return { ...state, [source]: [...seen, id] };
}

/**
 * One step against the source's current list: baseline when never seen,
 * otherwise mark the active entry seen (it is in view, by any path) and prune
 * deleted ids once they pile up. Returns `state` itself when nothing changes,
 * so callers can skip the write.
 */
export function reconcileNavSeen(
	state: NavSeenState | undefined,
	source: NavSeenSource,
	currentIds: readonly string[],
	activeId: string | null,
): NavSeenState | undefined {
	const seen = state?.[source];
	if (seen === undefined) {
		return { ...state, [source]: [...new Set(currentIds)] };
	}
	let next = seen;
	if (
		activeId !== null &&
		currentIds.includes(activeId) &&
		!next.includes(activeId)
	) {
		next = [...next, activeId];
	}
	if (next.length > currentIds.length + NAV_SEEN_PRUNE_SLACK) {
		next = next.filter((id) => currentIds.includes(id));
	}
	return next === seen ? state : { ...state, [source]: next };
}

/** Persisted-shape guard: keeps string ids per known source. */
export function sanitizeNavSeenEntries(
	value: unknown,
): Record<string, NavSeenState> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const out: Record<string, NavSeenState> = {};
	for (const [workspacePath, raw] of Object.entries(
		value as Record<string, unknown>,
	)) {
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
		const state: NavSeenState = {};
		for (const source of ["views", "plugins"] as const) {
			const ids = (raw as Record<string, unknown>)[source];
			if (Array.isArray(ids)) {
				state[source] = [
					...new Set(ids.filter((id): id is string => typeof id === "string")),
				];
			}
		}
		out[workspacePath] = state;
	}
	return out;
}
