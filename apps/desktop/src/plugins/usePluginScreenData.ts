import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { desktopApi } from "../desktopApi";
import type { PluginScreenRow } from "../desktopApi/types";
import type { ChildLoad } from "./pluginScreenModel";

/** One status owner per load: exactly one of these at a time. */
export type ScreenLoad =
	| { status: "loading" }
	| {
			status: "ready";
			rows: PluginScreenRow[];
			title?: string;
			/** A reload is running: the old rows stay (selection, scroll and the open editor survive a refresh). */
			refreshing?: boolean;
			/** The last refresh failed; the rows shown are the last good ones. */
			refreshError?: string;
	  }
	| { status: "error"; error: string };

export type ScreenLoadEvent =
	| { type: "start" }
	/** Last good rows from the main-process cache, shown while the plugin runs. */
	| { type: "cached"; rows: PluginScreenRow[]; title?: string }
	| { type: "done"; rows: PluginScreenRow[]; title?: string }
	| { type: "fail"; error: string };

export function reduceScreenLoad(
	state: ScreenLoad,
	event: ScreenLoadEvent,
): ScreenLoad {
	switch (event.type) {
		case "start":
			return state.status === "ready"
				? { ...state, refreshing: true, refreshError: undefined }
				: { status: "loading" };
		case "cached":
			// Only fills an empty screen: fresh rows (or an error) always win.
			return state.status === "loading"
				? {
						status: "ready",
						rows: event.rows,
						title: event.title,
						refreshing: true,
					}
				: state;
		case "done":
			return { status: "ready", rows: event.rows, title: event.title };
		case "fail":
			// Stale rows beat an error page: keep them and say the refresh failed.
			return state.status === "ready"
				? { ...state, refreshing: false, refreshError: event.error }
				: { status: "error", error: event.error };
	}
}

/**
 * Runs one screen level (the list, or a row's drill-down) in the main process.
 * The newest request wins: a slow answer for an older request is dropped, so
 * Refresh or a quick Back never shows stale rows.
 *
 * Stale-while-revalidate: on a fresh mount the main process's last good rows
 * (memory or disk cache) show at once as ready + refreshing, while the plugin
 * runs; its answer then swaps in.
 */
export function usePluginScreenData(
	pluginId: string,
	screenId: string,
	level: "list" | "open",
	rowId: string | null,
) {
	const [state, dispatch] = useReducer(reduceScreenLoad, { status: "loading" });
	const latest = useRef(0);

	const load = useCallback(() => {
		const request = ++latest.current;
		dispatch({ type: "start" });
		desktopApi
			.peekPluginScreen(pluginId, screenId, level, rowId ?? undefined)
			.then((cached) => {
				if (request !== latest.current || !cached) return;
				dispatch({ type: "cached", rows: cached.rows, title: cached.title });
			})
			.catch(() => {});
		desktopApi
			.runPluginScreen(pluginId, screenId, level, rowId ?? undefined)
			.then((outcome) => {
				if (request !== latest.current) return;
				if (outcome.ok === true) {
					dispatch({
						type: "done",
						rows: outcome.data.rows,
						title: outcome.data.title,
					});
				} else {
					dispatch({ type: "fail", error: outcome.error });
				}
			})
			.catch((error: unknown) => {
				if (request !== latest.current) return;
				dispatch({
					type: "fail",
					error: error instanceof Error ? error.message : String(error),
				});
			});
	}, [pluginId, screenId, level, rowId]);

	useEffect(() => {
		load();
		return () => {
			latest.current++;
		};
	}, [load]);

	return { state, reload: load };
}

/**
 * Children of expanded list rows: each row's `open` level, fetched once on
 * first expand and cached while the screen is open. `reset` drops the cache
 * (a list refresh); expanded rows then fetch again.
 */
export function usePluginRowChildren(
	pluginId: string,
	screenId: string,
	expanded: ReadonlySet<string>,
	enabled: boolean,
) {
	const [children, setChildren] = useState<ReadonlyMap<string, ChildLoad>>(
		() => new Map(),
	);
	const generation = useRef(0);
	const set = useCallback(
		(id: string, load: ChildLoad | null) =>
			setChildren((prev) => {
				const next = new Map(prev);
				if (load) next.set(id, load);
				else next.delete(id);
				return next;
			}),
		[],
	);

	useEffect(() => {
		if (!enabled) return;
		for (const id of expanded) {
			if (children.has(id)) continue;
			const gen = generation.current;
			set(id, { status: "loading" });
			desktopApi
				.runPluginScreen(pluginId, screenId, "open", id)
				.then((outcome) => {
					if (gen !== generation.current) return;
					set(
						id,
						outcome.ok === true
							? { status: "ready", rows: outcome.data.rows }
							: { status: "error", error: outcome.error },
					);
				})
				.catch((error: unknown) => {
					if (gen !== generation.current) return;
					set(id, {
						status: "error",
						error: error instanceof Error ? error.message : String(error),
					});
				});
		}
	}, [enabled, expanded, children, pluginId, screenId, set]);

	useEffect(
		() => () => {
			generation.current++;
		},
		[],
	);

	/** Fetch one row's children again (the error row's retry). */
	const retry = useCallback((id: string) => set(id, null), [set]);
	const reset = useCallback(() => {
		generation.current++;
		setChildren(new Map());
	}, []);
	return { children, retry, reset };
}
