import { useEffect, useState } from "react";
import { desktopApi } from "../desktopApi";
import type {
	CloudSyncGitignoredState,
	CloudSyncWorkspaceState,
	GitignoredTopRow,
} from "../desktopApi/types";

/** Anchor the Cloud Sync status line links to. */
export const GITIGNORED_SETTING_ID = "cloud-sync-gitignored-setting";

const ROOT_FILES = ".";

export function gitignoredRowLabel(row: GitignoredTopRow): string {
	return row.path === ROOT_FILES ? "Other files in the root" : row.path;
}

export function gitignoredCountLabel(row: GitignoredTopRow): string {
	if (row.alwaysExcluded) return "never synced";
	if (row.countIsLowerBound) return "too many to count";
	const n = row.markdownCount;
	return `${n.toLocaleString()} ${n === 1 ? "note" : "notes"}`;
}

/** Every row the bulk tick may select — never the always-excluded ones. */
export function syncableGitignoredPaths(
	rows: readonly GitignoredTopRow[],
): string[] {
	return rows.filter((row) => !row.alwaysExcluded).map((row) => row.path);
}

/**
 * "N notes skipped by .gitignore" for the Cloud Sync status. Loads lazily
 * (one async IPC; the main process walks with async fs), so Settings opens
 * at once and the line appears when the count is ready.
 */
export function useCloudSyncGitignored(
	workspacePath: string,
	enabled: boolean,
) {
	const [state, setState] = useState<CloudSyncGitignoredState | null>(null);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		if (!enabled) {
			setState(null);
			return;
		}
		let cancelled = false;
		setError(null);
		desktopApi
			.getCloudSyncGitignored(workspacePath)
			.then((next) => {
				if (!cancelled) setState(next);
			})
			.catch((err: unknown) => {
				if (!cancelled)
					setError(err instanceof Error ? err.message : String(err));
			});
		return () => {
			cancelled = true;
		};
	}, [workspacePath, enabled]);
	return { state, setState, error };
}

export function GitignoredSkippedLine({
	skippedNotes,
}: {
	skippedNotes: number;
}) {
	if (skippedNotes <= 0) return null;
	return (
		<span className="text-[11px] leading-4 text-muted-foreground">
			{skippedNotes.toLocaleString()} {skippedNotes === 1 ? "note" : "notes"}{" "}
			skipped by .gitignore —{" "}
			<a
				className="text-foreground underline underline-offset-2"
				href={`#${GITIGNORED_SETTING_ID}`}
				onClick={(event) => {
					event.preventDefault();
					document
						.getElementById(GITIGNORED_SETTING_ID)
						?.scrollIntoView({ block: "nearest", behavior: "smooth" });
				}}
			>
				choose folders
			</a>
		</span>
	);
}

/**
 * Settings → Cloud Sync → "Files hidden by .gitignore". Skip (default) or
 * Choose folders: one "Sync" tick per gitignored top-level folder. Ticked
 * folders still follow every other rule (Sync docs, the large-folder hold,
 * exclusions); secrets never sync whatever is ticked.
 */
export function GitignoredSyncSettings({
	workspacePath,
	state,
	onSaved,
	onStateChange,
}: {
	workspacePath: string;
	state: CloudSyncGitignoredState | null;
	onSaved: (next: CloudSyncWorkspaceState) => void;
	onStateChange: (next: CloudSyncGitignoredState) => void;
}) {
	const ticked = state?.rows.filter((r) => r.ticked).map((r) => r.path) ?? [];
	const [choosing, setChoosing] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const mode = choosing || ticked.length > 0 ? "choose" : "skip";

	const save = async (include: string[]) => {
		if (!state) return;
		setBusy(true);
		setError(null);
		// Optimistic: the ticks move now; the restart runs in the background.
		const rows = state.rows.map((row) => ({
			...row,
			ticked: !row.alwaysExcluded && include.includes(row.path),
		}));
		onStateChange({
			rows,
			skippedNotes: rows
				.filter((r) => !r.ticked && !r.alwaysExcluded)
				.reduce((sum, r) => sum + r.markdownCount, 0),
		});
		try {
			onSaved(
				await desktopApi.setCloudSyncGitignoredInclude(workspacePath, include),
			);
		} catch (err) {
			onStateChange(state);
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const syncable = state ? syncableGitignoredPaths(state.rows) : [];
	const allTicked =
		syncable.length > 0 && syncable.every((p) => ticked.includes(p));

	return (
		<div className="flex flex-col gap-2" id={GITIGNORED_SETTING_ID}>
			<span className="text-[11px] font-medium text-foreground">
				Files hidden by .gitignore
			</span>
			<span className="text-[11px] leading-4 text-muted-foreground">
				Sync skips what this workspace's .gitignore hides. Choose folders to
				sync anyway; keys, .env files and other secrets never sync.
			</span>
			<div className="flex gap-3" role="radiogroup">
				<label className="flex items-center gap-1 text-[11px] text-foreground">
					<input
						checked={mode === "skip"}
						disabled={busy || !state}
						name={`${GITIGNORED_SETTING_ID}-mode`}
						onChange={() => {
							setChoosing(false);
							if (ticked.length > 0) void save([]);
						}}
						type="radio"
					/>
					Skip
				</label>
				<label className="flex items-center gap-1 text-[11px] text-foreground">
					<input
						checked={mode === "choose"}
						disabled={busy || !state}
						name={`${GITIGNORED_SETTING_ID}-mode`}
						onChange={() => setChoosing(true)}
						type="radio"
					/>
					Choose folders
				</label>
			</div>
			{!state && (
				<span className="text-[11px] leading-4 text-muted-foreground">
					Counting notes…
				</span>
			)}
			{state && mode === "choose" && state.rows.length === 0 && (
				<span className="text-[11px] leading-4 text-muted-foreground">
					Nothing in this workspace is hidden by .gitignore.
				</span>
			)}
			{state && mode === "choose" && state.rows.length > 0 && (
				<div className="flex flex-col gap-1">
					<label className="flex items-center gap-2 text-[11px] text-foreground">
						<input
							checked={allTicked}
							disabled={busy || syncable.length === 0}
							onChange={(event) =>
								void save(event.currentTarget.checked ? syncable : [])
							}
							type="checkbox"
						/>
						Sync all gitignored notes
					</label>
					<ul className="flex flex-col gap-1">
						{state.rows.map((row) => (
							<li
								key={row.path}
								className="flex items-center gap-2 rounded-mdly-control [padding-block:0.25rem] [padding-inline:0.5rem]"
							>
								<span className="min-w-0 flex-1 truncate text-[11px] text-foreground">
									{gitignoredRowLabel(row)}
								</span>
								<span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
									{gitignoredCountLabel(row)}
								</span>
								<label className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
									<input
										aria-label={`Sync ${gitignoredRowLabel(row)}`}
										checked={row.ticked}
										disabled={busy || row.alwaysExcluded}
										onChange={(event) => {
											const on = event.currentTarget.checked;
											void save(
												on
													? [...ticked, row.path]
													: ticked.filter((p) => p !== row.path),
											);
										}}
										type="checkbox"
									/>
									Sync
								</label>
							</li>
						))}
					</ul>
				</div>
			)}
			{error && (
				<span className="text-[11px] leading-4 text-destructive">{error}</span>
			)}
		</div>
	);
}
