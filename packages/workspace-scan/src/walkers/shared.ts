import path from "node:path";
import { relativeWithin } from "../file-discovery.js";

/**
 * Mirrors `apps/desktop/src/lib/filePath.ts`'s `isHiddenSidebarFolderName`.
 * Duplicated here (rather than imported) because this package is pure Node
 * and must not depend on the desktop app — keep the two in sync if the Mac
 * app's hidden-folder rule ever changes.
 */
export function isHiddenSidebarFolderName(name: string): boolean {
	return name === ".hubble" || name === ".mdly" || name.endsWith(".assets");
}

export function toWorkspaceRelativePath(
	absolutePath: string,
	workspaceRoot: string,
): string {
	const relative = relativeWithin(workspaceRoot, absolutePath);
	return path.sep === "/" ? relative : relative.split(path.sep).join("/");
}
