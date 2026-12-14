import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isMe } from "@mdly/team-view";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAccountIdentity } from "./accountIdentity";

const DEVICE = "mac-device-1";
const cred = { baseUrl: "https://sync.example", token: "t" };
let dir: string;

beforeEach(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), "account-identity-"));
});
afterEach(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

function make(opts: { offline?: boolean; serverAliases?: string[] } = {}) {
	const server = { aliases: [...(opts.serverAliases ?? [])], added: 0 };
	const identity = createAccountIdentity({
		userDataDir: dir,
		async getMe() {
			if (opts.offline) throw new Error("offline");
			return {
				user: { id: "acct-1", displayName: "Pat" },
				aliases: [...server.aliases],
			};
		},
		async addAliases(_c, ids) {
			server.added += 1;
			for (const id of ids)
				if (!server.aliases.includes(id)) server.aliases.push(id);
			return [...server.aliases];
		},
	});
	return { identity, server };
}

describe("desktop account identity", () => {
	it("signed out: writes and recognizes the per-computer id", async () => {
		const { identity } = make();
		expect(await identity.author(DEVICE, "pat")).toEqual({
			kind: "human",
			id: DEVICE,
			label: "pat",
		});
		const me = await identity.viewer(DEVICE, "pat");
		expect(isMe({ kind: "human", id: DEVICE }, me)).toBe(true);
		expect(isMe({ kind: "human", id: "acct-1" }, me)).toBe(false);
	});

	it("signed in: writes as the account and registers the device alias once", async () => {
		const { identity, server } = make();
		await identity.refresh(cred, DEVICE);
		expect(await identity.author(DEVICE, "pat")).toEqual({
			kind: "human",
			id: "acct-1",
			label: "Pat",
		});
		expect(server.aliases).toEqual([DEVICE]);
		await identity.refresh(cred, DEVICE);
		expect(server.added).toBe(1);
		const me = await identity.viewer(DEVICE, "pat");
		expect(isMe({ kind: "human", id: DEVICE }, me)).toBe(true);
		expect(isMe({ kind: "human", id: "acct-1" }, me)).toBe(true);
		expect(isMe({ kind: "human", id: "other-mac" }, me)).toBe(false);
		expect(isMe(undefined, me)).toBe(false);
		// The written author never carries the alias list.
		expect(await identity.author(DEVICE, "pat")).not.toHaveProperty("aliases");
	});

	it("another Mac's alias from the server counts as mine", async () => {
		const { identity } = make({ serverAliases: ["air-device"] });
		await identity.refresh(cred, DEVICE);
		const me = await identity.viewer(DEVICE, "pat");
		expect(isMe({ kind: "human", id: "air-device" }, me)).toBe(true);
	});

	it("survives a restart offline, and sign-out forgets the account", async () => {
		await make().identity.refresh(cred, DEVICE);
		const offline = make({ offline: true }).identity;
		await offline.refresh(cred, DEVICE);
		expect((await offline.author(DEVICE, "pat")).id).toBe("acct-1");
		await offline.refresh(null, DEVICE);
		expect((await offline.author(DEVICE, "pat")).id).toBe(DEVICE);
		expect((await make().identity.author(DEVICE, "pat")).id).toBe(DEVICE);
	});
});
