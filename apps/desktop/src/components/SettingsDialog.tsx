import { Modal } from "@hubble.md/ui";
import { useStoreValue } from "@simplestack/store/react";
import {
	type ComponentType,
	createContext,
	type KeyboardEvent,
	type ReactNode,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { desktopApi } from "../desktopApi";
import type {
	CloudSyncStatus,
	CloudSyncWorkspaceState,
	SyncProgress,
} from "../desktopApi/types";
import {
	CONTRAST_PREFERENCES,
	type ContrastPreference,
	type EditorFontPreference,
	HEADING_FONT_OPTIONS,
	isHeadingFontPreference,
	SYSTEM_EDITOR_FONT_PREFERENCE,
	THEME_PREFERENCES,
	type ThemePreference,
} from "../lib/theme";
import { cn } from "../lib/utils";
import {
	resetWorkspaceTheme,
	workspaceThemeStore,
} from "../lib/workspaceThemeApply";
import {
	setContrastPreference,
	setEditorFontPreference,
	setHeadingFontPreference,
	setShowViewBar,
	setSourceRetentionPreference,
	setThemePreference,
} from "../store/actions";
import type { SourceRetentionPreference } from "../store/persistence";
import {
	contrastPreferenceStore,
	editorFontPreferenceStore,
	headingFontPreferenceStore,
	showViewBarStore,
	sourceRetentionPreferenceStore,
	themePreferenceStore,
	workspaceStore,
} from "../store/state";
import { CloudSyncReviewDialog } from "./CloudSyncReviewDialog";
import { FilesScopeSettings } from "./FilesScopeSettings";
import {
	GitignoredSkippedLine,
	GitignoredSyncSettings,
	useCloudSyncGitignored,
} from "./GitignoredSyncSettings";

export type SettingsPaneGroup = "main" | "footer";

export type SettingsPane = {
	id: string;
	title: string;
	icon: ComponentType<{ className?: string }>;
	/** IndieSettings groups: "footer" panes (Updates/About) sit last, after a gap. */
	group?: SettingsPaneGroup;
	content: ReactNode;
};

// Last-opened pane, kept for the app session (module scope, not persisted).
let lastSettingsPaneId: string | null = null;

/** IndieSettings order: main panes first, footer panes last; keeps input order within a group. */
export function orderSettingsPanes(panes: SettingsPane[]): SettingsPane[] {
	return [
		...panes.filter((pane) => pane.group !== "footer"),
		...panes.filter((pane) => pane.group === "footer"),
	];
}

const SettingsPaneTitleContext = createContext<string | null>(null);

export function SettingsDialog({
	open,
	onOpenChange,
	panes,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	panes: SettingsPane[];
}) {
	const ordered = orderSettingsPanes(panes);
	const [selectedId, setSelectedId] = useState<string | null>(
		lastSettingsPaneId,
	);
	const selected =
		ordered.find((pane) => pane.id === selectedId) ?? ordered[0] ?? null;
	const navRefs = useRef(new Map<string, HTMLButtonElement>());
	const baseId = useId();

	const select = (id: string) => {
		lastSettingsPaneId = id;
		setSelectedId(id);
	};

	const onNavKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (!selected) return;
		const index = ordered.indexOf(selected);
		let next: number | null = null;
		if (event.key === "ArrowDown") next = (index + 1) % ordered.length;
		else if (event.key === "ArrowUp")
			next = (index - 1 + ordered.length) % ordered.length;
		else if (event.key === "Home") next = 0;
		else if (event.key === "End") next = ordered.length - 1;
		if (next === null) return;
		event.preventDefault();
		const pane = ordered[next];
		if (!pane) return;
		select(pane.id);
		navRefs.current.get(pane.id)?.focus();
	};

	return (
		<Modal
			open={open}
			onOpenChange={onOpenChange}
			title="Settings"
			className="h-140 max-w-3xl"
		>
			<div className="flex h-full min-h-0 gap-4">
				<div
					role="tablist"
					aria-orientation="vertical"
					aria-label="Settings sections"
					className="flex w-48 shrink-0 flex-col gap-1 overflow-y-auto max-sm:w-auto"
					onKeyDown={onNavKeyDown}
				>
					{ordered.map((pane, index) => {
						const isActive = pane === selected;
						const Icon = pane.icon;
						const footerStart =
							pane.group === "footer" &&
							ordered[index - 1]?.group !== "footer" &&
							index > 0;
						return (
							<button
								key={pane.id}
								ref={(node) => {
									if (node) navRefs.current.set(pane.id, node);
									else navRefs.current.delete(pane.id);
								}}
								type="button"
								role="tab"
								id={`${baseId}-tab-${pane.id}`}
								aria-selected={isActive}
								aria-controls={`${baseId}-panel`}
								tabIndex={isActive ? 0 : -1}
								title={pane.title}
								onClick={() => select(pane.id)}
								className={cn(
									"flex h-8 shrink-0 items-center gap-2 rounded-mdly-control px-2 text-left text-xs font-medium outline-hidden transition-[background-color,color] duration-150 ease-snappy focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20 motion-reduce:transition-none max-sm:justify-center",
									footerStart && "mt-auto",
									isActive
										? "bg-selected text-selected-foreground"
										: "text-muted-foreground hover:bg-accent hover:text-foreground",
								)}
							>
								<Icon className="size-4 shrink-0" aria-hidden />
								<span className="truncate max-sm:sr-only">{pane.title}</span>
							</button>
						);
					})}
				</div>
				{selected ? (
					<div
						role="tabpanel"
						id={`${baseId}-panel`}
						aria-labelledby={`${baseId}-tab-${selected.id}`}
						className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto pe-2"
					>
						<h2 className="m-0 text-base font-semibold">{selected.title}</h2>
						<SettingsPaneTitleContext.Provider value={selected.title}>
							<div className="flex flex-col gap-4">{selected.content}</div>
						</SettingsPaneTitleContext.Provider>
					</div>
				) : null}
			</div>
		</Modal>
	);
}

