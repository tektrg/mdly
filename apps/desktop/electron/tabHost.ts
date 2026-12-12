/**
 * Main-process owner of every window's document tabs (`src/tabs/tabModel.ts`).
 *
 * Why main owns them: the agent MCP tools and the AppleScript bridge must read
 * and change tabs without a round trip through a renderer. The renderer keeps
 * an optimistic mirror (`src/tabs/tabStore.ts`) and sends each action with a
 * sequence number; every resulting state is echoed back with `ack` so the
 * mirror can rebase its still-unacknowledged actions on it. Actions from
 * main (agent, AppleScript) are echoed with `ack: null` and `reveal: true`
 * when they switched the current tab, so the renderer shows that note.
 *
 * Persistence: one JSON file, keyed `<workspace>#<slot>` where slot is the
 * window's ordinal among windows on that workspace — so the first window of a
 * workspace gets its tabs back after relaunch, the second window its own.
 * No Electron imports: tested headless in `tabHost.test.ts`.
 */
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
	EMPTY_TABS,
	normalizeTabs,
	reduceTabs,
	type TabAction,
	type TabsState,
} from "../src/tabs/tabModel";

export type TabsPayload = {
	state: TabsState;
	/** Highest renderer action sequence number folded into `state`, or null. */
	ack: number | null;
	/** True when main switched the current tab and the renderer should show it. */
	reveal: boolean;
};

type WindowTabs = {
	key: string | null;
	workspace: string | null;
	state: TabsState;
	/** Highest renderer sequence number applied, echoed on every payload. */
	lastSeq: number | null;
};

export type TabHostOptions = {
	/** Absolute path of the persistence file; null = memory only (tests). */
	file: string | null;
	send: (windowId: number, payload: TabsPayload) => void;
	/** After any change (attach, detach, action): AppleScript's snapshot refresh. */
	onChange?: () => void;
	persistDelayMs?: number;
};

export type TabHost = ReturnType<typeof createTabHost>;

export function createTabHost(options: TabHostOptions) {
	const windows = new Map<number, WindowTabs>();
	let persisted: Record<string, TabsState> = {};
	if (options.file) {
		try {
			const raw = JSON.parse(fsSync.readFileSync(options.file, "utf8"));
			if (raw && typeof raw === "object") {
				for (const [key, value] of Object.entries(raw)) {
					persisted[key] = normalizeTabs(value);
				}
			}
		} catch {
			persisted = {};
		}
	}

	let persistTimer: ReturnType<typeof setTimeout> | null = null;
	let writing: Promise<void> = Promise.resolve();
	const writeNow = () => {
		if (!options.file) return Promise.resolve();
		const file = options.file;
		const body = JSON.stringify(persisted);
		writing = writing
			.then(async () => {
				await fs.mkdir(path.dirname(file), { recursive: true });
				const tmp = `${file}.tmp`;
				await fs.writeFile(tmp, body, "utf8");
				await fs.rename(tmp, file);
			})
			.catch((error) => console.error("Failed to save tabs", error));
		return writing;
	};
	const schedulePersist = () => {
		if (!options.file) return;
		if (persistTimer) clearTimeout(persistTimer);
		persistTimer = setTimeout(() => {
			persistTimer = null;
			void writeNow();
		}, options.persistDelayMs ?? 300);
	};
	const remember = (entry: WindowTabs) => {
		if (!entry.key) return;
		// Recently closed tabs are a session convenience, not worth a relaunch.
		persisted[entry.key] = { ...entry.state, closed: [] };
		schedulePersist();
	};

	function slotKey(windowId: number, workspace: string): string {
		const taken = new Set<string>();
		for (const [id, entry] of windows) {
			if (id !== windowId && entry.key) taken.add(entry.key);
		}
		let slot = 0;
		while (taken.has(`${workspace}#${slot}`)) slot += 1;
		return `${workspace}#${slot}`;
	}

	return {
		/**
		 * A window opened a workspace (or a single file: `workspace` null, tabs
		 * are session-only and the strip stays hidden). Returns its tabs.
		 */
		attach(windowId: number, workspace: string | null): TabsState {
			const previous = windows.get(windowId);
			if (previous && previous.workspace === workspace && workspace !== null) {
				return previous.state;
			}
			const key = workspace ? slotKey(windowId, workspace) : null;
			const state = key ? (persisted[key] ?? EMPTY_TABS) : EMPTY_TABS;
			windows.set(windowId, { key, workspace, state, lastSeq: null });
			options.onChange?.();
			return state;
		},

		detach(windowId: number) {
			windows.delete(windowId);
			options.onChange?.();
		},

		get(windowId: number): TabsState | null {
			return windows.get(windowId)?.state ?? null;
		},

		workspaceOf(windowId: number): string | null {
			return windows.get(windowId)?.workspace ?? null;
		},

		/** A renderer action (`seq` set) or a main-originated one (`seq` null). */
		dispatch(
			windowId: number,
			action: TabAction,
			seq: number | null = null,
		): TabsState | null {
			const entry = windows.get(windowId);
			if (!entry) return null;
			const before = entry.state;
			entry.state = reduceTabs(before, action);
			if (seq !== null) entry.lastSeq = seq;
			if (entry.state !== before) remember(entry);
			options.send(windowId, {
				state: entry.state,
				ack: entry.lastSeq,
				reveal: seq === null && entry.state.activeId !== before.activeId,
			});
			if (entry.state !== before) options.onChange?.();
			return entry.state;
		},

		/** Writes any pending change now (app quit). */
		flush(): Promise<void> {
			if (persistTimer) {
				clearTimeout(persistTimer);
				persistTimer = null;
				return writeNow();
			}
			return writing;
		},
	};
}
