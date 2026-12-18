import { useStoreValue } from "@simplestack/store/react";
import { useCallback, useMemo } from "react";
import { NAV_VIEW_LABEL } from "../documentTable/NavViewIcon";
import { pluginScreenSeenId } from "../documentTable/navNewEntries";
import { useNavNewEntries } from "../documentTable/useNavNewEntries";
import { useNavViewSwitcher } from "../documentTable/useNavViewSwitcher";
import {
	pluginViewKey,
	type ViewChoice,
	type ViewChoiceSources,
} from "../lib/viewChoices";
import {
	activePluginScreenStore,
	openPluginScreen,
} from "../plugins/pluginScreenStore";
import { usePluginScreensState } from "../plugins/usePluginScreens";

/**
 * The view sources and the select action for the command bar, taken from the
 * same hooks the left view bar uses so a palette pick has every side effect a
 * click has (new-dot cleared, hidden view restored, plugin screen left,
 * selection persisted).
 */
export function useCommandBarViews() {
	const { activeKey, hidden, inlineEntries, selectEntry, selectInline } =
		useNavViewSwitcher();
	const { screens, loaded } = usePluginScreensState();
	const activePlugin = useStoreValue(activePluginScreenStore);
	const newScreens = useNavNewEntries(
		"plugins",
		loaded
			? screens.map((entry) =>
					pluginScreenSeenId(entry.pluginId, entry.screen.id),
				)
			: null,
		activePlugin
			? pluginScreenSeenId(activePlugin.pluginId, activePlugin.screenId)
			: null,
	);

	const sources = useMemo<ViewChoiceSources>(
		() => ({
			builtIns: inlineEntries.flatMap((entry) =>
				entry.kind === "builtin"
					? [{ view: entry.view, label: NAV_VIEW_LABEL[entry.view] }]
					: [],
			),
			hidden,
			saved: inlineEntries.flatMap((entry) =>
				entry.kind === "saved"
					? [{ id: entry.id, name: entry.name, icon: entry.icon }]
					: [],
			),
			plugins: screens.map(({ pluginId, pluginName, screen }) => ({
				pluginId,
				pluginName,
				screenId: screen.id,
				title: screen.title,
			})),
			activeKey: activePlugin
				? pluginViewKey(activePlugin.pluginId, activePlugin.screenId)
				: activeKey,
		}),
		[activeKey, activePlugin, hidden, inlineEntries, screens],
	);

	const pluginIcons = useMemo(
		() =>
			new Map(
				screens.map(({ pluginId, screen, icon }) => [
					pluginViewKey(pluginId, screen.id),
					icon,
				]),
			),
		[screens],
	);

	const selectView = useCallback(
		(choice: ViewChoice) => {
			const { target } = choice;
			if (target.kind === "builtin") selectInline(target.view);
			else if (target.kind === "saved")
				selectEntry({
					key: `saved:${target.id}`,
					kind: "saved",
					id: target.id,
					name: target.name,
					...(target.icon ? { icon: target.icon } : {}),
				});
			else {
				newScreens.markSeen(
					pluginScreenSeenId(target.pluginId, target.screenId),
				);
				// Unlike the bar's toggle, picking the open screen keeps it open.
				if (!choice.current)
					openPluginScreen({
						pluginId: target.pluginId,
						screenId: target.screenId,
					});
			}
		},
		[newScreens, selectEntry, selectInline],
	);

	return { sources, pluginIcons, selectView };
}
