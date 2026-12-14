import { isMe } from "@mdly/team-view";
import { describe, expect, it } from "vitest";
import { phoneAuthor, phoneMe, withAliases } from "../src/model/identity";

const user = { id: "acct-1", displayName: "Pat", aliases: ["mac-1"] };

describe("phone identity", () => {
	it("writes comments without the alias list", () => {
		expect(phoneAuthor(user)).toEqual({
			kind: "human",
			id: "acct-1",
			label: "Pat",
		});
	});
	it("counts the Mac's old device-id comments as mine", () => {
		const me = phoneMe(user);
		expect(isMe({ kind: "human", id: "acct-1" }, me)).toBe(true);
		expect(isMe({ kind: "human", id: "mac-1" }, me)).toBe(true);
		expect(isMe({ kind: "human", id: "someone" }, me)).toBe(false);
		expect(isMe(undefined, me)).toBe(false);
	});
	it("a session saved before aliases existed still works", () => {
		const me = phoneMe({ id: "acct-1", displayName: "Pat" });
		expect(isMe({ kind: "human", id: "mac-1" }, me)).toBe(false);
	});
	it("withAliases keeps the same session when unchanged", () => {
		const s = { token: "t", user };
		expect(withAliases(s, ["mac-1"])).toBe(s);
		expect(withAliases(s, ["mac-1", "mac-2"]).user.aliases).toEqual([
			"mac-1",
			"mac-2",
		]);
	});
});
