import { describe, expect, it } from "vitest";
import {
	decideRemoveMember,
	effectiveRole,
	hasRole,
	normalizeEmail,
	OWNER_USER_ID,
	rateLimitDecision,
	timingSafeEqual,
	tokenState,
} from "./policy.js";

describe("normalizeEmail", () => {
	it.each([
		["  Mate@Example.COM ", "mate@example.com"],
		["a@b.co", "a@b.co"],
		["no-at-sign", null],
		["two@@at.com", null],
		["spaces in@x.com", null],
		["$(echo INJECTED)@x.com", null],
		["x@nodot", null],
		[42, null],
		["", null],
	])("%s -> %s", (input, expected) => {
		expect(normalizeEmail(input)).toBe(expected);
	});
});

describe("roles", () => {
	it("instance owner owns every workspace; others need a row", () => {
		expect(effectiveRole(OWNER_USER_ID, null)).toBe("owner");
		expect(effectiveRole("u1", null)).toBeNull();
		expect(effectiveRole("u1", "member")).toBe("member");
	});
	it("hasRole ranks owner over member over none", () => {
		expect(hasRole("owner", "member")).toBe(true);
		expect(hasRole("member", "owner")).toBe(false);
		expect(hasRole(null, "member")).toBe(false);
	});
});

describe("decideRemoveMember", () => {
	const members = [
		{ userId: "m1", role: "member" as const },
		{ userId: "o1", role: "owner" as const },
	];
	it("owner removes a member", () => {
		expect(
			decideRemoveMember({ actorId: OWNER_USER_ID, targetId: "m1", members })
				.ok,
		).toBe(true);
	});
	it("member can't remove anyone", () => {
		expect(
			decideRemoveMember({ actorId: "m1", targetId: "o1", members }),
		).toMatchObject({ ok: false, code: "NOT_OWNER" });
	});
	it("instance owner can't remove self (last, implicit owner)", () => {
		expect(
			decideRemoveMember({
				actorId: OWNER_USER_ID,
				targetId: OWNER_USER_ID,
				members,
			}),
		).toMatchObject({ ok: false, code: "LAST_OWNER" });
	});
	it("an explicit owner may leave: the instance owner still owns it", () => {
		expect(
			decideRemoveMember({ actorId: "o1", targetId: "o1", members }).ok,
		).toBe(true);
	});
	it("non-member target", () => {
		expect(
			decideRemoveMember({ actorId: "o1", targetId: "ghost", members }),
		).toMatchObject({ ok: false, code: "NOT_MEMBER" });
	});
});

describe("tokenState", () => {
	const base = { expiresAt: 100, usedAt: null, revokedAt: null };
	it.each([
		[null, 0, "missing"],
		[base, 50, "valid"],
		[base, 100, "expired"],
		[{ ...base, usedAt: 10 }, 50, "used"],
		[{ ...base, revokedAt: 10 }, 50, "revoked"],
	] as const)("%o at %d -> %s", (row, now, expected) => {
		expect(tokenState(row, now)).toBe(expected);
	});
});

describe("rateLimitDecision", () => {
	const limit = { max: 2, windowMs: 100 };
	it("allows under the limit, ignores old events", () => {
		expect(rateLimitDecision([0, 10], limit, 200)).toEqual({ allowed: true });
		expect(rateLimitDecision([150], limit, 200)).toEqual({ allowed: true });
	});
	it("refuses at the limit with a retry time", () => {
		expect(rateLimitDecision([150, 160], limit, 200)).toEqual({
			allowed: false,
			retryAfterMs: 50,
		});
	});
});

describe("timingSafeEqual", () => {
	it("compares exactly", () => {
		expect(timingSafeEqual("abc", "abc")).toBe(true);
		expect(timingSafeEqual("abc", "abd")).toBe(false);
		expect(timingSafeEqual("abc", "abcd")).toBe(false);
		expect(timingSafeEqual("", "")).toBe(true);
	});
});
