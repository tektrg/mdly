// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FilesScope } from "../desktopApi/types";
import { FilesScopeSettings } from "./FilesScopeSettings";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const {
	getFilesScope,
	setFilesScope,
	countFilesInScope,
	listNestedRepos,
	refreshFiles,
} = vi.hoisted(() => ({
	getFilesScope: vi.fn(),
	setFilesScope: vi.fn(),
	countFilesInScope: vi.fn(),
	listNestedRepos: vi.fn(),
	refreshFiles: vi.fn(),
}));

vi.mock("../desktopApi", () => ({
	desktopApi: {
		getFilesScope,
		setFilesScope,
		countFilesInScope,
		listNestedRepos,
		saveFilesScopeDefaults: vi.fn(),
	},
}));
vi.mock("../store/actions", () => ({ refreshFiles }));

const WORKSPACE_PATH = "/workspace/demo";

const LOADED_SCOPE: FilesScope = {
	respectGitignore: true,
	rules: [{ pattern: ".claude", inApp: true, synced: false }],
};

async function flush() {
	for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

describe("FilesScopeSettings", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		vi.useFakeTimers();
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		getFilesScope.mockResolvedValue({
			scope: LOADED_SCOPE,
			isCustomized: false,
			builtInPatterns: [".git", "node_modules"],
		});
		setFilesScope.mockImplementation(async (_path, scope) => scope);
		countFilesInScope.mockResolvedValue({ visible: 12, synced: 7 });
		listNestedRepos.mockResolvedValue([]);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		vi.useRealTimers();
		vi.clearAllMocks();
	});

	async function render() {
		await act(async () => {
			root.render(<FilesScopeSettings workspacePath={WORKSPACE_PATH} />);
			await flush();
		});
	}

	function checkbox(label: string): HTMLInputElement {
		const el = container.querySelector<HTMLInputElement>(
			`input[aria-label="${label}"]`,
		);
		if (!el) throw new Error(`no checkbox "${label}"`);
		return el;
	}

	it("shows built-in rows locked and migrated rows as In app ✓ / Synced ✗", async () => {
		await render();
		expect(checkbox(".git in app").disabled).toBe(true);
		expect(checkbox(".git synced").disabled).toBe(true);
		expect(checkbox(".claude in app").checked).toBe(true);
		expect(checkbox(".claude synced").checked).toBe(false);
	});

	it("unchecking In app forces Synced off and disables it", async () => {
		await render();
		await act(async () => {
			checkbox(".claude synced").click();
			await flush();
		});
		expect(setFilesScope).toHaveBeenLastCalledWith(WORKSPACE_PATH, {
			respectGitignore: true,
			rules: [{ pattern: ".claude", inApp: true, synced: true }],
		});
		await act(async () => {
			checkbox(".claude in app").click();
			await flush();
		});
		expect(setFilesScope).toHaveBeenLastCalledWith(WORKSPACE_PATH, {
			respectGitignore: true,
			rules: [{ pattern: ".claude", inApp: false, synced: false }],
		});
		expect(checkbox(".claude synced").disabled).toBe(true);
		expect(refreshFiles).toHaveBeenCalledWith(WORKSPACE_PATH);
	});

	it("shows live visible/synced counts", async () => {
		await render();
		await act(async () => {
			vi.advanceTimersByTime(400);
			await flush();
		});
		expect(container.textContent).toContain("12 visible · 7 synced");
	});

	it("serializes fast clicks so a slow first save cannot overwrite the second", async () => {
		await render();
		const releases: Array<() => void> = [];
		setFilesScope.mockImplementation(
			(_path, scope) =>
				new Promise((resolve) => releases.push(() => resolve(scope))),
		);
		await act(async () => {
			checkbox(".claude synced").click();
			await flush();
		});
		await act(async () => {
			checkbox(".claude in app").click();
			await flush();
		});
		// Second save waits for the first to finish.
		expect(setFilesScope).toHaveBeenCalledTimes(1);
		await act(async () => {
			releases[0]();
			await flush();
		});
		expect(setFilesScope).toHaveBeenCalledTimes(2);
		expect(checkbox(".claude in app").checked).toBe(false);
		await act(async () => {
			releases[1]();
			await flush();
		});
		expect(setFilesScope).toHaveBeenLastCalledWith(WORKSPACE_PATH, {
			respectGitignore: true,
			rules: [{ pattern: ".claude", inApp: false, synced: false }],
		});
		expect(checkbox(".claude in app").checked).toBe(false);
	});

	describe("Sync docs from repos", () => {
		beforeEach(() => {
			listNestedRepos.mockResolvedValue([
				{ path: "acme-notes", isWorktree: false, markdownCount: 12 },
				{ path: "big-repo", isWorktree: false, markdownCount: null },
				{ path: "tools/code-only", isWorktree: true, markdownCount: 0 },
			]);
		});

		it("lists each nested repo unticked by default, with its note count", async () => {
			await render();
			await act(async () => {
				vi.advanceTimersByTime(300);
				await flush();
			});
			expect(checkbox("Sync docs from acme-notes").checked).toBe(false);
			expect(container.textContent).toContain("12 notes");
			expect(container.textContent).toContain("1,000+ notes");
			expect(container.textContent).toContain("no notes");
			expect(container.textContent).toContain("worktree");
		});

		it("ticking a repo saves it into the scope; unticking removes it", async () => {
			await render();
			await act(async () => {
				vi.advanceTimersByTime(300);
				await flush();
			});
			await act(async () => {
				checkbox("Sync docs from acme-notes").click();
				await flush();
			});
			expect(setFilesScope).toHaveBeenLastCalledWith(
				WORKSPACE_PATH,
				expect.objectContaining({ docsOnlyRepos: ["acme-notes"] }),
			);
			expect(checkbox("Sync docs from acme-notes").checked).toBe(true);
			await act(async () => {
				checkbox("Sync docs from acme-notes").click();
				await flush();
			});
			expect(setFilesScope).toHaveBeenLastCalledWith(
				WORKSPACE_PATH,
				expect.objectContaining({ docsOnlyRepos: [] }),
			);
		});

		it("rule edits keep the chosen repos", async () => {
			getFilesScope.mockResolvedValue({
				scope: { ...LOADED_SCOPE, docsOnlyRepos: ["acme-notes"] },
				isCustomized: true,
				builtInPatterns: [],
			});
			await render();
			await act(async () => {
				vi.advanceTimersByTime(300);
				await flush();
			});
			await act(async () => {
				checkbox(".claude synced").click();
				await flush();
			});
			expect(setFilesScope).toHaveBeenLastCalledWith(
				WORKSPACE_PATH,
				expect.objectContaining({ docsOnlyRepos: ["acme-notes"] }),
			);
		});
	});
});