export function SettingsSection({
	title,
	description,
	children,
}: {
	title: string;
	description?: string;
	children: ReactNode;
}) {
	// The pane already shows its title; don't repeat it on a same-named section.
	const paneTitle = useContext(SettingsPaneTitleContext);
	const showTitle = paneTitle?.toLowerCase() !== title.toLowerCase();
	return (
		<section className="flex flex-col gap-3" aria-label={title}>
			{showTitle || description ? (
				<div className="flex flex-col gap-1">
					{showTitle ? (
						<h3 className="text-sm font-semibold">{title}</h3>
					) : null}
					{description ? (
						<p className="text-xs text-muted-foreground">{description}</p>
					) : null}
				</div>
			) : null}
			<div>{children}</div>
		</section>
	);
}

const themePreferenceLabels: Record<ThemePreference, string> = {
	system: "System",
	light: "Light",
	dark: "Dark",
};

const contrastPreferenceLabels: Record<ContrastPreference, string> = {
	soft: "Soft",
	standard: "Standard",
	crisp: "Crisp",
};

const segmentedControlItemClassName =
	"inline-flex h-7 min-w-14 items-center justify-center rounded-mdly-control px-2 text-[11px] font-medium text-muted-foreground transition-[color,background-color,box-shadow] duration-[var(--default-transition-duration)] ease-snappy select-none peer-checked:bg-card peer-checked:text-foreground peer-focus-visible:ring-1 peer-focus-visible:ring-ring/40 peer-focus-visible:outline-hidden";

const fallbackEditorFontFamilies = [
	"Avenir Next",
	"Georgia",
	"Helvetica Neue",
	"Menlo",
	"Monaco",
	"New York",
	"SF Mono",
	"Times New Roman",
];

function contrastPreferenceFromSliderValue(value: string): ContrastPreference {
	const preference = CONTRAST_PREFERENCES[Number(value)];
	return preference ?? "standard";
}

