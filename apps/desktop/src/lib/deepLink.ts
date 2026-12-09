import type { DeepLink } from "../desktopApi/types";

export type DeepLinkDeps = {
	currentWorkspace(): string | null;
	openWorkspace(path: string): Promise<boolean>;
	openDocument(absolutePath: string): Promise<void>;
	savedViews(workspace: string): readonly { id: string; name: string }[];
	selectSavedView(id: string): void;
	selectBuiltInView(view: "recent" | "folder" | "tag"): void;
	/** Waits for the next tick; views load after the workspace opens. */
	wait(ms: number): Promise<void>;
};

const BUILT_IN = ["recent", "folder", "tag"] as const;
const VIEW_WAIT_MS = 100;
const VIEW_WAIT_TRIES = 30;

/**
 * Applies an `mdly://open` link: switch workspace (if given and different),
 * then pick the view (saved view by name, case-insensitive, or id; else a
 * built-in), then open the document. Returns false when nothing could apply.
 */
export async function applyDeepLink(
	link: DeepLink,
	deps: DeepLinkDeps,
): Promise<boolean> {
	if (link.workspace && link.workspace !== deps.currentWorkspace()) {
		if (!(await deps.openWorkspace(link.workspace))) return false;
	}
	const workspace = deps.currentWorkspace();
	if (!workspace) return false;
	if (link.view) {
		const wanted = link.view.toLocaleLowerCase();
		const builtIn = BUILT_IN.find((id) => id === wanted);
		if (builtIn) {
			deps.selectBuiltInView(builtIn);
		} else {
			let match: { id: string } | undefined;
			for (let i = 0; i < VIEW_WAIT_TRIES && !match; i++) {
				match = deps
					.savedViews(workspace)
					.find(
						(view) =>
							view.id === link.view || view.name.toLocaleLowerCase() === wanted,
					);
				if (!match) await deps.wait(VIEW_WAIT_MS);
			}
			if (match) deps.selectSavedView(match.id);
		}
	}
	if (link.path) {
		await deps.openDocument(`${workspace.replace(/\/+$/, "")}/${link.path}`);
	}
	return true;
}
