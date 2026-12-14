import { describe, expect, it } from "vitest";
import { commentAuthorFor, isMe, type Me } from "../src/identity.js";
import { buildInboxRows } from "../src/inbox.js";
import { initialReadState, isUnread } from "../src/inboxRead.js";

const account = { id: "acct-1", displayName: "Pat" };
const deviceId = "device-mac-1";

describe("commentAuthorFor", () => {
	it("signed in: writes with the account id", () => {
		expect(commentAuthorFor(account, deviceId, "pat")).toEqual({
			kind: "human",
			id: "acct-1",
			label: "Pat",
		});
	});
	it("signed out: falls back to the per-computer id", () => {
		expect(commentAuthorFor(null, deviceId, "pat")).toEqual({
			kind: "human",
			id: deviceId,
			label: "pat",
		});
	});
});

describe("isMe", () => {
	const me: Me = { kind: "human", id: "acct-1", aliases: [deviceId] };
	it("matches the account id", () => {
		expect(isMe({ kind: "human", id: "acct-1" }, me)).toBe(true);
	});
	it("matches an old device-id comment through the alias list", () => {
		expect(isMe({ kind: "human", id: deviceId }, me)).toBe(true);
	});
	it("signed out: matches only the device id itself", () => {
		const local: Me = { kind: "human", id: deviceId };
		expect(isMe({ kind: "human", id: deviceId }, local)).toBe(true);
		expect(isMe({ kind: "human", id: "acct-1" }, local)).toBe(false);
	});
	it("someone else is not me", () => {
		expect(isMe({ kind: "human", id: "acct-2" }, me)).toBe(false);
		// An agent sharing an id string never counts as me.
		expect(isMe({ kind: "agent", id: deviceId }, me)).toBe(false);
	});
	it("missing author or no identity is not me", () => {
		expect(isMe(undefined, me)).toBe(false);
		expect(isMe(null, me)).toBe(false);
		expect(isMe({ kind: "human", id: "" }, { kind: "human", id: "" })).toBe(
			false,
		);
		expect(isMe({ kind: "human", id: "acct-1" }, null)).toBe(false);
	});
});

describe("unread across devices", () => {
	const at = Date.UTC(2026, 0, 2);
	const eid = `${at.toString(36).padStart(9, "0")}o`;
	const by = { kind: "human" as const, id: deviceId };
	const rows = buildInboxRows([
		{
			docId: "d",
			path: "/ws/a.md",
			relativePath: "a.md",
			threads: [
				{
					id: "t",
					state: "open",
					opener: { id: eid, by, anchor: { quote: "q" }, text: "hi" },
					events: [{ id: eid, kind: "thread-opened", by, text: "hi" }],
				},
			],
		},
	]);
	it("an old Mac comment is not unread for the signed-in owner on the phone", () => {
		const state = initialReadState(at - 1000);
		const phone: Me = { kind: "human", id: "acct-1", aliases: [deviceId] };
		expect(isUnread(rows[0], state, phone)).toBe(false);
		expect(isUnread(rows[0], state, { kind: "human", id: "acct-1" })).toBe(
			true,
		);
	});
});