function contrastPreferenceToSliderValue(preference: ContrastPreference) {
	return CONTRAST_PREFERENCES.indexOf(preference);
}

function normalizeFontFamilies(fontFamilies: string[]) {
	return [
		...new Set(fontFamilies.map((family) => family.trim()).filter(Boolean)),
	].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

function useEditorFontFamilies(selectedFont: EditorFontPreference) {
	const [fontFamilies, setFontFamilies] = useState(() =>
		normalizeFontFamilies(fallbackEditorFontFamilies),
	);
	const [loading, setLoading] = useState(false);
	const [osFontsLoaded, setOsFontsLoaded] = useState(false);

	useEffect(() => {
		if (typeof window.queryLocalFonts !== "function") return;

		let cancelled = false;
		setLoading(true);
		void window
			.queryLocalFonts()
			.then((fonts) => {
				if (cancelled) return;
				const families = normalizeFontFamilies(
					fonts.map((font) => font.family),
				);
				if (families.length > 0) {
					setFontFamilies(families);
					setOsFontsLoaded(true);
				}
			})
			.catch(() => {
				// Keep the fallback list when the OS/browser denies font access.
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});

		return () => {
			cancelled = true;
		};
	}, []);

	return {
		fontFamilies: useMemo(() => {
			if (selectedFont === SYSTEM_EDITOR_FONT_PREFERENCE) return fontFamilies;
			if (osFontsLoaded) return fontFamilies;
			return normalizeFontFamilies([...fontFamilies, selectedFont]);
		}, [fontFamilies, osFontsLoaded, selectedFont]),
		loading,
		osFontsLoaded,
	};
}

export function AppearanceSettings() {
	const themePreference = useStoreValue(themePreferenceStore);
	const contrastPreference = useStoreValue(contrastPreferenceStore);
	const editorFontPreference = useStoreValue(editorFontPreferenceStore);
	const headingFontPreference = useStoreValue(headingFontPreferenceStore);
	const showViewBar = useStoreValue(showViewBarStore);
	const contrastLabel = contrastPreferenceLabels[contrastPreference];
	const {
		fontFamilies,
		loading: editorFontsLoading,
		osFontsLoaded,
	} = useEditorFontFamilies(editorFontPreference);

	useEffect(() => {
		if (!osFontsLoaded) return;
		if (editorFontPreference === SYSTEM_EDITOR_FONT_PREFERENCE) return;
		if (fontFamilies.includes(editorFontPreference)) return;
		setEditorFontPreference(SYSTEM_EDITOR_FONT_PREFERENCE);
	}, [editorFontPreference, fontFamilies, osFontsLoaded]);

	return (
		<SettingsSection title="Appearance">
			<div className="flex flex-wrap items-end gap-4">
				<fieldset className="inline-grid grid-cols-3 rounded-mdly-control bg-muted/50 p-0.5">
					<legend className="sr-only">Theme</legend>
					{THEME_PREFERENCES.map((preference) => {
						return (
							<label
								className="relative inline-flex cursor-pointer"
								key={preference}
							>
								<input
									checked={preference === themePreference}
									className="peer sr-only"
									name="theme-preference"
									onChange={() => setThemePreference(preference)}
									type="radio"
									value={preference}
								/>
								<span className={segmentedControlItemClassName}>
									{themePreferenceLabels[preference]}
								</span>
							</label>
						);
					})}
				</fieldset>
				<label className="flex min-w-48 flex-col gap-1.5">
					<span className="flex items-center justify-between gap-3 text-[11px] font-medium text-muted-foreground">
						Contrast
						<output className="tabular-nums text-foreground">
							{contrastLabel}
						</output>
					</span>
					<input
						aria-valuetext={contrastLabel}
						className="h-7 w-48 cursor-pointer [accent-color:var(--ring)]"
						max={CONTRAST_PREFERENCES.length - 1}
						min={0}
						onChange={(event) =>
							setContrastPreference(
								contrastPreferenceFromSliderValue(event.currentTarget.value),
							)
						}
						step={1}
						type="range"
						value={contrastPreferenceToSliderValue(contrastPreference)}
					/>
					<span
						aria-hidden="true"
						className="grid w-48 grid-cols-3 text-[10px] leading-none text-muted-foreground"
					>
						<span>Soft</span>
						<span className="text-center">Standard</span>
						<span className="text-right">Crisp</span>
					</span>
				</label>
				<label className="flex min-w-64 flex-col gap-1.5">
					<span className="flex items-center justify-between gap-3 text-[11px] font-medium text-muted-foreground">
						Editor font
						{editorFontsLoading ? (
							<span className="font-normal">Loading</span>
						) : null}
					</span>
					<select
						className="h-8 w-64 rounded-full bg-mdly-control px-2 text-[11px] text-foreground outline-hidden transition-[border-color,box-shadow] duration-[var(--default-transition-duration)] ease-snappy focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20"
						onChange={(event) =>
							setEditorFontPreference(event.currentTarget.value)
						}
						value={editorFontPreference}
					>
						<option value={SYSTEM_EDITOR_FONT_PREFERENCE}>System</option>
						{fontFamilies.map((fontFamily) => (
							<option key={fontFamily} value={fontFamily}>
								{fontFamily}
							</option>
						))}
					</select>
				</label>
				<label className="flex min-w-64 flex-col gap-1.5">
					<span className="text-[11px] font-medium text-muted-foreground">
						Heading font
					</span>
					<select
						className="h-8 w-64 rounded-full bg-mdly-control px-2 text-[11px] text-foreground outline-hidden transition-[border-color,box-shadow] duration-[var(--default-transition-duration)] ease-snappy focus-visible:ring-[3px] focus-visible:ring-mdly-ink/20"
						onChange={(event) => {
							const value = event.currentTarget.value;
							if (isHeadingFontPreference(value)) {
								setHeadingFontPreference(value);
							}
						}}
						value={headingFontPreference}
					>
						{HEADING_FONT_OPTIONS.map((option) => (
							<option key={option.id} value={option.id}>
								{option.label}
							</option>
						))}
					</select>
				</label>
			</div>
			<p className="text-[11px] leading-4 text-muted-foreground [margin-block-start:0.5rem]">
				Editor and heading fonts show on your phone when you are signed in to
				sync. Teammates keep their own.
			</p>
			<label className="flex items-start justify-between gap-4 rounded-mdly-control bg-foreground/[0.04] [padding-block:0.625rem] [padding-inline:0.75rem] [margin-block-start:1rem]">
				<span className="flex min-w-0 flex-col gap-1">
					<span className="text-[11px] font-medium text-foreground">
						Show views as a left bar
					</span>
					<span className="text-[11px] leading-4 text-muted-foreground">
						Lists every view as an icon at the window's left edge, in place of
						the sidebar and the switcher above the list.
					</span>
				</span>
				<input
					type="checkbox"
					data-setting="show-view-bar"
					className="mt-0.5 size-4 shrink-0 cursor-pointer [accent-color:var(--ring)]"
					checked={showViewBar}
					onChange={(event) => setShowViewBar(event.currentTarget.checked)}
				/>
			</label>
			<WorkspaceThemeRow />
		</SettingsSection>
	);
}

/** Shown only when the active workspace has `.hubble/theme.json` (written by an agent's set_theme or by hand). */
function WorkspaceThemeRow() {
	const theme = useStoreValue(workspaceThemeStore);
	const [busy, setBusy] = useState(false);
	if (!theme?.exists) return null;
	const notes = theme.adjusted.length + theme.rejected.length;
	return (
		<div className="flex items-start justify-between gap-4 rounded-mdly-control bg-foreground/[0.04] [padding-block:0.625rem] [padding-inline:0.75rem] [margin-block-start:0.5rem]">
			<span className="flex min-w-0 flex-col gap-1">
				<span className="text-[11px] font-medium text-foreground">
					Theme from workspace file
				</span>
				<span className="text-[11px] leading-4 text-muted-foreground">
					.hubble/theme.json sets {theme.applied.length} value
					{theme.applied.length === 1 ? "" : "s"}
					{notes > 0
						? ` (${theme.adjusted.length} adjusted for contrast, ${theme.rejected.length} ignored)`
						: ""}
					. Reset deletes the file.
				</span>
			</span>
			<button
				className="h-7 shrink-0 rounded-full bg-mdly-control px-3 text-[11px] text-foreground outline-hidden disabled:opacity-50"
				disabled={busy}
				onClick={() => {
					setBusy(true);
					void resetWorkspaceTheme().finally(() => setBusy(false));
				}}
				type="button"
			>
				Reset
			</button>
		</div>
	);
}

export function WorkspaceSettings() {
	const workspacePath = useStoreValue(workspaceStore).workspacePath;
	if (!workspacePath) return null;

	return (
		<SettingsSection
			title="Files"
			description="Which files this workspace shows in the app, and which Cloud Sync uploads."
		>
			<FilesScopeSettings workspacePath={workspacePath} />
		</SettingsSection>
	);
}

const sourceRetentionPreferenceLabels: Record<
	SourceRetentionPreference,
	string
> = {
	ask: "Ask every time",
	keep: "Keep a copy",
	delete: "Discard source",
};

export function ImportSettings() {
	const sourceRetentionPreference = useStoreValue(
		sourceRetentionPreferenceStore,
	);

	return (
		<SettingsSection
			title="Import"
			description="How imported documents remember their original file."
		>
			<label className="flex items-start justify-between gap-4 rounded-mdly-control bg-foreground/[0.04] [padding-block:0.625rem] [padding-inline:0.75rem]">
				<span className="flex min-w-0 flex-col gap-1">
					<span className="text-[11px] font-medium text-foreground">
						Keep source document
					</span>
					<span className="text-[11px] leading-4 text-muted-foreground">
						Keeping the original lets you re-import later, including recovering
						images when import fidelity improves.
					</span>
				</span>
				<select
					className="h-8 w-40 shrink-0 rounded-full bg-mdly-control px-2 text-[11px] text-foreground outline-hidden"
					value={sourceRetentionPreference}
					onChange={(event) =>
						setSourceRetentionPreference(
							event.currentTarget.value as SourceRetentionPreference,
						)
					}
				>
					{(
						Object.keys(
							sourceRetentionPreferenceLabels,
						) as SourceRetentionPreference[]
					).map((preference) => (
						<option key={preference} value={preference}>
							{sourceRetentionPreferenceLabels[preference]}
						</option>
					))}
				</select>
			</label>
		</SettingsSection>
	);
}

// Matches `packages/cli`'s own default (`getWorkerUrl` in
// `packages/cli/src/index.ts`) so the desktop app and the CLI agree on where
// an unconfigured workspace's Worker lives during local development.
const DEFAULT_CLOUD_SYNC_DEPLOYMENT_URL = "http://127.0.0.1:8787";

const CLOUD_SYNC_STATUS_LABELS: Record<CloudSyncStatus, string> = {
	off: "Off",
	connecting: "Connecting…",
	syncing: "Syncing…",
	idle: "Up to date",
	error: "Error",
	"needs-reauth": "Needs re-authentication",
	"workspace-unavailable": "Workspace unavailable",
	"workspace-too-large": "Workspace too large to sync",
};

function workspaceNameFromPath(workspacePath: string): string {
	const segments = workspacePath.split(/[\\/]+/).filter(Boolean);
	return segments[segments.length - 1] ?? workspacePath;
}

/**
 * Phase 1 Cloud Sync (charter R19-R30): the per-workspace opt-in switch
 * (D5/R27) plus the sync-status indicator (R29, R30). Renders nothing when
 * no workspace is open — Cloud Sync is meaningless outside a workspace. The
 * bearer password (R20) is entered here but never stored in this component's
 * own state beyond the pending submit — it's handed straight to
 * `desktopApi.enableCloudSync`, which the main process stores only in the
 * macOS Keychain.
 */
export function CloudSyncSettings({
	workspacePath,
}: {
	workspacePath: string | null;
}) {
	const [state, setState] = useState<CloudSyncWorkspaceState | null>(null);
	const [deploymentUrl, setDeploymentUrl] = useState(
		DEFAULT_CLOUD_SYNC_DEPLOYMENT_URL,
	);
	const [password, setPassword] = useState("");
	const [busy, setBusy] = useState(false);
	const [pendingBusy, setPendingBusy] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [progress, setProgress] = useState<SyncProgress | null>(null);
	const [reviewOpen, setReviewOpen] = useState(false);
	const gitignored = useCloudSyncGitignored(
		workspacePath ?? "",
		Boolean(workspacePath && state?.backgroundSync),
	);
	useEffect(() => {
		if (!workspacePath) {
			setState(null);
			return;
		}
		let cancelled = false;
		void desktopApi.getCloudSyncState(workspacePath).then((initial) => {
			if (cancelled) return;
			setState(initial);
			if (initial.deploymentUrl) setDeploymentUrl(initial.deploymentUrl);
			setProgress(initial.progress ?? null);
		});
		let unsubscribe: (() => void) | undefined;
		let unsubscribeProgress: (() => void) | undefined;
		void desktopApi
			.onCloudSyncStatusChange(workspacePath, (status, detail) => {
				if (cancelled) return;
				setState((prev) => (prev ? { ...prev, status, detail } : prev));
			})
			.then((fn) => {
				if (cancelled) fn();
				else unsubscribe = fn;
			});
		// Progress arrives ONLY over the dedicated progress channel (one
		// wire, not two) — the status callback above carries no counts.
		void desktopApi
			.onCloudSyncProgressChange(workspacePath, (prog) => {
				if (cancelled) return;
				setProgress(prog);
			})
			.then((fn) => {
				if (cancelled) fn();
				else unsubscribeProgress = fn;
			});
		return () => {
			cancelled = true;
			unsubscribe?.();
			unsubscribeProgress?.();
		};
	}, [workspacePath]);

	if (!workspacePath || !state) return null;

	const handleEnable = async (presetExcludedFolders?: string[]) => {
		setBusy(true);
		setActionError(null);
		try {
			const next = await desktopApi.enableCloudSync(workspacePath, {
				workspaceName: workspaceNameFromPath(workspacePath),
				deploymentUrl,
				password: password.length > 0 ? password : undefined,
				excludedFolders: presetExcludedFolders,
			});
			setState(next);
			setProgress(next.progress ?? null);
			setPassword("");
		} catch (error) {
			setActionError(error instanceof Error ? error.message : String(error));
		} finally {
			setBusy(false);
		}
	};

	const handleDisable = async () => {
		setBusy(true);
		setActionError(null);
		try {
			const result = await desktopApi.disableCloudSync(workspacePath);
			setState((prev) => {
				if (!prev) return prev;
				// Only claim "off" when the cloud copy is actually gone. When the
				// delete failed, cloudSyncWiring has already pushed an explicit
				// "error" status plus reason through the status channel, and that
				// event lands BEFORE this invoke resolves -- so overwriting it with
				// "off" here would tell the user the copy was removed when it was
				// not (R36 honesty requirement).
				if (!result.cloudCopyDeleted) return { ...prev, backgroundSync: false };
				return { ...prev, backgroundSync: false, status: "off" };
			});
		} catch (error) {
			setActionError(error instanceof Error ? error.message : String(error));
		} finally {
			setBusy(false);
		}
	};

	const needsPassword =
		!state.backgroundSync || state.status === "needs-reauth";

	const pendingFolders = state.pendingFolders ?? [];

	const handleApprovePending = async (folderPath: string) => {
		setPendingBusy(folderPath);
		setActionError(null);
		try {
			const next = await desktopApi.approveCloudSyncPendingFolder(
				workspacePath,
				folderPath,
			);
			setState(next);
		} catch (error) {
			setActionError(error instanceof Error ? error.message : String(error));
		} finally {
			setPendingBusy(null);
		}
	};

	const handleExcludePending = async (folderPath: string) => {
		setPendingBusy(folderPath);
		setActionError(null);
		try {
			const next = await desktopApi.excludeCloudSyncPendingFolder(
				workspacePath,
				folderPath,
			);
			setState(next);
		} catch (error) {
			setActionError(error instanceof Error ? error.message : String(error));
		} finally {
			setPendingBusy(null);
		}
	};

	return (
		<SettingsSection
			title="Cloud Sync"
			description="Read this workspace from any browser at your shared Cloud Sync password. Off by default per workspace."
		>
			<div className="flex flex-col gap-3 rounded-mdly-control bg-foreground/[0.04] [padding-block:0.625rem] [padding-inline:0.75rem]">
				<div className="flex items-start justify-between gap-4">
					<span className="flex min-w-0 flex-col gap-1">
						<span className="text-[11px] font-medium text-foreground">
							Sync this workspace to the cloud
						</span>
						<span className="text-[11px] leading-4 text-muted-foreground">
							{CLOUD_SYNC_STATUS_LABELS[state.status]}
							{state.detail ? ` — ${state.detail}` : ""}
						</span>
						{state.status === "syncing" && (
							<SyncProgressLine progress={progress} />
						)}
						{gitignored.state && (
							<GitignoredSkippedLine
								skippedNotes={gitignored.state.skippedNotes}
							/>
						)}
					</span>
					<button
						className="h-8 shrink-0 rounded-full bg-mdly-control px-3 text-[11px] text-foreground outline-hidden disabled:opacity-50"
						disabled={busy}
						onClick={() =>
							void (state.backgroundSync
								? handleDisable()
								: setReviewOpen(true))
						}
						type="button"
					>
						{state.backgroundSync ? "Disable" : "Enable"}
					</button>
				</div>
				{needsPassword && (
					<div className="flex flex-col gap-2">
						<label className="flex flex-col gap-1">
							<span className="text-[11px] text-muted-foreground">
								Deployment URL
							</span>
							<input
								className="h-8 rounded-full bg-mdly-control px-2 text-[11px] text-foreground outline-hidden"
								disabled={busy || state.backgroundSync}
								onChange={(event) =>
									setDeploymentUrl(event.currentTarget.value)
								}
								type="text"
								value={deploymentUrl}
							/>
						</label>
						<label className="flex flex-col gap-1">
							<span className="text-[11px] text-muted-foreground">
								{state.status === "needs-reauth"
									? "Cloud Sync password (rotated on another device — re-enter it here)"
									: "Cloud Sync password (leave blank to reuse the one already in Keychain)"}
							</span>
							<input
								className="h-8 rounded-full bg-mdly-control px-2 text-[11px] text-foreground outline-hidden"
								disabled={busy}
								onChange={(event) => setPassword(event.currentTarget.value)}
								type="password"
								value={password}
							/>
						</label>
						{state.status === "needs-reauth" && (
							<button
								className="h-8 w-fit shrink-0 rounded-full bg-mdly-control px-3 text-[11px] text-foreground outline-hidden disabled:opacity-50"
								disabled={busy || password.length === 0}
								onClick={() => void handleEnable()}
								type="button"
							>
								Reconnect
							</button>
						)}
					</div>
				)}
				<span className="text-[11px] leading-4 text-muted-foreground">
					Which folders sync is set per row under Files (the Synced column).
				</span>
				{pendingFolders.length > 0 && (
					<div className="flex flex-col gap-2">
						<span className="text-[11px] font-medium text-foreground">
							Folders waiting for approval ({pendingFolders.length})
						</span>
						<span className="text-[11px] leading-4 text-muted-foreground">
							These grew past 1,000 files or folders and are held out of sync
							until you confirm. Everything else keeps syncing.
						</span>
						<ul className="flex flex-col gap-1">
							{pendingFolders.map((pending) => (
								<li
									key={pending.path}
									className="flex items-center gap-2 rounded-mdly-control [padding-block:0.375rem] [padding-inline:0.5rem]"
								>
									<span className="min-w-0 flex-1 truncate text-[11px] text-foreground">
										{pending.path} — {pending.fileCountAtLeast.toLocaleString()}
										+ files
										{pending.dirCountAtLeast != null &&
										pending.dirCountAtLeast > 0
											? ` · ${pending.dirCountAtLeast.toLocaleString()}+ folders`
											: ""}
									</span>
									<button
										className="h-7 shrink-0 rounded-full bg-mdly-control px-2 text-[11px] text-foreground outline-hidden disabled:opacity-50"
										disabled={pendingBusy !== null}
										onClick={() => void handleApprovePending(pending.path)}
										type="button"
									>
										Approve
									</button>
									<button
										className="h-7 shrink-0 rounded-full bg-mdly-control px-2 text-[11px] text-muted-foreground outline-hidden disabled:opacity-50"
										disabled={pendingBusy !== null}
										onClick={() => void handleExcludePending(pending.path)}
										type="button"
										title="Never sync this folder, and never ask about it again"
									>
										Never ask again
									</button>
								</li>
							))}
						</ul>
					</div>
				)}
				{state.backgroundSync && (
					<GitignoredSyncSettings
						workspacePath={workspacePath}
						state={gitignored.state}
						onSaved={setState}
						onStateChange={gitignored.setState}
					/>
				)}
				{gitignored.error && (
					<span className="text-[11px] leading-4 text-destructive">
						{gitignored.error}
					</span>
				)}
				{actionError && (
					<span className="text-[11px] leading-4 text-destructive">
						{actionError}
					</span>
				)}
			</div>
			<CloudSyncReviewDialog
				open={reviewOpen}
				onOpenChange={setReviewOpen}
				workspacePath={workspacePath}
				workspaceName={workspaceNameFromPath(workspacePath)}
				deploymentUrl={deploymentUrl}
				password={password.length > 0 ? password : undefined}
				onConfirm={(excluded) => {
					setReviewOpen(false);
					void handleEnable(excluded);
				}}
			/>
		</SettingsSection>
	);
}

/**
 * Honest progress: an indeterminate count-up while the walk runs (no total
 * exists yet), a determinate bar only after plan() returns. Never a fake bar.
 */
function SyncProgressLine({ progress }: { progress: SyncProgress | null }) {
	if (!progress || progress.phase === "scan" || progress.total === null) {
		const scanned = progress?.done ?? 0;
		return (
			<span className="text-[11px] leading-4 text-muted-foreground">
				{scanned > 0
					? `Scanning workspace… ${scanned.toLocaleString()} entries so far`
					: "Scanning workspace…"}
			</span>
		);
	}
	if (progress.phase === "done") return null;
	const pct =
		progress.total > 0
			? Math.min(100, Math.round((progress.done / progress.total) * 100))
			: 0;
	return (
		<span className="flex flex-col gap-1">
			<span className="text-[11px] leading-4 text-muted-foreground">
				Syncing {progress.done.toLocaleString()} of{" "}
				{progress.total.toLocaleString()}
				{progress.currentPath ? ` — ${progress.currentPath}` : ""}
			</span>
			<span
				className="block h-1 overflow-hidden rounded-full bg-border"
				role="progressbar"
				aria-valuenow={pct}
				aria-valuemin={0}
				aria-valuemax={100}
			>
				<span
					className="block h-full rounded-full bg-foreground"
					style={{ width: `${pct}%` }}
				/>
			</span>
		</span>
	);
}
