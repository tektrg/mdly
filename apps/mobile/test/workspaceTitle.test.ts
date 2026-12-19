import { describe, expect, it } from "vitest";
import { workspaceTitle } from "../src/model/workspaceTitle";

describe("workspaceTitle", () => {
	it("shows the display name, not the id", () => {
		expect(workspaceTitle("Team notes", "ws_8f3a")).toBe("Team notes");
	});
	it("falls back to the id when the name is unknown or blank", () => {
		expect(workspaceTitle(null, "ws_8f3a")).toBe("ws_8f3a");
		expect(workspaceTitle(undefined, "ws_8f3a")).toBe("ws_8f3a");
		expect(workspaceTitle("   ", "ws_8f3a")).toBe("ws_8f3a");
	});
});
