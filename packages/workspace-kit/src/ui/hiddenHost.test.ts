// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { isInHiddenHost } from "./hiddenHost";

describe("isInHiddenHost", () => {
	it("is false for a visible editor and true inside an inert host", () => {
		const host = document.createElement("div");
		const root = document.createElement("div");
		host.appendChild(root);
		document.body.appendChild(host);
		expect(isInHiddenHost(root)).toBe(false);
		host.setAttribute("inert", "");
		expect(isInHiddenHost(root)).toBe(true);
		host.remove();
		expect(isInHiddenHost(root)).toBe(true);
	});
});
