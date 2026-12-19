import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { PersonalFonts } from "@mdly/workspace-theme";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPersonalFontsSync } from "./personalFontsSync";

const cred = { baseUrl: "https://sync.example", token: "t" };
let dir: string;
beforeEach(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), "personal-fonts-"));
});
afterEach(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

function make(
	opts: {
		signedIn?: boolean;
		server?: PersonalFonts | null;
		offline?: boolean;
	} = {},
) {
	const state = {
		now: 1000,
		server: opts.server ?? null,
		puts: [] as PersonalFonts[],
		offline: opts.offline ?? false,
	};
	const sync = createPersonalFontsSync({
		userDataDir: dir,
		now: () => state.now,
		getCredential: async () => (opts.signedIn === false ? null : cred),
		getSettings: async () => state.server,
		putSettings: async (_c, fonts) => {
			if (state.offline) throw new Error("offline");
			state.puts.push(fonts);
		},
	});
	return { sync, state };
}
const avenir = { editorFont: "Avenir Next", headingFont: "fraunces" };

describe("personal fonts push (Mac)", () => {
	it("signed out sends nothing", async () => {
		const { sync, state } = make({ signedIn: false });
		expect(await sync.push(avenir)).toBe("signed-out");
		expect(state.puts).toEqual([]);
	});

	it("rejects an invalid choice without a request", async () => {
		const { sync, state } = make();
		expect(await sync.push({ editorFont: "", headingFont: "fraunces" })).toBe(
			"invalid",
		);
		expect(state.puts).toEqual([]);
	});

	it("first run with nothing on the server pushes the existing choice", async () => {
		const { sync, state } = make();
		expect(await sync.push(avenir)).toBe("pushed");
		expect(state.puts).toEqual([{ ...avenir, updatedAt: 1000 }]);
	});

	it("first run with defaults and an empty server sends nothing", async () => {
		const { sync } = make();
		expect(
			await sync.push({ editorFont: "system", headingFont: "default" }),
		).toBe("nothing-to-send");
	});

	it("first run does not overwrite a value another Mac already saved", async () => {
		const { sync, state } = make({
			server: { editorFont: "Georgia", headingFont: "default", updatedAt: 500 },
		});
		expect(await sync.push(avenir)).toBe("server-newer");
		expect(state.puts).toEqual([]);
	});

	it("a launch with the same choice resends the ORIGINAL change time", async () => {
		const { sync, state } = make();
		await sync.push(avenir);
		state.now = 9000;
		await sync.push(avenir);
		expect(state.puts.map((p) => p.updatedAt)).toEqual([1000, 1000]);
	});

	it("a real change gets a new time", async () => {
		const { sync, state } = make();
		await sync.push(avenir);
		state.now = 5000;
		await sync.push({ ...avenir, headingFont: "default" });
		expect(state.puts[state.puts.length - 1]).toMatchObject({
			headingFont: "default",
			updatedAt: 5000,
		});
	});

	it("an offline change keeps its change time for the retry", async () => {
		const { sync, state } = make();
		await sync.push(avenir);
		state.offline = true;
		state.now = 4000;
		expect(await sync.push({ ...avenir, editorFont: "Georgia" })).toBe(
			"failed",
		);
		state.offline = false;
		state.now = 8000;
		await sync.push({ ...avenir, editorFont: "Georgia" });
		expect(state.puts[state.puts.length - 1]?.updatedAt).toBe(4000);
	});
});
