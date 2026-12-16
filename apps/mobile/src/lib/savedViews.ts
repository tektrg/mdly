import {
	evaluateSavedView,
	readSavedViews,
	type ViewDoc,
	type ViewResult,
	type ViewsList,
} from "@mdly/saved-views";
import NetInfo from "@react-native-community/netinfo";
import { useEffect, useRef, useState } from "react";
import { propsToFill, toViewDocs } from "../model/viewDocs";
import { useWorkspaceSync } from "./appState";
import { docBody, viewDocRows } from "./cache";
import { VIEWS_PATH } from "./workspaceSync";

/** The workspace's saved views, from the cached `.hubble/views.json` (offline-first). */
export function useSavedViews(ws: string): ViewsList | null {
	const { dataVersion } = useWorkspaceSync(ws);
	const [list, setList] = useState<ViewsList | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: dataVersion is the "cache changed" signal; re-read on it
	useEffect(() => {
		let live = true;
		void docBody(ws, VIEWS_PATH).then((row) => {
			if (live) setList(readSavedViews(row?.content ?? null));
		});
		return () => {
			live = false;
		};
	}, [ws, dataVersion]);
	return list;
}

export type ViewScreenState =
	| { kind: "loading" }
	| { kind: "missing" }
	| { kind: "unsupported"; name: string; viewType: string }
	| {
			kind: "ready";
			name: string;
			viewType: "table" | "board";
			result: ViewResult;
			filling: boolean;
	  };

/**
 * One view evaluated over the cached notes. Paints from cache; when online,
 * fetches front matter the phone lacks (or has outdated) for notes in this
 * view, once per open, then re-evaluates.
 */
export function useViewResult(ws: string, viewId: string): ViewScreenState {
	const { sync, dataVersion } = useWorkspaceSync(ws);
	const list = useSavedViews(ws);
	const [docs, setDocs] = useState<{ docs: ViewDoc[]; fill: string[] } | null>(
		null,
	);
	const [filling, setFilling] = useState(false);
	const filled = useRef(false);

	// biome-ignore lint/correctness/useExhaustiveDependencies: dataVersion is the "cache changed" signal; re-read on it
	useEffect(() => {
		let live = true;
		void viewDocRows(ws).then((rows) => {
			if (live) setDocs({ docs: toViewDocs(rows), fill: propsToFill(rows) });
		});
		return () => {
			live = false;
		};
	}, [ws, dataVersion]);

	const entry =
		list?.status === "ok" ? list.views.find((v) => v.id === viewId) : undefined;
	const [result, setResult] = useState<ViewResult | null>(null);
	useEffect(() => {
		if (!entry || entry.kind === "unsupported" || !docs) return;
		// Off the gesture frame: a big workspace evaluates after paint.
		const id = setTimeout(
			() => setResult(evaluateSavedView(entry.view, docs.docs)),
			0,
		);
		return () => clearTimeout(id);
	}, [entry, docs]);

	useEffect(() => {
		if (filled.current || !sync || !result || !docs) return;
		const inView = new Set([
			...result.unsynced,
			...result.rows.map((r) => r.path),
		]);
		const wanted = docs.fill.filter((p) => inView.has(p));
		filled.current = true;
		if (wanted.length === 0) return;
		void (async () => {
			if ((await NetInfo.fetch()).isConnected === false) return;
			setFilling(true);
			try {
				await sync.fillProps(wanted);
			} catch {
				// Offline mid-way or server error: the cached view stays; next open retries.
			} finally {
				setFilling(false);
			}
		})();
	}, [sync, result, docs]);

	if (list === null) return { kind: "loading" };
	if (!entry) return { kind: "missing" };
	if (entry.kind === "unsupported")
		return { kind: "unsupported", name: entry.name, viewType: entry.viewType };
	if (!result) return { kind: "loading" };
	return {
		kind: "ready",
		name: entry.name,
		viewType: entry.kind,
		result,
		filling,
	};
}
