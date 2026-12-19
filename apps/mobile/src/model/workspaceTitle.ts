/** The title a workspace screen shows: its display name, the raw id only when no name is known. */
export function workspaceTitle(
	name: string | null | undefined,
	id: string,
): string {
	const trimmed = name?.trim();
	return trimmed ? trimmed : id;
}
