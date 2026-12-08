import { useEffect } from "react";
import { desktopApi } from "../desktopApi";
import { documentTableViewStore } from "../documentTable/documentTableStore";
import {
	getSavedViews,
	savedViewsStore,
} from "../documentTable/documentViewsFileStore";
import { activePluginScreenStore } from "../plugins/pluginScreenStore";
import { viewerStore, workspacePathStore } from "../store/state";
import { buildScreenSnapshot, type ScreenSnapshot } from "./screenSnapshot";

/** Trailing debounce for every publish: selection drags and scrolling fire far faster. */
export const SCREEN_PUBLISH_DEBOUNCE_MS = 300;

const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";

/** The heading at (or last above) the top of the scroll container. */
function topHeading(container: HTMLElement): string | null {
	const top = container.getBoundingClientRect().top + 8;
	let found: string | null = null;
	for (const heading of container.querySelectorAll(HEADING_SELECTOR)) {
		if (heading.getBoundingClientRect().top > top) break;
		found = heading.textContent?.trim() || found;
	}
	return found;
}

function readScroll(container: HTMLElement | null) {
	if (!container?.isConnected) return null;
	const range = container.scrollHeight - container.clientHeight;
	return {
		percent: range > 0 ? (container.scrollTop / range) * 100 : 0,
		topHeading: topHeading(container),
	};
}

/** Selected text, only when it lies inside the note's scroll container. */
function readSelection(container: HTMLElement | null): string | null {
	if (!container) return null;
	const selection = document.getSelection();
	if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
		return null;
	}
	const anchor = selection.getRangeAt(0).commonAncestorContainer;
	return container.contains(anchor) ? selection.toString() : null;
}

/** The view's display type ("table", "board"...); `layout` itself is an object of column settings. */
function viewTypeOf(view: unknown): string | undefined {
	const v = view as { viewType?: unknown; layout?: { viewType?: unknown } };
	const type = v?.viewType ?? v?.layout?.viewType;
	return typeof type === "string" ? type : undefined;
}

function snapshotNow(container: HTMLElement | null): ScreenSnapshot {
	const workspaceRoot = workspacePathStore.get() ?? null;
	const tableView = documentTableViewStore.get();
	const saved = tableView.activeSavedViewId
		? getSavedViews(workspaceRoot).find(
				(view) => view.id === tableView.activeSavedViewId,
			)
		: undefined;
	const plugin = activePluginScreenStore.get();
	return buildScreenSnapshot({
		workspaceRoot,
		notePath: viewerStore.get().requestedPath,
		plugin,
		savedView: saved
			? { id: saved.id, name: saved.name, layout: viewTypeOf(saved) }
			: null,
		unsavedLayout: viewTypeOf(tableView),
		filter: tableView.filter,
		selectionText: readSelection(container),
		scroll: readScroll(container),
		now: Date.now(),
	});
}

/**
 * Keeps the main process's "what the human sees" snapshot current for the
 * `get_screen` agent tool. Everything is debounced and fire-and-forget, so it
 * never blocks typing, scrolling or selecting; identical snapshots aren't resent.
 */
export function useScreenSnapshotPublisher(
	scrollContainer: HTMLElement | null,
) {
	useEffect(() => {
		if (typeof desktopApi?.setScreenSnapshot !== "function") return;
		let timer: ReturnType<typeof setTimeout> | null = null;
		let lastKey = "";
		const publish = () => {
			timer = null;
			const snapshot = snapshotNow(scrollContainer);
			const { updatedAt: _ignored, ...rest } = snapshot;
			const key = JSON.stringify(rest);
			if (key === lastKey) return;
			lastKey = key;
			void desktopApi.setScreenSnapshot(snapshot).catch(() => {
				lastKey = "";
			});
		};
		const schedule = () => {
			if (timer !== null) clearTimeout(timer);
			timer = setTimeout(publish, SCREEN_PUBLISH_DEBOUNCE_MS);
		};
		schedule();
		const unsubscribers = [
			workspacePathStore.subscribe(schedule),
			viewerStore.subscribe(schedule),
			documentTableViewStore.subscribe(schedule),
			savedViewsStore.subscribe(schedule),
			activePluginScreenStore.subscribe(schedule),
		];
		document.addEventListener("selectionchange", schedule);
		scrollContainer?.addEventListener("scroll", schedule, { passive: true });
		return () => {
			if (timer !== null) clearTimeout(timer);
			for (const off of unsubscribers) off();
			document.removeEventListener("selectionchange", schedule);
			scrollContainer?.removeEventListener("scroll", schedule);
		};
	}, [scrollContainer]);
}
