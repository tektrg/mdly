import { useEffect, useRef, useState } from "react";
import { desktopApi } from "../desktopApi";
import type {
	FilesScope,
	FilesScopeCounts,
	FilesScopeRule,
	NestedRepoRow,
	WorkspaceFilesScopeState,
} from "../desktopApi/types";
import { refreshFiles } from "../store/actions";
import { showIgnoredWorkspaceFilesStore } from "../store/state";

const COUNT_DEBOUNCE_MS = 300;

const checkboxClassName =
	"size-4 shrink-0 cursor-pointer [accent-color:var(--ring)] disabled:cursor-not-allowed disabled:opacity-40";
const buttonClassName =
	"h-7 shrink-0 rounded-full bg-mdly-control px-2.5 text-[11px] text-foreground outline-hidden disabled:opacity-50";

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function formatCount(count: number | null, label: string): string {
	return count === null ? `too many to count ${label}` : `${count} ${label}`;
}

/** Unchecking "In app" forces "Synced" off: sync can never reach a file the app hides. */
function toggledRule(
	rule: FilesScopeRule,
	column: "inApp" | "synced",
	checked: boolean,
): FilesScopeRule {
	if (column === "inApp")
		return { ...rule, inApp: checked, synced: checked && rule.synced };
	return { ...rule, synced: rule.inApp && checked };
}

