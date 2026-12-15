/**
 * Which herdr pane an MCP agent runs in, found from its loopback connection:
 * the client port -> the client process (lsof) -> its environment (`ps eww`,
 * same user only) -> HERDR_PANE_ID. Lets "Send to agent" reach an agent that
 * only ever checked in over MCP (no `mdly watch`): agent-relay types into the
 * pane recorded on its presence. macOS/Linux, best-effort, never throws.
 */
import { execFile } from "node:child_process";

const PANE_ID = /^[A-Za-z0-9._:-]{1,64}$/;
const CACHE_MS = 10 * 60_000;

export type Exec = (bin: string, args: string[]) => Promise<string>;

/** lsof `-Fpn` output: the pid whose connection starts at `127.0.0.1:<clientPort>->`. */
export function pidForClientPort(
	lsofOutput: string,
	clientPort: number,
): number | null {
	let pid: number | null = null;
	for (const line of lsofOutput.split("\n")) {
		if (line.startsWith("p")) pid = Number(line.slice(1));
		else if (
			line.startsWith("n") &&
			/:(\d+)->/.exec(line)?.[1] === String(clientPort) &&
			pid !== null &&
			Number.isInteger(pid)
		)
			return pid;
	}
	return null;
}

export function herdrPaneFromEnv(psOutput: string): string | null {
	const match = /(?:^|\s)HERDR_PANE_ID=(\S+)/.exec(psOutput);
	return match && PANE_ID.test(match[1]) ? match[1] : null;
}

const defaultExec: Exec = (bin, args) =>
	new Promise((resolve, reject) => {
		execFile(bin, args, { timeout: 3_000 }, (error, stdout) =>
			error ? reject(error) : resolve(stdout),
		);
	});

export function createCallerPaneResolver(options: {
	serverPort: number;
	exec?: Exec;
	now?: () => number;
}): (clientPort: number | undefined) => Promise<string | null> {
	const exec = options.exec ?? defaultExec;
	const now = options.now ?? Date.now;
	const byPid = new Map<number, { pane: string | null; at: number }>();
	return async (clientPort) => {
		if (!clientPort) return null;
		try {
			const pid = pidForClientPort(
				await exec("lsof", [
					"-nP",
					`-iTCP:${options.serverPort}`,
					"-sTCP:ESTABLISHED",
					"-Fpn",
				]),
				clientPort,
			);
			if (pid === null) return null;
			const cached = byPid.get(pid);
			if (cached && now() - cached.at < CACHE_MS) return cached.pane;
			const pane = herdrPaneFromEnv(
				await exec("ps", ["eww", "-o", "command=", "-p", String(pid)]),
			);
			byPid.set(pid, { pane, at: now() });
			return pane;
		} catch {
			return null;
		}
	};
}
