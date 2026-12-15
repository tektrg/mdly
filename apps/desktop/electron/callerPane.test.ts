import { describe, expect, it, vi } from "vitest";
import {
	createCallerPaneResolver,
	herdrPaneFromEnv,
	pidForClientPort,
} from "./callerPane";

const LSOF = [
	"p81497", // mdly itself: the server side of every connection
	"f48",
	"n127.0.0.1:7331->127.0.0.1:65483",
	"p730",
	"f16",
	"n127.0.0.1:65483->127.0.0.1:7331",
	"p9446",
	"f17",
	"n127.0.0.1:65519->127.0.0.1:7331",
].join("\n");

describe("pidForClientPort", () => {
	it("finds the client process of one connection, never the server side", () => {
		expect(pidForClientPort(LSOF, 65483)).toBe(730);
		expect(pidForClientPort(LSOF, 65519)).toBe(9446);
		expect(pidForClientPort(LSOF, 1)).toBeNull();
		expect(pidForClientPort("", 65483)).toBeNull();
	});
});

describe("herdrPaneFromEnv", () => {
	it("reads HERDR_PANE_ID from `ps eww` output", () => {
		expect(
			herdrPaneFromEnv(
				"claude --x HOME=/Users/u HERDR_ENV=1 HERDR_PANE_ID=w1:pNB HERDR_TAB_ID=w1:tNB",
			),
		).toBe("w1:pNB");
		expect(herdrPaneFromEnv("claude HOME=/Users/u")).toBeNull();
		// Never anything outside the id charset (it ends up typed into a pane command).
		expect(herdrPaneFromEnv("x HERDR_PANE_ID=$(echo INJECTED)")).toBeNull();
	});
});

describe("createCallerPaneResolver", () => {
	const exec = (outputs: Record<string, string>) =>
		vi.fn(async (bin: string, args: string[]) => {
			const key = `${bin} ${args.join(" ")}`;
			for (const [prefix, out] of Object.entries(outputs))
				if (key.startsWith(prefix)) return out;
			throw new Error(`unexpected ${key}`);
		});

	it("connection -> client pid -> its herdr pane, cached per pid", async () => {
		const run = exec({
			lsof: LSOF,
			"ps eww -o command= -p 730": "claude HERDR_PANE_ID=w1:pNB",
		});
		const resolve = createCallerPaneResolver({ serverPort: 7331, exec: run });
		expect(await resolve(65483)).toBe("w1:pNB");
		expect(await resolve(65483)).toBe("w1:pNB");
		expect(run.mock.calls.filter(([b]) => b === "ps")).toHaveLength(1);
	});

	it("an agent outside herdr, or any failure, is null", async () => {
		const resolve = createCallerPaneResolver({
			serverPort: 7331,
			exec: exec({ lsof: LSOF, "ps eww": "claude HOME=/x" }),
		});
		expect(await resolve(65519)).toBeNull();
		const broken = createCallerPaneResolver({
			serverPort: 7331,
			exec: async () => {
				throw new Error("no lsof");
			},
		});
		expect(await broken(65483)).toBeNull();
		expect(await broken(undefined)).toBeNull();
	});
});