function useFilesScopeCounts(workspacePath: string, scope: FilesScope | null) {
	const [counts, setCounts] = useState<FilesScopeCounts | null>(null);
	useEffect(() => {
		if (!scope) return;
		let cancelled = false;
		setCounts(null);
		const timer = setTimeout(() => {
			void desktopApi
				.countFilesInScope(workspacePath, scope)
				.then((next) => {
					if (!cancelled) setCounts(next);
				})
				.catch(() => {
					if (!cancelled) setCounts({ visible: null, synced: null });
				});
		}, COUNT_DEBOUNCE_MS);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [workspacePath, scope]);
	return counts;
}

function formatNoteCount(count: number | null): string {
	if (count === null) return "1,000+ notes";
	if (count === 0) return "no notes";
	return `${count.toLocaleString()} ${count === 1 ? "note" : "notes"}`;
}

/** Nested repos for the "Sync docs" rows; re-listed only when the exclusion rules change (ticking a repo doesn't). */
function useNestedRepos(workspacePath: string, scope: FilesScope | null) {
	const [repos, setRepos] = useState<NestedRepoRow[] | null>(null);
	const rulesKey = scope ? JSON.stringify(scope.rules) : null;
	const scopeRef = useRef(scope);
	scopeRef.current = scope;
	// biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the rules only — `scopeRef` carries the rest.
	useEffect(() => {
		const current = scopeRef.current;
		if (!current) return;
		let cancelled = false;
		const timer = setTimeout(() => {
			void Promise.resolve(desktopApi.listNestedRepos(workspacePath, current))
				.then((next) => {
					if (!cancelled) setRepos(next ?? []);
				})
				.catch(() => {
					if (!cancelled) setRepos([]);
				});
		}, COUNT_DEBOUNCE_MS);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [workspacePath, rulesKey]);
	return repos;
}

/**
 * "Sync docs" per nested repo. Cloud Sync never enters a folder with its own
 * `.git` unless it is ticked here, and then uploads its Markdown only — never
 * code. Nothing is ticked by default.
 */
function DocsOnlyReposSection({
	repos,
	chosen,
	onToggle,
}: {
	repos: NestedRepoRow[] | null;
	chosen: readonly string[];
	onToggle: (repoPath: string, checked: boolean) => void;
}) {
	return (
		<div className="flex flex-col gap-1">
			<span className="text-[11px] font-medium text-foreground">
				Sync docs from repos
			</span>
			<span className="text-[11px] leading-4 text-muted-foreground">
				Folders with their own git repo never sync unless ticked here. A ticked
				repo uploads only its Markdown notes (and images in a note's .assets
				folder), never code. Unticking removes its notes from the cloud copy.
			</span>
			<div className="flex flex-col rounded-mdly-control bg-foreground/[0.04] [padding-block:0.25rem]">
				{repos === null ? (
					<span className="text-[11px] text-muted-foreground [padding-block:0.25rem] [padding-inline:0.75rem]">
						Looking for repos…
					</span>
				) : repos.length === 0 ? (
					<span className="text-[11px] text-muted-foreground [padding-block:0.25rem] [padding-inline:0.75rem]">
						No repos inside this workspace.
					</span>
				) : (
					repos.map((repo) => (
						<label
							className="flex cursor-pointer items-center gap-2 text-[11px] text-foreground [padding-block:0.25rem] [padding-inline:0.75rem]"
							key={repo.path}
						>
							<input
								aria-label={`Sync docs from ${repo.path}`}
								checked={chosen.includes(repo.path)}
								className={checkboxClassName}
								onChange={(event) =>
									onToggle(repo.path, event.currentTarget.checked)
								}
								type="checkbox"
							/>
							<code className="min-w-0 flex-1 truncate">{repo.path}</code>
							{repo.isWorktree && (
								<span className="shrink-0 text-muted-foreground">worktree</span>
							)}
							<span className="shrink-0 text-muted-foreground tabular-nums">
								{formatNoteCount(repo.markdownCount)}
							</span>
						</label>
					))
				)}
			</div>
			{chosen.some(
				(path) => repos !== null && !repos.some((r) => r.path === path),
			) && (
				<span className="text-[11px] leading-4 text-muted-foreground">
					Also ticked but not found now:{" "}
					{chosen
						.filter(
							(path) => repos !== null && !repos.some((r) => r.path === path),
						)
						.join(", ")}
					{" — "}
					<button
						className="underline"
						onClick={() => {
							for (const path of chosen)
								if (repos !== null && !repos.some((r) => r.path === path))
									onToggle(path, false);
						}}
						type="button"
					>
						remove
					</button>
				</span>
			)}
		</div>
	);
}

/**
 * Settings → Files: one rule list per workspace. Each row is a
 * gitignore-style pattern with "In app" (sidebar, document table, Cmd+P)
 * and "Synced" (Cloud Sync). Every change saves immediately.
 */
export function FilesScopeSettings({
	workspacePath,
}: {
	workspacePath: string;
}) {
	const [state, setState] = useState<WorkspaceFilesScopeState | null>(null);
	const [newPattern, setNewPattern] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const counts = useFilesScopeCounts(workspacePath, state?.scope ?? null);
	const repos = useNestedRepos(workspacePath, state?.scope ?? null);
	// Saves run one at a time, in click order; only the newest save's reply
	// (or failure rollback) touches the UI, so fast clicks can't land out of order.
	const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
	const saveSeq = useRef(0);

	useEffect(() => {
		let cancelled = false;
		setState(null);
		void desktopApi
			.getFilesScope(workspacePath, showIgnoredWorkspaceFilesStore.get())
			.then((loaded) => {
				if (!cancelled) setState(loaded);
			})
			.catch((loadError: unknown) => {
				if (!cancelled) setError(errorText(loadError));
			});
		return () => {
			cancelled = true;
		};
	}, [workspacePath]);

	if (!state) {
		return error ? (
			<p className="text-[11px] text-destructive">{error}</p>
		) : null;
	}

	const persist = (nextScope: FilesScope) => {
		const previous = state;
		const seq = ++saveSeq.current;
		setState({ ...state, scope: nextScope, isCustomized: true });
		setError(null);
		setNotice(null);
		const run = async () => {
			try {
				const saved = await desktopApi.setFilesScope(workspacePath, nextScope);
				if (seq === saveSeq.current) {
					setState((current) =>
						current ? { ...current, scope: saved } : current,
					);
				}
				void refreshFiles(workspacePath);
			} catch (saveError) {
				if (seq === saveSeq.current) {
					setState(previous);
					setError(errorText(saveError));
				}
			}
		};
		saveQueue.current = saveQueue.current.then(run, run);
		return saveQueue.current;
	};

	const updateRule = (index: number, nextRule: FilesScopeRule | null) => {
		const rules = state.scope.rules.flatMap((rule, ruleIndex) =>
			ruleIndex !== index ? [rule] : nextRule ? [nextRule] : [],
		);
		void persist({ ...state.scope, rules });
	};

	const addRule = () => {
		const pattern = newPattern.trim();
		if (!pattern) return;
		if (state.scope.rules.some((rule) => rule.pattern === pattern)) {
			setError(`"${pattern}" is already in the list.`);
			return;
		}
		setNewPattern("");
		void persist({
			...state.scope,
			rules: [...state.scope.rules, { pattern, inApp: false, synced: false }],
		});
	};

	const toggleDocsRepo = (repoPath: string, checked: boolean) => {
		const current = state.scope.docsOnlyRepos ?? [];
		const docsOnlyRepos = checked
			? [...current.filter((path) => path !== repoPath), repoPath]
			: current.filter((path) => path !== repoPath);
		void persist({ ...state.scope, docsOnlyRepos });
	};

	const saveAsDefault = async () => {
		setError(null);
		try {
			await desktopApi.saveFilesScopeDefaults(state.scope);
			setNotice("Saved as the default for workspaces without their own list.");
		} catch (saveError) {
			setError(errorText(saveError));
		}
	};

	return (
		<div className="flex flex-col gap-3">
			<label className="flex items-start justify-between gap-4 rounded-mdly-control bg-foreground/[0.04] [padding-block:0.625rem] [padding-inline:0.75rem]">
				<span className="flex min-w-0 flex-col gap-1">
					<span className="text-[11px] font-medium text-foreground">
						Respect .gitignore
					</span>
					<span className="text-[11px] leading-4 text-muted-foreground">
						Hides files ignored by .gitignore or .ignore from the app. Cloud
						Sync never uploads them either way.
					</span>
				</span>
				<input
					checked={state.scope.respectGitignore}
					className={`mt-0.5 ${checkboxClassName}`}
					onChange={(event) =>
						void persist({
							...state.scope,
							respectGitignore: event.currentTarget.checked,
						})
					}
					type="checkbox"
				/>
			</label>

			<div className="flex flex-col rounded-mdly-control bg-foreground/[0.04]">
				<div className="grid grid-cols-[1fr_3.5rem_3.5rem_1.5rem] items-center gap-2 text-[11px] font-medium text-muted-foreground [padding-block:0.375rem] [padding-inline:0.75rem]">
					<span>Pattern</span>
					<span className="text-center">In app</span>
					<span className="text-center">Synced</span>
					<span />
				</div>
				{state.builtInPatterns.map((pattern) => (
					<div
						className="grid grid-cols-[1fr_3.5rem_3.5rem_1.5rem] items-center gap-2 text-[11px] text-muted-foreground [padding-block:0.25rem] [padding-inline:0.75rem]"
						key={`built-in:${pattern}`}
						title="Built in — always hidden and never synced"
					>
						<code className="truncate">{pattern}</code>
						<input
							aria-label={`${pattern} in app`}
							checked={false}
							className={`justify-self-center ${checkboxClassName}`}
							disabled
							readOnly
							type="checkbox"
						/>
						<input
							aria-label={`${pattern} synced`}
							checked={false}
							className={`justify-self-center ${checkboxClassName}`}
							disabled
							readOnly
							type="checkbox"
						/>
						<span aria-hidden className="text-center">
							🔒
						</span>
					</div>
				))}
				{state.scope.rules.map((rule, index) => (
					<div
						className="grid grid-cols-[1fr_3.5rem_3.5rem_1.5rem] items-center gap-2 text-[11px] text-foreground [padding-block:0.25rem] [padding-inline:0.75rem]"
						key={rule.pattern}
					>
						<code className="truncate">{rule.pattern}</code>
						<input
							aria-label={`${rule.pattern} in app`}
							checked={rule.inApp}
							className={`justify-self-center ${checkboxClassName}`}
							onChange={(event) =>
								updateRule(
									index,
									toggledRule(rule, "inApp", event.currentTarget.checked),
								)
							}
							type="checkbox"
						/>
						<input
							aria-label={`${rule.pattern} synced`}
							checked={rule.synced}
							className={`justify-self-center ${checkboxClassName}`}
							disabled={!rule.inApp}
							onChange={(event) =>
								updateRule(
									index,
									toggledRule(rule, "synced", event.currentTarget.checked),
								)
							}
							title={rule.inApp ? undefined : "Hidden files are never synced"}
							type="checkbox"
						/>
						<button
							aria-label={`Remove ${rule.pattern}`}
							className="text-muted-foreground hover:text-foreground"
							onClick={() => updateRule(index, null)}
							type="button"
						>
							×
						</button>
					</div>
				))}
				<form
					className="flex items-center gap-2 [padding-block:0.375rem] [padding-inline:0.75rem]"
					onSubmit={(event) => {
						event.preventDefault();
						addRule();
					}}
				>
					<input
						aria-label="New pattern"
						className="h-7 min-w-0 flex-1 rounded-full bg-mdly-control px-2 text-[11px] text-foreground outline-hidden"
						onChange={(event) => setNewPattern(event.currentTarget.value)}
						placeholder="Folder name, path (fe/docs) or glob (*.log)"
						spellCheck={false}
						value={newPattern}
					/>
					<button className={buttonClassName} type="submit">
						Add
					</button>
				</form>
			</div>

			<DocsOnlyReposSection
				chosen={state.scope.docsOnlyRepos ?? []}
				onToggle={toggleDocsRepo}
				repos={repos}
			/>

			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-[11px] text-muted-foreground tabular-nums">
					{counts
						? `${formatCount(counts.visible, "visible")} · ${formatCount(counts.synced, "synced")}`
						: "Counting…"}
				</span>
				<button
					className={buttonClassName}
					onClick={() => void saveAsDefault()}
					type="button"
				>
					Use as default for new workspaces
				</button>
			</div>
			<span className="text-[11px] leading-4 text-muted-foreground">
				A bare name matches at any depth; a path like fe/docs or /dist is
				anchored to the workspace root; globs like *.log follow .gitignore
				rules. New rows start hidden — tick In app to show them.
			</span>
			{notice && (
				<span className="text-[11px] text-muted-foreground">{notice}</span>
			)}
			{error && <span className="text-[11px] text-destructive">{error}</span>}
		</div>
	);
}
