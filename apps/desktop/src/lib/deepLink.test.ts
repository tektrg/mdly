import { describe, expect, it, vi } from "vitest";
import { applyDeepLink, type DeepLinkDeps } from "./deepLink";

function makeDeps(current: string | null = null) {
	let workspace = current;
	const deps: DeepLinkDeps = {
		currentWorkspace: () => workspace,
		openWorkspace: vi.fn(async (path: string) => {
			workspace = path;
			return true;
		}),
		openDocument: vi.fn(async () => {}),
		savedViews: vi.fn(() => [{ id: "v1", name: "Content board" }]),
		selectSavedView: vi.fn(),
		selectBuiltInView: vi.fn(),
		wait: vi.fn(async () => {}),
	};
	return deps;
}

describe("applyDeepLink", () => {
	it("opens workspace, view by name and document", async () => {
		const deps = makeDeps();
		const ok = await applyDeepLink(
			{ workspace: "/w/north", path: "skills/a.md", view: "content BOARD" },
			deps,
		);
		expect(ok).toBe(true);
		expect(deps.openWorkspace).toHaveBeenCalledWith("/w/north");
		expect(deps.selectSavedView).toHaveBeenCalledWith("v1");
		expect(deps.openDocument).toHaveBeenCalledWith("/w/north/skills/a.md");
	});

	it("keeps the current workspace and picks a built-in view", async () => {
		const deps = makeDeps("/w/north");
		await applyDeepLink(
			{ workspace: "/w/north", path: null, view: "tag" },
			deps,
		);
		expect(deps.openWorkspace).not.toHaveBeenCalled();
		expect(deps.selectBuiltInView).toHaveBeenCalledWith("tag");
	});

	it("gives up on a missing view after waiting, still opens the doc", async () => {
		const deps = makeDeps("/w");
		await applyDeepLink({ workspace: null, path: "a.md", view: "Nope" }, deps);
		expect(deps.selectSavedView).not.toHaveBeenCalled();
		expect(deps.wait).toHaveBeenCalledTimes(30);
		expect(deps.openDocument).toHaveBeenCalledWith("/w/a.md");
	});

	it("does nothing without a workspace", async () => {
		const deps = makeDeps(null);
		expect(
			await applyDeepLink({ workspace: null, path: "a.md", view: null }, deps),
		).toBe(false);
		expect(deps.openDocument).not.toHaveBeenCalled();
	});
});
