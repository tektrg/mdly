import { useStoreValue } from "@simplestack/store/react";
import { useEffect, useRef } from "react";
import {
	DocumentPaneBody,
	type DocumentPaneBodyProps,
} from "../components/MainPanel";
import { desktopApi } from "../desktopApi";
import { flushOutgoingEdits, loadPath } from "../store/actions";
import { viewerStore } from "../store/state";

export type PluginDocumentPaneProps = Omit<
	DocumentPaneBodyProps,
	"isSingleFile" | "status" | "error" | "currentPath"
>;

/** Selection to editor within this budget (UI never waits); a held arrow key coalesces into the last row. */
export const EDITOR_SELECT_DELAY_MS = 40;

/**
 * mdly's real markdown editor beside a plugin screen's list. The file goes
 * through the same path every document uses (`loadPath` + `viewerStore`), so
 * autosave, the safe write (it refuses to overwrite a file that changed on
 * disk), external-change handling and revision history are the document
 * view's, not a copy. The screen stays open (`keepPluginScreen`).
 */
export function PluginEditorPane({
	path,
	detail,
	pane,
}: {
	path: string;
	/** The row's `detail` text, shown as a strip above the editor. */
	detail?: string;
	pane: PluginDocumentPaneProps;
}) {
	const status = useStoreValue(viewerStore, (v) => v.status);
	const error = useStoreValue(viewerStore, (v) => v.error);
	const currentPath = useStoreValue(viewerStore, (v) => v.currentPath);

	// Warm path: the document view already holds this file, so nothing to load.
	const warm = useRef(false);
	useEffect(() => {
		const v = viewerStore.get();
		if (v.currentPath === path && v.status === "ready") {
			warm.current = true;
			return;
		}
		const wait = warm.current ? EDITOR_SELECT_DELAY_MS : 0;
		warm.current = true;
		let cancelled = false;
		const timer = window.setTimeout(() => {
			void (async () => {
				await desktopApi.grantPluginPreview(path);
				if (cancelled) return;
				await loadPath(path, { keepPluginScreen: true, historyAction: "skip" });
			})();
		}, wait);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [path]);

	// Leaving the pane (row deselected, screen closed) never drops an unsaved edit.
	useEffect(
		() => () => {
			void flushOutgoingEdits(null);
		},
		[],
	);

	return (
		<div
			data-document-pane
			data-plugin-editor-pane={path}
			className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
		>
			{detail ? (
				<pre
					data-plugin-detail-strip
					className="m-0 max-h-24 shrink-0 overflow-y-auto whitespace-pre-wrap break-words border-b border-border/60 font-sans text-[11px] leading-4 text-muted-foreground [padding-block:0.5rem] [padding-inline:0.75rem]"
				>
					{detail}
				</pre>
			) : null}
			<DocumentPaneBody
				{...pane}
				isSingleFile={false}
				status={status}
				error={error}
				currentPath={currentPath}
			/>
		</div>
	);
}
