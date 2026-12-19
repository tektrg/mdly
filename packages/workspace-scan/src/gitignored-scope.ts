import ignore from "ignore";

/**
 * "Files hidden by .gitignore" (Cloud Sync): the workspace's own `.gitignore`
 * hides most of a notes repo whose root rule is `/*`. The owner opts back in
 * per TOP-LEVEL entry, never globally — `gitignoredInclude` lists ticked
 * top-level folder names, plus `GITIGNORED_ROOT_FILES` for loose files in
 * the root. Absent / empty = "Skip" (the behavior before this setting).
 *
 * Inside a ticked entry the WORKSPACE-ROOT ignore sources (root `.gitignore`
 * / `.ignore`, `.git/info/exclude`, global excludes) stop applying; the
 * folder's own nested `.gitignore` files, exclusions, nested-repo pruning,
 * the large-folder hold and the secret deny list all still apply.
 */
export const GITIGNORED_ROOT_FILES = ".";

/**
 * Hard deny list — never synced, whatever the user ticked. Gitignore syntax;
 * a directory pattern (`.ssh/`) also denies everything beneath it.
 */
export const SECRET_DENY_PATTERNS: readonly string[] = [
	"*.p8",
	"*.p12",
	"*.pfx",
	"*.pem",
	"*.key",
	"*.keystore",
	"*.jks",
	"*.kdbx",
	".env",
	".env*",
	"id_rsa*",
	"id_dsa*",
	"id_ecdsa*",
	"id_ed25519*",
	"*.keychain",
	"*.keychain-db",
	"credentials*.json",
	"service-account*.json",
	".netrc",
	".npmrc",
	".pgpass",
	".ssh/",
	".gnupg/",
	".aws/",
	".docker/",
	".kube/",
];

const secretMatcher = ignore().add([...SECRET_DENY_PATTERNS]);

/** True when a workspace-relative POSIX path is a secret (or under a secret folder). */
export function isSecretPath(relativePosixPath: string): boolean {
	const rel = relativePosixPath.replace(/^\/+|\/+$/g, "");
	if (rel === "") return false;
	// `ignore` matches files beneath an ignored folder; testing the
	// trailing-slash form also catches the folder itself (`.ssh`).
	return secretMatcher.ignores(rel) || secretMatcher.ignores(`${rel}/`);
}

/**
 * Persisted form of the choice: top-level names only (no separators),
 * trimmed, de-duplicated. Anything else (old configs, junk) normalizes to
 * fewer entries — never more — so a bad value can only mean "Skip".
 */
export function normalizeGitignoredInclude(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	const out: string[] = [];
	for (const value of raw) {
		if (typeof value !== "string") continue;
		const trimmed = value.trim();
		const name =
			trimmed === GITIGNORED_ROOT_FILES
				? trimmed
				: trimmed.replace(/^\/+|\/+$/g, "");
		if (name === "" || name === ".." || /[\\/]/.test(name)) continue;
		if (!out.includes(name)) out.push(name);
	}
	return out;
}

/**
 * The ticked unit a workspace-relative path belongs to: its first segment
 * for anything inside a folder (or a top-level folder itself), and
 * `GITIGNORED_ROOT_FILES` for a top-level file.
 */
export function gitignoredUnitOf(
	relativePosixPath: string,
	isDirectory: boolean,
): string {
	const rel = relativePosixPath.replace(/^\/+|\/+$/g, "");
	const slash = rel.indexOf("/");
	if (slash >= 0) return rel.slice(0, slash);
	return isDirectory ? rel : GITIGNORED_ROOT_FILES;
}

/** True when the workspace-root ignore rules must NOT apply to this path. */
export function bypassesWorkspaceGitignore(
	relativePosixPath: string,
	isDirectory: boolean,
	include: readonly string[],
): boolean {
	if (include.length === 0) return false;
	return include.includes(gitignoredUnitOf(relativePosixPath, isDirectory));
}

export type GitignoredScopeVerdict =
	| "sync"
	| "secret"
	| "excluded"
	| "pending"
	| "nested-repo"
	| "gitignored";

/**
 * The whole sync-scope decision for ONE path, as a pure function — the
 * walker applies the same pieces incrementally (`isSecretPath`,
 * `bypassesWorkspaceGitignore`, exclusions, nested-repo pruning), this is
 * the readable reference + the unit under test. Order is precedence:
 * secrets beat everything, then the user's exclusions, the large-folder
 * hold, nested repos without "Sync docs", and finally .gitignore.
 */
export function decideGitignoredScope(input: {
	relativePath: string;
	isDirectory?: boolean;
	/** Hidden by the workspace-root ignore sources. */
	ignoredByWorkspaceRules: boolean;
	/** Hidden by a nested `.gitignore` below the root. */
	ignoredByNestedRules?: boolean;
	include: readonly string[];
	/** Already-evaluated: matches the user's exclude patterns. */
	excluded?: boolean;
	/** Top-level folders held for approval (large-folder hold). */
	pendingFolders?: readonly string[];
	/** Workspace-relative path of the nested repo containing this path, if any. */
	nestedRepo?: string | null;
	docsOnlyRepos?: readonly string[];
}): GitignoredScopeVerdict {
	const rel = input.relativePath.replace(/^\/+|\/+$/g, "");
	const isDir = input.isDirectory ?? false;
	if (isSecretPath(rel)) return "secret";
	if (input.excluded) return "excluded";
	const top = rel.split("/")[0] ?? rel;
	if ((input.pendingFolders ?? []).includes(top)) return "pending";
	if (
		input.nestedRepo &&
		!(input.docsOnlyRepos ?? []).includes(input.nestedRepo)
	)
		return "nested-repo";
	if (input.ignoredByNestedRules) return "gitignored";
	if (
		input.ignoredByWorkspaceRules &&
		!bypassesWorkspaceGitignore(
			rel,
			isDir,
			normalizeGitignoredInclude(input.include),
		)
	)
		return "gitignored";
	return "sync";
}
