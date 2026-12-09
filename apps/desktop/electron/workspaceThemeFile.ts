/**
 * Desktop I/O for `<workspace>/.hubble/theme.json` (format: `src/lib/workspaceTheme.ts`).
 * Reads are size-capped before parsing; writes are atomic (temp + rename) so
 * the live watcher never sees a half-written file.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
	MAX_THEME_FILE_BYTES,
	type ParseThemeResult,
	parseThemeText,
	THEME_DIR_NAME,
	THEME_FILE_NAME,
} from "../src/lib/workspaceTheme";

export function themeFilePath(workspaceRoot: string): string {
	return path.join(workspaceRoot, THEME_DIR_NAME, THEME_FILE_NAME);
}

/** Raw text, `null` when missing, or an oversize marker string the parser rejects. */
export async function readThemeFileText(
	workspaceRoot: string,
): Promise<string | null> {
	const file = themeFilePath(workspaceRoot);
	try {
		const stat = await fs.stat(file);
		if (!stat.isFile()) return null;
		if (stat.size > MAX_THEME_FILE_BYTES) {
			return " ".repeat(MAX_THEME_FILE_BYTES + 1);
		}
		return await fs.readFile(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

export async function readWorkspaceTheme(
	workspaceRoot: string,
): Promise<ParseThemeResult> {
	return parseThemeText(await readThemeFileText(workspaceRoot));
}

export async function writeThemeFile(
	workspaceRoot: string,
	value: Record<string, unknown>,
): Promise<void> {
	const file = themeFilePath(workspaceRoot);
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.${randomUUID()}.tmp`;
	await fs.writeFile(temp, `${JSON.stringify(value, null, 2)}\n`);
	try {
		await fs.rename(temp, file);
	} catch (error) {
		await fs.rm(temp, { force: true });
		throw error;
	}
}

export async function deleteThemeFile(workspaceRoot: string): Promise<void> {
	await fs.rm(themeFilePath(workspaceRoot), { force: true });
}
