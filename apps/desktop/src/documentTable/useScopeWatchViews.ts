import { useStoreValue } from "@simplestack/store/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { desktopApi } from "../desktopApi";
import { workspacePathStore, workspaceStore } from "../store/state";
import { buildDocumentRows, withPropertyValues } from "./documentTableView";
import { usePropertyModel } from "./properties/usePropertyModel";
import { publishedScopeViews } from "./scopeWatchViews";
import { useWorkspaceDocumentViews } from "./useDocumentTableRows";

/**
 * Publishes the open workspace's saved views to the main process for agent
 * scope watches (`mdly watch --view`, MCP `watch_scope`): names always,
 * matched docs only for watched views, re-sent as docs/props change. Idle
 * work, debounced, and only sent when the result changed.
 */
export function useScopeWatchViews(): void {
	const workspacePath = useStoreValue(workspacePathStore) ?? null;
	const files = useStoreValue(workspaceStore, (workspace) => workspace.files);
	const { saved } = useWorkspaceDocumentViews();
	const { fields, valuesByPath, statsByPath } = usePropertyModel();
	const [watched, setWatched] = useState<ReadonlySet<string>>(new Set());
	const lastSent = useRef("");

	useEffect(() => {
		if (!workspacePath || !desktopApi?.agentScopeWatchedViews) return;
		let alive = true;
		const load = () =>
			void desktopApi
				.agentScopeWatchedViews(workspacePath)
				.then((ids) => alive && setWatched(new Set(ids)))
				.catch(() => undefined);
		load();
		// CLI watchers come and go without telling us: re-ask now and then.
		const timer = setInterval(load, 10_000);
		const off = desktopApi.onAgentScopeChanged?.(load);
		return () => {
			alive = false;
			clearInterval(timer);
			off?.();
		};
	}, [workspacePath]);

	const views = useMemo(
		() =>
			workspacePath
				? publishedScopeViews(
						saved,
						watched,
						watched.size > 0
							? withPropertyValues(
									buildDocumentRows(files, workspacePath),
									valuesByPath,
									statsByPath,
								)
							: [],
						fields,
					)
				: null,
		[workspacePath, saved, watched, files, valuesByPath, statsByPath, fields],
	);

	useEffect(() => {
		if (!workspacePath || !views || !desktopApi?.agentScopeSetViews) return;
		const timer = setTimeout(() => {
			const body = JSON.stringify([workspacePath, views]);
			if (body === lastSent.current) return;
			lastSent.current = body;
			void desktopApi
				.agentScopeSetViews(workspacePath, views)
				.catch(() => undefined);
		}, 1_000);
		return () => clearTimeout(timer);
	}, [workspacePath, views]);
}
