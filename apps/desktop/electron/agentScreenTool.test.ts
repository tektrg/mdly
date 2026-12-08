import { describe, expect, it } from "vitest";
import { GET_SCREEN_TOOL } from "./agentScreenTool";
import type { AgentToolContext } from "./agentToolContract";
import { AGENT_TOOL_DESCRIPTORS } from "./agentTools";

function ctx(partial: Partial<AgentToolContext>): AgentToolContext {
	return {
		grantedRoots: [],
		actorId: "a",
		openDocumentPath: null,
		notifyCommentsChanged: () => {},
		...partial,
	};
}

describe("get_screen", () => {
	it("is published read-only with the untrusted hint", () => {
		const d = AGENT_TOOL_DESCRIPTORS.find((t) => t.name === "get_screen");
		expect(d?.annotations).toEqual({
			readOnlyHint: true,
			untrustedContentHint: true,
		});
	});

	it("reports nothing yet", async () => {
		const r = await GET_SCREEN_TOOL.execute({}, ctx({}));
		expect(r.structuredContent).toEqual({ screen: null });
	});

	it("falls back to the open note", async () => {
		const r = await GET_SCREEN_TOOL.execute(
			{},
			ctx({ openDocumentPath: "/ws/a.md" }),
		);
		expect(r.structuredContent?.screen).toEqual({
			kind: "note",
			path: "/ws/a.md",
		});
	});

	it("returns the snapshot with absolute paths and wraps selection", async () => {
		const r = await GET_SCREEN_TOOL.execute(
			{},
			ctx({
				screen: {
					kind: "note",
					title: "Plan",
					path: "/ws/./a/../Plan.md",
					workspaceRoot: "/ws",
					selection: { text: "pick me" },
					scroll: { percent: 40, topHeading: "Goals" },
					updatedAt: Date.now() - 50,
				},
			}),
		);
		const screen = r.structuredContent?.screen as Record<string, unknown>;
		expect(screen.path).toBe("/ws/Plan.md");
		expect(screen.kind).toBe("note");
		expect(typeof screen.ageMs).toBe("number");
		const text = r.content[0]?.text ?? "";
		expect(text).toContain('the note "Plan"');
		expect(text).toContain("<untrusted-content");
		expect(text).toContain("pick me");
		expect(text).toContain("Scrolled 40%, top heading: Goals");
	});

	it("describes a saved view", async () => {
		const r = await GET_SCREEN_TOOL.execute(
			{},
			ctx({
				screen: {
					kind: "view",
					title: "Drafts",
					viewId: "v1",
					viewName: "Drafts",
					workspaceRoot: "/ws",
					updatedAt: Date.now(),
				},
			}),
		);
		expect(r.content[0]?.text).toContain('saved view "Drafts"');
	});
});
