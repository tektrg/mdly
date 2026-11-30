import { basename } from "./filePath";

const APP_WINDOW_TITLE = "mdly";

function workspaceNameForPath(workspacePath: string | null): string {
	if (!workspacePath) return "";
	const segments = workspacePath.split(/[\\/]+/).filter(Boolean);
	return segments[segments.length - 1]?.trim() ?? "";
}

export function windowTitleForPath(
	currentPath: string | null,
	workspacePath: string | null = null,
): string {
	const parts = [APP_WINDOW_TITLE];
	const fileName = currentPath ? basename(currentPath).trim() : "";
	if (fileName) parts.push(fileName);
	const workspaceName = workspaceNameForPath(workspacePath);
	if (workspaceName) parts.push(workspaceName);
	return parts.join(" - ");
}
