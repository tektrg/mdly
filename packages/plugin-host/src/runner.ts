/**
 * Runs one plugin command the way the spec demands: argv with NO shell, a
 * leading `./` resolved inside the plugin folder, cwd = plugin folder, JSON on
 * stdin, the whole process group killed on timeout (TERM, then KILL after
 * 2 s), a hard cap on output. Never throws: every outcome is a RunResult, so
 * a broken plugin can never take the app's own work down with it.
 */
import { spawn } from "node:child_process";
import fsSync from "node:fs";
import path from "node:path";
import type { RunSpec } from "./manifest";

export const KILL_GRACE_MS = 2000;
export const TOOL_TIMEOUT_MS = 30_000;
export const TOOL_OUTPUT_CAP = 1_000_000;
const STDERR_TAIL_BYTES = 2000;
const EXTRA_PATH = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
const MAX_CONCURRENT_RUNS = 8;

export type RunStatus = "ok" | "failed" | "timeout";

export interface RunRequest {
	folder: string;
	run: RunSpec;
	stdin?: string;
	env?: Record<string, string>;
	timeoutMs: number;
	maxOutputBytes?: number;
}

export interface RunResult {
	status: RunStatus;
	exitCode: number | null;
	stdout: string;
	stderrTail: string;
	durationMs: number;
	error?: string;
}

export type ArgvResult =
	| { ok: true; command: string; args: string[] }
	| { ok: false; error: string };

const within = (root: string, candidate: string) => {
	const rel = path.relative(root, candidate);
	return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

/** Turns a manifest `run` into an executable + args. `./x` must stay inside `folder`, also through symlinks. */
export function resolveRun(folder: string, run: RunSpec): ArgvResult {
	const argv = typeof run === "string" ? [run] : run;
	const [first, ...rest] = argv;
	if (!first) return { ok: false, error: "empty command" };
	if (!first.startsWith("./")) return { ok: true, command: first, args: rest };
	const resolved = path.resolve(folder, first);
	if (!within(path.resolve(folder), resolved)) {
		return { ok: false, error: `"${first}" leaves the plugin folder` };
	}
	try {
		const real = fsSync.realpathSync(resolved);
		if (!within(fsSync.realpathSync(folder), real)) {
			return { ok: false, error: `"${first}" leaves the plugin folder` };
		}
	} catch {
		return { ok: false, error: `"${first}" not found in the plugin folder` };
	}
	return { ok: true, command: resolved, args: rest };
}

let active = 0;
const waiting: Array<() => void> = [];

async function acquire() {
	if (active >= MAX_CONCURRENT_RUNS) {
		await new Promise<void>((resolve) => waiting.push(resolve));
	} else active++;
}

function release() {
	const next = waiting.shift();
	if (next) next();
	else active--;
}

/** A GUI app starts with a bare PATH; keep the user's and add the usual tool folders last. */
function withToolPath(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const have = (env.PATH ?? "").split(":").filter(Boolean);
	const merged = [...have, ...EXTRA_PATH.filter((p) => !have.includes(p))];
	return { ...env, PATH: merged.join(":") };
}

function killGroup(pid: number | undefined, signal: NodeJS.Signals) {
	if (!pid) return;
	try {
		process.kill(-pid, signal);
	} catch {
		try {
			process.kill(pid, signal);
		} catch {
			// already gone
		}
	}
}

export async function runCommand(req: RunRequest): Promise<RunResult> {
	await acquire();
	try {
		return await runNow(req);
	} finally {
		release();
	}
}

function runNow(req: RunRequest): Promise<RunResult> {
	const started = Date.now();
	const done = (r: Omit<RunResult, "durationMs">): RunResult => ({
		...r,
		durationMs: Date.now() - started,
	});
	const resolved = resolveRun(req.folder, req.run);
	if (!resolved.ok) {
		return Promise.resolve(
			done({
				status: "failed",
				exitCode: null,
				stdout: "",
				stderrTail: "",
				error: resolved.error,
			}),
		);
	}
	const cap = req.maxOutputBytes ?? TOOL_OUTPUT_CAP;

	return new Promise<RunResult>((resolve) => {
		let settled = false;
		let status: RunStatus = "ok";
		let error: string | undefined;
		let exitCode: number | null = null;
		let stdoutBytes = 0;
		const out: Buffer[] = [];
		let errTail = Buffer.alloc(0);
		let timer: NodeJS.Timeout | undefined;
		let hardStop: NodeJS.Timeout | undefined;
		let killTimer: NodeJS.Timeout | undefined;

		const finish = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			clearTimeout(hardStop);
			clearTimeout(killTimer);
			resolve(
				done({
					status,
					exitCode,
					stdout: Buffer.concat(out).toString("utf8"),
					stderrTail: errTail.toString("utf8"),
					error,
				}),
			);
		};

		let child: ReturnType<typeof spawn>;
		try {
			child = spawn(resolved.command, resolved.args, {
				cwd: req.folder,
				env: withToolPath({ ...process.env, ...req.env }),
				stdio: ["pipe", "pipe", "pipe"],
				detached: true,
				shell: false,
			});
		} catch (e) {
			status = "failed";
			error = e instanceof Error ? e.message : String(e);
			finish();
			return;
		}

		const stop = (why: "timeout" | "oversize") => {
			if (status !== "ok") return;
			if (why === "timeout") {
				status = "timeout";
				error = `timed out after ${Math.round(req.timeoutMs / 1000)} s`;
			} else {
				status = "failed";
				error = `output is larger than ${Math.round(cap / 1_000_000)} MB`;
			}
			killGroup(child.pid, "SIGTERM");
			killTimer = setTimeout(
				() => killGroup(child.pid, "SIGKILL"),
				KILL_GRACE_MS,
			);
			// A child that ignores TERM, or a grandchild holding the pipes, must not hold the caller hostage.
			hardStop = setTimeout(finish, KILL_GRACE_MS + 500);
		};

		timer = setTimeout(() => stop("timeout"), req.timeoutMs);

		child.stdout?.on("data", (chunk: Buffer) => {
			if (status !== "ok") return;
			stdoutBytes += chunk.length;
			if (stdoutBytes > cap) {
				out.length = 0;
				stop("oversize");
				return;
			}
			out.push(chunk);
		});
		child.stderr?.on("data", (chunk: Buffer) => {
			errTail = Buffer.concat([errTail, chunk]);
			if (errTail.length > STDERR_TAIL_BYTES) {
				errTail = errTail.subarray(errTail.length - STDERR_TAIL_BYTES);
			}
		});
		child.on("error", (e) => {
			if (status === "ok") {
				status = "failed";
				error = e.message;
			}
			finish();
		});
		child.on("exit", (code, signal) => {
			exitCode = code;
			if (status === "ok" && code !== 0) {
				status = "failed";
				error = signal ? `killed by ${signal}` : `exited with code ${code}`;
			}
			// 'close' normally follows at once; if a grandchild keeps the pipes open, stop waiting.
			setTimeout(finish, 1000).unref();
		});
		child.on("close", finish);

		child.stdin?.on("error", () => {});
		child.stdin?.end(req.stdin ?? "");
	});
}
