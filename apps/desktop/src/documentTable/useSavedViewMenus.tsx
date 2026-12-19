import { useStoreValue } from "@simplestack/store/react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { desktopApi } from "../desktopApi";
import type { AgentScopeWatcher } from "../desktopApi/types";
import { workspacePathStore } from "../store/state";
import {
	deleteSavedView,
	renameSavedView,
	reorderSavedViews,
	setSavedViewIcon,
} from "./documentTableStore";
import { navEntryLabel } from "./NavViewIcon";
import type { NavSwitcherEntry } from "./navSwitcherEntries";
import { SavedViewContextMenu } from "./SavedViewControls";
import { SavedViewIconPicker } from "./SavedViewIconPicker";
import { stepTarget } from "./viewReorderDrag";

/** Menu rows: this view's watchers, then folder watchers of the workspace. */
function watcherRows(all: readonly AgentScopeWatcher[], viewId: string) {
	return all
		.filter((w) => w.target.kind === "folder" || w.target.viewId === viewId)
		.map((w) => ({
			id: w.id,
			label:
				w.target.kind === "folder"
					? `${w.name} · folder ${w.target.path.split("/").pop()}`
					: `${w.name} · ${w.machine}`,
			stoppable: w.via === "mcp",
		}));
}

/**
 * Saved views R2, shared by every view switcher (the list header and the left
 * view bar): the right-click menu of a saved view (rename / change icon /
 * delete with undo), its icon picker, and which view is being renamed. The
 * caller places the rename box (`renaming`) where it fits and renders `menus`
 * once.
 */
export function useSavedViewMenus(entries: readonly NavSwitcherEntry[]) {
	// The right-clicked saved icon (menu anchor) and the one being renamed.
	const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(
		null,
	);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const workspacePath = useStoreValue(workspacePathStore) ?? null;
	const [watchers, setWatchers] = useState<AgentScopeWatcher[]>([]);
	const menuOpen = menu !== null;
	useEffect(() => {
		if (!menuOpen || !workspacePath || !desktopApi?.agentScopeList) return;
		let alive = true;
		void desktopApi
			.agentScopeList(workspacePath)
			.then((list) => alive && setWatchers(list))
			.catch(() => undefined);
		return () => {
			alive = false;
		};
	}, [menuOpen, workspacePath]);
	const [iconPicker, setIconPicker] = useState<{
		id: string;
		anchor: HTMLElement;
	} | null>(null);
	const savedEntry = (id: string | null | undefined) =>
		entries.find(
			(candidate) => candidate.kind === "saved" && candidate.id === id,
		);
	const savedName = (id: string | null | undefined) => {
		const entry = savedEntry(id);
		return entry ? navEntryLabel(entry) : "";
	};
	const pickerEntry = savedEntry(iconPicker?.id);
	const savedOrder = entries.flatMap((entry) =>
		entry.kind === "saved" ? [entry.id] : [],
	);
	/** Menu "Move up"/"Move down" for the right-clicked view; undefined at an edge. */
	const moveAction = (direction: -1 | 1) => {
		const id = menu?.id;
		if (!id) return undefined;
		const before = stepTarget(savedOrder, id, direction);
		if (before === undefined) return undefined;
		return () => {
			setMenu(null);
			reorderSavedViews(id, before);
		};
	};

	const openSavedViewMenu = (id: string, anchor: HTMLElement) =>
		setMenu({ id, anchor });

	const renamingName = renamingId ? savedName(renamingId) : "";
	/** The view being renamed, while it still exists; null otherwise. */
	const renaming =
		renamingId && renamingName
			? {
					id: renamingId,
					name: renamingName,
					commit: (name: string) => {
						const result = renameSavedView(renamingId, name);
						if (result.ok) setRenamingId(null);
						return result;
					},
					cancel: () => setRenamingId(null),
				}
			: null;

	const menus = (
		<>
			<SavedViewContextMenu
				anchor={menu?.anchor ?? null}
				name={savedName(menu?.id ?? null)}
				onClose={() => setMenu(null)}
				onMoveUp={moveAction(-1)}
				onMoveDown={moveAction(1)}
				watchers={menu ? watcherRows(watchers, menu.id) : []}
				onStopWatcher={(id) => {
					if (!workspacePath) return;
					setWatchers((list) => list.filter((w) => w.id !== id));
					void desktopApi
						.agentScopeRemove(workspacePath, id)
						.then(() => toast("Agent stopped watching"))
						.catch(() => undefined);
				}}
				onRename={() => {
					const id = menu?.id;
					setMenu(null);
					// Open the name box after the menu has closed and settled focus,
					// or the closing menu's focus move would blur (cancel) it.
					if (id) setTimeout(() => setRenamingId(id), 0);
				}}
				onChangeIcon={() => {
					const current = menu;
					setMenu(null);
					// After the menu closes, or its focus return would steal the search box.
					if (current) setTimeout(() => setIconPicker(current), 0);
				}}
				onDelete={() => {
					const undo = menu ? deleteSavedView(menu.id) : null;
					setMenu(null);
					// One toast id: a second delete replaces it (undo = latest only).
					if (undo) {
						toast("View deleted", {
							id: "saved-view-deleted",
							duration: 5000,
							action: {
								label: "Undo",
								onClick: () => {
									undo();
								},
							},
						});
					}
				}}
			/>
			<SavedViewIconPicker
				anchor={pickerEntry ? (iconPicker?.anchor ?? null) : null}
				name={pickerEntry ? navEntryLabel(pickerEntry) : ""}
				current={pickerEntry?.kind === "saved" ? pickerEntry.icon : undefined}
				onClose={() => setIconPicker(null)}
				onSelect={(icon) => {
					if (iconPicker) setSavedViewIcon(iconPicker.id, icon);
					setIconPicker(null);
				}}
			/>
		</>
	);

	return { openSavedViewMenu, renaming, menus };
}
