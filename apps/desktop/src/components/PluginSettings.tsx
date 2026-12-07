import { useCallback, useEffect, useState } from "react";
import { desktopApi } from "../desktopApi";
import type { PluginSummary } from "../desktopApi/types";
import { PluginIcon } from "../plugins/PluginIcon";
import {
	contributionSummary,
	lastRunSummary,
	permissionLabel,
	pluginState,
} from "../plugins/pluginSettingsModel";
import { setupWebmcpBridge, teardownWebmcpBridge } from "../webmcp";
import { SettingsSection } from "./SettingsDialog";

/**
 * Settings > Plugins: every plugin installed in the shared theindie plugin
 * folder, with what it may do and an on/off switch. Turning one on approves
 * its exact current manifest and permissions (File Views sees the same
 * choice: the consent file is shared).
 */
export function PluginSettings() {
	const [plugins, setPlugins] = useState<PluginSummary[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);

	const refresh = useCallback(() => {
		desktopApi
			.listPlugins()
			.then(setPlugins)
			.catch((caught) =>
				setError(caught instanceof Error ? caught.message : String(caught)),
			);
	}, []);

	useEffect(() => {
		refresh();
		return desktopApi.onPluginsChanged(refresh);
	}, [refresh]);

	const toggle = async (plugin: PluginSummary, enabled: boolean) => {
		setBusyId(plugin.id);
		setError(null);
		try {
			setPlugins(await desktopApi.setPluginEnabled(plugin.id, enabled));
			// The agent tool list changed: republish it to the WebMCP bridge if it is live.
			const access = await desktopApi.getAgentAccessState();
			if (access.enabled) {
				teardownWebmcpBridge();
				await setupWebmcpBridge();
			}
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : String(caught));
		} finally {
			setBusyId(null);
		}
	};

	return (
		<SettingsSection
			title="Plugins"
			description="Add-ons from your theindie plugins folder. A plugin runs with your own permissions, so turn on only ones you trust."
		>
			<div className="flex flex-col gap-2">
				{plugins === null ? (
					<span className="text-[11px] text-muted-foreground">Loading</span>
				) : plugins.length === 0 ? (
					<span className="text-[11px] text-muted-foreground">
						No plugins installed.
					</span>
				) : (
					plugins.map((plugin) => (
						<PluginRow
							key={plugin.id}
							plugin={plugin}
							busy={busyId === plugin.id}
							onToggle={(enabled) => void toggle(plugin, enabled)}
						/>
					))
				)}
				{error ? (
					<span className="text-[11px] leading-4 text-destructive">
						{error}
					</span>
				) : null}
			</div>
		</SettingsSection>
	);
}

function PluginRow({
	plugin,
	busy,
	onToggle,
}: {
	plugin: PluginSummary;
	busy: boolean;
	onToggle: (enabled: boolean) => void;
}) {
	const state = pluginState(plugin);
	const contributes = contributionSummary(plugin);
	const lastRun = lastRunSummary(plugin);
	return (
		<div
			data-plugin-row={plugin.id}
			className="flex flex-col gap-1.5 rounded-mdly-control bg-foreground/[0.04] [padding-block:0.625rem] [padding-inline:0.75rem]"
		>
			<label className="flex items-start justify-between gap-4">
				<span className="flex min-w-0 flex-col gap-0.5">
					<span className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
						<span className="text-muted-foreground">
							<PluginIcon icon={plugin.icon} />
						</span>
						{plugin.name}
					</span>
					{plugin.description ? (
						<span className="text-[11px] leading-4 text-muted-foreground">
							{plugin.description}
						</span>
					) : null}
				</span>
				<input
					aria-label={`Turn ${plugin.name} on`}
					checked={state === "on"}
					className="mt-0.5 size-4 shrink-0 cursor-pointer [accent-color:var(--ring)]"
					disabled={busy || state === "ignored"}
					onChange={(event) => onToggle(event.currentTarget.checked)}
					type="checkbox"
				/>
			</label>
			{state === "ignored" ? (
				<span className="text-[11px] leading-4 text-destructive">
					Ignored: {plugin.error}
				</span>
			) : null}
			{state === "needs-approval" ? (
				<span className="text-[11px] leading-4 text-destructive">
					This plugin changed since you turned it on. Review what it may do,
					then turn it on again.
				</span>
			) : null}
			{plugin.permissions.length > 0 ? (
				<span className="text-[11px] leading-4 text-muted-foreground">
					May: {plugin.permissions.map(permissionLabel).join(", ")}
				</span>
			) : (
				<span className="text-[11px] leading-4 text-muted-foreground">
					Asks for no file permissions.
				</span>
			)}
			{contributes ? (
				<span className="text-[11px] leading-4 text-muted-foreground">
					Adds: {contributes}
				</span>
			) : null}
			{lastRun ? (
				<span
					className={
						plugin.lastRun?.status === "ok"
							? "text-[11px] leading-4 text-muted-foreground"
							: "text-[11px] leading-4 text-destructive"
					}
				>
					{lastRun}
				</span>
			) : null}
		</div>
	);
}
