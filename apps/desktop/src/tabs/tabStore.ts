import { store } from "@simplestack/store";
import {
	EMPTY_TABS,
	normalizeTabs,
	reduceTabs,
	type TabAction,
	type TabsState,
} from "./tabModel";

/**
 * The renderer's mirror of this window's tabs. The main process owns them
 * (`electron/tabHost.ts`); here every action is applied at once (UI never
 * waits) and sent to main with a sequence number. Main's echo carries the
 * highest sequence it folded in, so the mirror = main's state + the actions
 * main has not seen yet. Same pure reducer on both sides, so they converge.
 */
export const tabsStore = store<TabsState>(EMPTY_TABS);
/** False in single-file windows and before a workspace is attached: no tabs. */
export const tabsEnabledStore = store<boolean>(false);

type Pending = { seq: number; action: TabAction };
let seq = 0;
let pending: Pending[] = [];
let attachGeneration = 0;

type TabsBridge = {
	tabsAttach?: (workspace: string | null) => Promise<unknown>;
	tabsDispatch?: (action: TabAction, seq: number) => void;
};
const bridge = (): TabsBridge | undefined =>
	(globalThis as { window?: { desktopApi?: TabsBridge } }).window?.desktopApi;

export function tabsEnabled(): boolean {
	return tabsEnabledStore.get();
}

/** Applies a tab action now and tells the main process. No-ops are dropped. */
export function dispatchTab(action: TabAction): TabsState {
	const before = tabsStore.get();
	if (!tabsEnabled()) return before;
	const next = reduceTabs(before, action);
	if (next === before) return before;
	seq += 1;
	pending.push({ seq, action });
	tabsStore.set(next);
	bridge()?.tabsDispatch?.(action, seq);
	return next;
}

export type TabsPayload = {
	state: unknown;
	ack: number | null;
	reveal: boolean;
};

/** Main's echo: the mirror becomes main's state + the actions main has not folded in yet. */
export function receiveTabs(payload: TabsPayload): void {
	const confirmed = normalizeTabs(payload.state);
	const ack = payload.ack;
	if (ack !== null) pending = pending.filter((p) => p.seq > ack);
	const next = pending.reduce(
		(state, p) => reduceTabs(state, p.action),
		confirmed,
	);
	tabsStore.set(next);
}

/**
 * A window switched to a workspace (or a single file: `workspace` null and
 * tabs off). Loads that workspace's tabs for this window from main.
 */
export async function attachTabs(workspace: string | null): Promise<void> {
	const generation = ++attachGeneration;
	pending = [];
	tabsEnabledStore.set(false);
	tabsStore.set(EMPTY_TABS);
	const attach = bridge()?.tabsAttach;
	if (!attach) {
		// Older preload / tests: tabs still work in memory for a workspace.
		tabsEnabledStore.set(workspace !== null);
		return;
	}
	const state = await attach(workspace).catch(() => EMPTY_TABS);
	if (generation !== attachGeneration) return;
	tabsStore.set(normalizeTabs(state));
	tabsEnabledStore.set(workspace !== null);
}

// ── Scroll memory ───────────────────────────────────────────────────
// Switching tabs reloads the note into the one editor; its scroll position
// comes back from here so a switch lands where the reader left off.

const scrollByPath = new Map<string, number>();
let scrollContainer: HTMLElement | null = null;

export function setTabScrollContainer(element: HTMLElement | null) {
	scrollContainer = element;
}

export function rememberTabScroll(path: string | null) {
	if (!path || !scrollContainer) return;
	scrollByPath.set(path, scrollContainer.scrollTop);
	if (scrollByPath.size > 500) {
		const oldest = scrollByPath.keys().next().value;
		if (oldest !== undefined) scrollByPath.delete(oldest);
	}
}

export function restoreTabScroll(path: string) {
	const top = scrollByPath.get(path);
	if (top === undefined) return;
	const raf = globalThis.requestAnimationFrame;
	if (!raf) return;
	// Two frames: the editor mounts its content on the first.
	raf(() =>
		raf(() => {
			if (scrollContainer) scrollContainer.scrollTop = top;
		}),
	);
}

export function renameTabScroll(from: string, to: string) {
	const top = scrollByPath.get(from);
	if (top === undefined) return;
	scrollByPath.delete(from);
	scrollByPath.set(to, top);
}
