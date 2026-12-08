import { describe, expect, it, vi } from "vitest";
import { mobileAppLink, parseAuthLink, redeemOnce } from "./authLink";

describe("parseAuthLink", () => {
	const hex = "a".repeat(64);
	it.each([
		[`?login=${hex}`, { kind: "login", token: hex }],
		[`?invite=${hex}`, { kind: "invite", token: hex }],
		[`?invite=${hex}&login=${hex}`, { kind: "invite", token: hex }],
		[`?login=${hex}&app=mobile`, { kind: "login", token: hex, app: "mobile" }],
		[`?login=${hex}&app=other`, { kind: "login", token: hex }],
		["?login=$(echo INJECTED)", null],
		["?login=", null],
		["", null],
		["?other=1", null],
	])("%s", (search, expected) => {
		expect(parseAuthLink(search)).toEqual(expected);
	});
});

describe("redeemOnce", () => {
	it("runs the redemption once per token", async () => {
		const redeem = vi.fn(async () => "ok");
		const [a, b] = await Promise.all([
			redeemOnce("t1", redeem),
			redeemOnce("t1", redeem),
		]);
		expect([a, b]).toEqual(["ok", "ok"]);
		expect(redeem).toHaveBeenCalledTimes(1);
	});
});

describe("mobileAppLink", () => {
	it("builds the app's custom-scheme link", () => {
		expect(mobileAppLink({ kind: "login", token: "ab12", app: "mobile" })).toBe(
			"mdly://auth?login=ab12",
		);
	});
});
