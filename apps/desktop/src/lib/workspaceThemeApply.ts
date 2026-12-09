/**
 * Renderer side of the workspace theme: applies the main process's validated
 * CSS (`desktop:workspace-theme-*`) as one `<style>` element, and caches the
 * last one so the next launch paints themed (no default-colour flash).
 */
import { store } from "@simplestack/store";
import { desktopApi } from "../desktopApi";
import type { WorkspaceThemeState } from "../desktopApi/types";
import { workspacePathStore } from "../store/state";

const STYLE_ID = "mdly-workspace-theme";
const CACHE_KEY = "mdly.workspaceTheme.lastCss";

/** What Settings → Appearance shows; null = no workspace or not loaded. */
export const workspaceThemeStore = store<WorkspaceThemeState | null>(null);

export function applyWorkspaceThemeCss(css: string) {
	let element = document.getElementById(STYLE_ID);
	if (!css) {
		element?.remove();
	} else {
		if (!element) {
			element = document.createElement("style");
			element.id = STYLE_ID;
		}
		element.textContent = css;
		// Last in <head> so it wins ties with the app stylesheets.
		document.head.appendChild(element);
	}
	try {
		if (css) localStorage.setItem(CACHE_KEY, css);
		else localStorage.removeItem(CACHE_KEY);
	} catch {
		// Storage unavailable: only the launch flash is lost.
	}
}

/** Before first paint: re-apply last launch's theme (CSS we generated ourselves from validated values). */
export function applyCachedWorkspaceTheme() {
	try {
		const css = localStorage.getItem(CACHE_KEY);
		if (css) applyWorkspaceThemeCss(css);
	} catch {
		// ignore
	}
}

function show(state: WorkspaceThemeState | null) {
	workspaceThemeStore.set(state);
	applyWorkspaceThemeCss(state?.css ?? "");
}

/** Follows the active workspace for the life of the window. */
export function startWorkspaceThemeSync() {
	const api = desktopApi;
	if (!api?.watchWorkspaceTheme) return;
	let current: string | null = null;
	// Main keeps one theme watch per window (the latest request), so every
	// push is for the workspace this window follows.
	api.onWorkspaceThemeChanged?.((state) => {
		if (current !== null) show(state);
	});
	const follow = (next: string | null | undefined) => {
		const workspacePath = next ?? null;
		if (workspacePath === current) return;
		current = workspacePath;
		if (!workspacePath) {
			show(null);
			return;
		}
		api.watchWorkspaceTheme?.(workspacePath).then(
			(state) => {
				if (current === workspacePath) show(state);
			},
			(error) => console.error("Workspace theme failed to load:", error),
		);
	};
	follow(workspacePathStore.get());
	workspacePathStore.subscribe(follow);
}

export async function resetWorkspaceTheme() {
	const workspacePath = workspacePathStore.get();
	if (workspacePath) await desktopApi?.resetWorkspaceTheme?.(workspacePath);
}
