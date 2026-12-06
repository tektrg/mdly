import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { RunResult } from "./runner";

const ROTATE_AT_BYTES = 5_000_000;

export interface RunLogLine {
	at: string;
	app: string;
	pluginId: string;
	event: string;
	eventId: string;
	status: "ok" | "failed" | "timeout" | "skipped";
	exitCode: number | null;
	durationMs: number;
	stderrTail: string;
	error?: string;
}

export function runLogLine(
	app: string,
	pluginId: string,
	event: string,
	result: RunResult,
	now: Date = new Date(),
): RunLogLine {
	return {
		at: now.toISOString(),
		app,
		pluginId,
		event,
		eventId: randomUUID(),
		status: result.status,
		exitCode: result.exitCode,
		durationMs: result.durationMs,
		stderrTail: result.stderrTail,
		...(result.error ? { error: result.error } : {}),
	};
}

/** Appends one JSON line. Logging is best effort: it must never fail a plugin call. */
export async function appendRunLog(
	file: string,
	line: RunLogLine,
): Promise<void> {
	try {
		await fs.mkdir(path.dirname(file), { recursive: true });
		try {
			if ((await fs.stat(file)).size > ROTATE_AT_BYTES) {
				await fs.rename(file, `${file}.1`);
			}
		} catch {
			// no log yet
		}
		await fs.appendFile(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
	} catch {
		// ignore
	}
}

/** Last run line per plugin id, newest wins (only this app's runs when `app` is given). */
export async function readLastRuns(
	file: string,
	app?: string,
	maxBytes = 1_000_000,
): Promise<Record<string, RunLogLine>> {
	let text: string;
	try {
		const handle = await fs.open(file, "r");
		try {
			const { size } = await handle.stat();
			const start = Math.max(0, size - maxBytes);
			const buf = Buffer.alloc(size - start);
			await handle.read(buf, 0, buf.length, start);
			text = buf.toString("utf8");
		} finally {
			await handle.close();
		}
	} catch {
		return {};
	}
	const last: Record<string, RunLogLine> = {};
	for (const raw of text.split("\n")) {
		if (!raw) continue;
		try {
			const line = JSON.parse(raw) as RunLogLine;
			if (typeof line.pluginId !== "string") continue;
			if (app && line.app !== app) continue;
			last[line.pluginId] = line;
		} catch {
			// a half-written or cut first line
		}
	}
	return last;
}
