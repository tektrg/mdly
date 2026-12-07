import { useCallback, useEffect, useReducer, useRef } from "react";
import { desktopApi } from "../desktopApi";
import type { PluginScreenRow } from "../desktopApi/types";

/** One status owner per load: exactly one of these at a time. */
export type ScreenLoad =
	| { status: "loading" }
	| {
			status: "ready";
			rows: PluginScreenRow[];
			title?: string;
			/** A reload is running: the old rows stay (selection, scroll and the open editor survive a refresh). */
			refreshing?: boolean;
	  }
	| { status: "error"; error: string };

export type ScreenLoadEvent =
	| { type: "start" }
	| { type: "done"; rows: PluginScreenRow[]; title?: string }
	| { type: "fail"; error: string };

export function reduceScreenLoad(
	state: ScreenLoad,
	event: ScreenLoadEvent,
): ScreenLoad {
	switch (event.type) {
		case "start":
			return state.status === "ready"
				? { ...state, refreshing: true }
				: { status: "loading" };
		case "done":
			return { status: "ready", rows: event.rows, title: event.title };
		case "fail":
			return { status: "error", error: event.error };
	}
}

/**
 * Runs one screen level (the list, or a row's drill-down) in the main process.
 * The newest request wins: a slow answer for an older request is dropped, so
 * Refresh or a quick Back never shows stale rows.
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
