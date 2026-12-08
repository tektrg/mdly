import { useStoreValue } from "@simplestack/store/react";
import { useEffect } from "react";
import { cn } from "../lib/utils";
import { workspacePathStore, workspaceStore } from "../store/state";
import {
	isNavEntryNew,
	markNavEntrySeen,
	type NavSeenSource,
	type NavSeenState,
	reconcileNavSeen,
} from "./navNewEntries";

function writeSeen(
	workspacePath: string,
	step: (state: NavSeenState | undefined) => NavSeenState | undefined,
) {
	const current = workspaceStore.get().navSeenEntries[workspacePath];
	const next = step(current);
	if (next === current || next === undefined) return;
	workspaceStore.set((state) => ({
		...state,
		navSeenEntries: { ...state.navSeenEntries, [workspacePath]: next },
	}));
}

/**
 * The one hook every nav surface uses for "new" dots. `currentIds` is null
 * while the source's list is not known yet (views file loading, plugin list
 * not fetched): no baseline, no dots until then. The active entry is marked
 * seen whatever made it active.
 */
export function useNavNewEntries(
	source: NavSeenSource,
	currentIds: readonly string[] | null,
	activeId: string | null,
) {
	const workspacePath = useStoreValue(workspacePathStore) ?? null;
	const seen = useStoreValue(workspaceStore, (workspace) =>
		workspacePath ? workspace.navSeenEntries[workspacePath] : undefined,
	);
	const idsKey = currentIds === null ? null : currentIds.join("\n");
	// biome-ignore lint/correctness/useExhaustiveDependencies: idsKey stands for currentIds
	useEffect(() => {
		if (!workspacePath || currentIds === null) return;
		writeSeen(workspacePath, (state) =>
			reconcileNavSeen(state, source, currentIds, activeId),
		);
	}, [workspacePath, source, idsKey, activeId]);
	return {
		isNew: (id: string) =>
			currentIds !== null &&
			id !== activeId &&
			isNavEntryNew(seen, source, id),
		markSeen: (id: string) => {
			if (workspacePath)
				writeSeen(workspacePath, (state) =>
					markNavEntrySeen(state, source, id),
				);
		},
	};
}

/** Suffix for the button's aria-label (which overrides its text content). */
export function newEntryLabelSuffix(isNew: boolean) {
	return isNew ? ", new" : "";
}

/**
 * The dot itself: top-end corner of a `relative` icon button, faded out when
 * cleared. Pair with `newEntryLabelSuffix` on the button's aria-label.
 */
export function NewEntryDot({ show }: { show: boolean }) {
	return (
		<span
				aria-hidden="true"
				data-nav-new-dot={show ? "" : undefined}
				className={cn(
					"pointer-events-none absolute end-0.5 top-0.5 size-1.5 rounded-full bg-primary transition-opacity duration-200 ease-out motion-reduce:transition-none",
					show ? "opacity-100" : "opacity-0",
				)}
			/>
	);
}
