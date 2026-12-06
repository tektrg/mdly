import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveRun, runCommand } from "../src";
import { sh, tempDir } from "./helpers";

function folderWith(files: Record<string, string>): string {
	const dir = tempDir();
	for (const [name, body] of Object.entries(files)) {
		fs.writeFileSync(path.join(dir, name), body, { mode: 0o755 });
	}
	return dir;
}

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

describe("resolveRun", () => {
	it("resolves ./x inside the folder and passes other names through for PATH lookup", () => {
		const dir = folderWith({ "a.sh": "x" });
		expect(resolveRun(dir, ["./a.sh", "one"])).toEqual({
			ok: true,
			command: path.join(dir, "a.sh"),
			args: ["one"],
		});
		expect(resolveRun(dir, "node")).toEqual({
			ok: true,
			command: "node",
			args: [],
		});
	});

	it("refuses ./ paths that climb out, or leave through a symlink", () => {
		const dir = folderWith({});
		expect(resolveRun(dir, "./../evil.sh").ok).toBe(false);
		const outside = folderWith({ "o.sh": "x" });
		fs.symlinkSync(path.join(outside, "o.sh"), path.join(dir, "link.sh"));
		expect(resolveRun(dir, "./link.sh").ok).toBe(false);
	});
});

describe("runCommand", () => {
	it("runs with cwd = plugin folder, JSON on stdin and the plugin env", async () => {
		const dir = folderWith({
			"t.sh": sh(
				'echo "{\\"cwd\\":\\"$(pwd -P)\\",\\"app\\":\\"$THEINDIE_APP\\",\\"in\\":$(cat)}"',
			),
		});
		const r = await runCommand({
			folder: dir,
			run: "./t.sh",
			stdin: '{"q":1}',
			env: { THEINDIE_APP: "mdly" },
			timeoutMs: 5000,
		});
		expect(r.status).toBe("ok");
		expect(JSON.parse(r.stdout)).toEqual({
			cwd: dir,
			app: "mdly",
			in: { q: 1 },
		});
	});

	it("never runs arguments or stdin through a shell (inert sentinel)", async () => {
		const dir = folderWith({ "echo.sh": sh('printf "%s|%s" "$1" "$(cat)"') });
		const hostile = "$(echo INJECTED); `echo INJECTED` && echo INJECTED";
		const r = await runCommand({
			folder: dir,
			run: ["./echo.sh", hostile],
			stdin: hostile,
			timeoutMs: 5000,
		});
		expect(r.stdout).toBe(`${hostile}|${hostile}`);
		expect(r.stdout.replaceAll(hostile, "")).not.toContain("INJECTED");
	});

	it("reports a crash as failed without throwing", async () => {
		const dir = folderWith({ "boom.sh": sh("echo oops >&2; exit 3") });
		const r = await runCommand({
			folder: dir,
			run: "./boom.sh",
			timeoutMs: 5000,
		});
		expect(r.status).toBe("failed");
		expect(r.exitCode).toBe(3);
		expect(r.stderrTail).toContain("oops");
	});

	it("reports a missing command as failed without throwing", async () => {
		const dir = folderWith({});
		const r = await runCommand({
			folder: dir,
			run: "definitely-not-a-command-xyz",
			timeoutMs: 5000,
		});
		expect(r.status).toBe("failed");
	});

	it("kills a hung plugin and its children at the timeout", async () => {
		const dir = folderWith({
			"hang.sh": sh("sleep 60 &\necho $! > child.pid\nwait"),
		});
		const t0 = Date.now();
		const r = await runCommand({
			folder: dir,
			run: "./hang.sh",
			timeoutMs: 1500,
		});
		expect(r.status).toBe("timeout");
		expect(Date.now() - t0).toBeLessThan(6000);
		const child = Number(fs.readFileSync(path.join(dir, "child.pid"), "utf8"));
		await new Promise((r) => setTimeout(r, 200));
		expect(alive(child)).toBe(false);
	});

	it("escalates to KILL when the plugin ignores TERM", async () => {
		const dir = folderWith({
			"stubborn.sh": sh("trap '' TERM\nwhile true; do sleep 1; done"),
		});
		const t0 = Date.now();
		const r = await runCommand({
			folder: dir,
			run: "./stubborn.sh",
			timeoutMs: 1500,
		});
		expect(r.status).toBe("timeout");
		// TERM is ignored, so the result only arrives after the 2 s KILL grace.
		expect(Date.now() - t0).toBeGreaterThanOrEqual(3000);
		expect(Date.now() - t0).toBeLessThan(6500);
	}, 10_000);

	it("stops a plugin whose output passes the cap", async () => {
		const dir = folderWith({
			"big.sh": sh("yes AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"),
		});
		const r = await runCommand({
			folder: dir,
			run: "./big.sh",
			timeoutMs: 10_000,
			maxOutputBytes: 100_000,
		});
		expect(r.status).toBe("failed");
		expect(r.error).toContain("larger than");
		expect(r.stdout).toBe("");
	}, 15_000);

	it("keeps concurrent runs apart", async () => {
		const dir = folderWith({ "id.sh": sh('sleep 0.05; printf "%s" "$(cat)"') });
		const results = await Promise.all(
			Array.from({ length: 30 }, (_, i) =>
				runCommand({
					folder: dir,
					run: "./id.sh",
					stdin: `n${i}`,
					timeoutMs: 10_000,
				}),
			),
		);
		expect(results.map((r) => r.stdout)).toEqual(
			Array.from({ length: 30 }, (_, i) => `n${i}`),
		);
	});
});
