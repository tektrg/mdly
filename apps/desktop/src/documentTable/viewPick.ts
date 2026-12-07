/**
 * What picking a view does. A plugin screen covers the document area while
 * the view underneath stays "active", so picking ANY view (even the active
 * one) must at least leave the screen.
 */
export type ViewPickAction = "ignore" | "leave-screen" | "select";

export function viewPickAction(
	targetKey: string,
	activeKey: string | null,
	pluginScreenOpen: boolean,
): ViewPickAction {
	if (targetKey !== activeKey) return "select";
	return pluginScreenOpen ? "leave-screen" : "ignore";
}
