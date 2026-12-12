import { beforeEach, describe, expect, it, vi } from "vitest";
import { serialize } from "./persistence";
import { createDesktopApi, loadStoreActions } from "./storeTestHarness";

describe("desktop savePathContent", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("preserves newer editor content when an older save finishes", async () => {
		const api = createDesktopApi();
		let finishWrite: () => void = () => {};
		// Keep the disk write pending so we can simulate more typing before the
		// older save resolves back into the store.
		api.writeFileText.mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					finishWrite = resolve;
				}),
		);
		const { appStore, savePathContent, updateEditorContent, viewerStore } =
			await loadStoreActions(api);
		const path = "/workspace/note.md";

		appStore.set((current) => ({
			...current,
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				content: "draft 1",
				diskContent: "before",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		const save = savePathContent(path, "draft 1");
		await Promise.resolve();
		expect(api.writeFileText).toHaveBeenCalledWith(path, "draft 1");

		updateEditorContent(path, "draft 2");
		finishWrite();
		await save;

		expect(viewerStore.get().content).toBe("draft 2");
		expect(viewerStore.get().diskContent).toBe("draft 1");
		expect(viewerStore.get().externalChange).toEqual({ kind: "none" });
	});

	it("uses latest editor content when classifying disk changes", async () => {
		const api = createDesktopApi();
		// The file now matches what the user just typed, even though the save
		// that is finishing still has the older text.
		api.readFileText.mockResolvedValue("draft 2");
		const { appStore, savePathContent, updateEditorContent, viewerStore } =
			await loadStoreActions(api);
		const path = "/workspace/note.md";

		appStore.set((current) => ({
			...current,
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				content: "draft 1",
				diskContent: "before",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));
		updateEditorContent(path, "draft 2");

		await savePathContent(path, "draft 1");

		expect(api.writeFileText).not.toHaveBeenCalled();
		expect(viewerStore.get().content).toBe("draft 2");
		expect(viewerStore.get().diskContent).toBe("draft 2");
		expect(viewerStore.get().externalChange).toEqual({ kind: "none" });
	});

	it("force-saves unconditionally even right after an external change was auto-applied", async () => {
		const api = createDesktopApi();
		const { appStore, savePathContent, viewerStore } =
			await loadStoreActions(api);
		const path = "/workspace/note.md";

		appStore.set((current) => ({
			...current,
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				content: "my local edit",
				diskContent: "before",
				externalChange: { kind: "applied", previousContent: "original" },
				status: "ready",
				error: null,
			},
		}));

		// The idle/forced cut always calls savePathContent with force: true and
		// a historyCause, exactly like DocumentViewer's handleIdleOrForcedCut.
		// There is nothing left to "silently win" -- an applied external change
		// never blocks a save, guard-free.
		await savePathContent(path, "my local edit", {
			force: true,
			historyCause: "idle-session",
		});
		expect(api.writeFileText).toHaveBeenCalledWith(path, "my local edit", {
			historyCause: "idle-session",
		});
		expect(viewerStore.get().externalChange).toEqual({ kind: "none" });
	});
});

describe("desktop external change review", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("auto-applies a clean external edit and offers an Undo (R1)", async () => {
		const api = createDesktopApi();
		const { appStore, handleExternalFileChange, viewerStore } =
			await loadStoreActions(api);
		const path = "/workspace/note.md";

		appStore.set((current) => ({
			...current,
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				content: "original",
				diskContent: "original",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		handleExternalFileChange(path, "original\n\nexternal edit");

		// The external edit lands immediately -- no frozen baseline, no popup.
		expect(viewerStore.get().content).toBe("original\n\nexternal edit");
		expect(viewerStore.get().diskContent).toBe("original\n\nexternal edit");
		expect(viewerStore.get().externalChange).toEqual({
			kind: "applied",
			previousContent: "original",
		});
	});

	it("keeps auto-applying cumulative external edits, one Undo step at a time", async () => {
		const api = createDesktopApi();
		const { appStore, handleExternalFileChange, viewerStore } =
			await loadStoreActions(api);
		const path = "/workspace/note.md";

		appStore.set((current) => ({
			...current,
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				content: "original",
				diskContent: "original",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		handleExternalFileChange(path, "original\n\nfirst edit");
		expect(viewerStore.get().externalChange).toEqual({
			kind: "applied",
			previousContent: "original",
		});

		handleExternalFileChange(path, "original\n\nfirst edit\n\nsecond edit");

		expect(viewerStore.get().content).toBe(
			"original\n\nfirst edit\n\nsecond edit",
		);
		// Undo only steps back to just before the latest external edit, not all
		// the way to the pre-edit original.
		expect(viewerStore.get().externalChange).toEqual({
			kind: "applied",
			previousContent: "original\n\nfirst edit",
		});
	});

	it("still offers Undo when a second external write reverts to the original content", async () => {
		const api = createDesktopApi();
		const { appStore, handleExternalFileChange, viewerStore } =
			await loadStoreActions(api);
		const path = "/workspace/note.md";

		appStore.set((current) => ({
			...current,
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				content: "original",
				diskContent: "original",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		handleExternalFileChange(path, "original\n\nexternal edit");
		expect(viewerStore.get().externalChange.kind).toBe("applied");

		// The external tool undoes its own edit -- this is just another disk
		// change, auto-applied like any other, with its own Undo.
		handleExternalFileChange(path, "original");

		expect(viewerStore.get().content).toBe("original");
		expect(viewerStore.get().externalChange).toEqual({
			kind: "applied",
			previousContent: "original\n\nexternal edit",
		});
	});

	it("keeps silently reloading non-Markdown files instead of raising a review badge (R15)", async () => {
		const api = createDesktopApi();
		const { appStore, handleExternalFileChange, viewerStore } =
			await loadStoreActions(api);
		const path = "/workspace/notes.txt";

		appStore.set((current) => ({
			...current,
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				content: "original",
				diskContent: "original",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		handleExternalFileChange(path, "original\n\nexternal edit");

		// Exactly the pre-Slice-3 silent-swap behavior: no badge, content
		// updates immediately.
		expect(viewerStore.get().externalChange).toEqual({ kind: "none" });
		expect(viewerStore.get().content).toBe("original\n\nexternal edit");
		expect(viewerStore.get().diskContent).toBe("original\n\nexternal edit");
	});

	it("scopes the pending review to the path it belongs to, not whatever is currently open (R27)", async () => {
		const api = createDesktopApi();
		const { appStore, handleExternalFileChange, viewerStore } =
			await loadStoreActions(api);
		const openPath = "/workspace/open.md";

		appStore.set((current) => ({
			...current,
			document: {
				...current.document,
				currentPath: openPath,
				lastOpenedPath: openPath,
				content: "open content",
				diskContent: "open content",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		handleExternalFileChange("/workspace/other.md", "unrelated change");

		expect(viewerStore.get().currentPath).toBe(openPath);
		expect(viewerStore.get().externalChange).toEqual({ kind: "none" });
	});

	describe("undoExternalChange", () => {
		it("restores previousContent, clears the pending applied change, and saves it", async () => {
			const api = createDesktopApi();
			api.readFileText.mockImplementation(
				async () => "original\n\nexternal edit",
			);
			const { appStore, undoExternalChange, viewerStore } =
				await loadStoreActions(api);
			const path = "/workspace/note.md";

			appStore.set((current) => ({
				...current,
				document: {
					...current.document,
					currentPath: path,
					lastOpenedPath: path,
					content: "original\n\nexternal edit",
					diskContent: "original\n\nexternal edit",
					externalChange: { kind: "applied", previousContent: "original" },
					status: "ready",
					error: null,
				},
			}));

			await undoExternalChange();

			expect(viewerStore.get().content).toBe("original");
			expect(viewerStore.get().diskContent).toBe("original");
			expect(viewerStore.get().externalChange).toEqual({ kind: "none" });
			expect(api.writeFileText).toHaveBeenCalledWith(path, "original", {
				historyCause: "manual",
			});
		});

		it("is a no-op when there is no applied external change to undo", async () => {
			const api = createDesktopApi();
			const { appStore, undoExternalChange, viewerStore } =
				await loadStoreActions(api);
			const path = "/workspace/note.md";

			appStore.set((current) => ({
				...current,
				document: {
					...current.document,
					currentPath: path,
					lastOpenedPath: path,
					content: "original",
					diskContent: "original",
					externalChange: { kind: "none" },
					status: "ready",
					error: null,
				},
			}));

			await undoExternalChange();

			expect(viewerStore.get().content).toBe("original");
			expect(viewerStore.get().externalChange).toEqual({ kind: "none" });
			expect(api.writeFileText).not.toHaveBeenCalled();
		});
	});
});

describe("desktop delete after an external change was auto-applied (QA4a)", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("completes cleanly, no thrown error, and clears the viewer", async () => {
		const api = createDesktopApi();
		const { appStore, deleteMarkdownFile, viewerStore } =
			await loadStoreActions(api);
		const path = "/workspace/note.md";

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path, modified_at: 1 }],
			},
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				content: "changed outside",
				diskContent: "changed outside",
				externalChange: { kind: "applied", previousContent: "original" },
				status: "ready",
				error: null,
			},
		}));

		await expect(deleteMarkdownFile(path)).resolves.toBeUndefined();

		expect(viewerStore.get().currentPath).toBeNull();
		expect(viewerStore.get().externalChange).toEqual({ kind: "none" });
	});
});

describe("desktop rename/move after an external change was auto-applied", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	const externalEditText = "original\n\nexternal edit";

	function setAppliedChangeDocument(
		appStore: Awaited<ReturnType<typeof loadStoreActions>>["appStore"],
		path: string,
	) {
		appStore.set((current) => ({
			...current,
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				// The external edit already landed -- content/diskContent hold the
				// real, most-recent bytes; only the one-shot Undo option remains.
				content: externalEditText,
				diskContent: externalEditText,
				externalChange: { kind: "applied", previousContent: "original" },
				status: "ready",
				error: null,
			},
		}));
	}

	it("renameMarkdownFile force-saves the current content before renaming, guard-free", async () => {
		const api = createDesktopApi();
		api.readFileText.mockResolvedValue(externalEditText);
		api.listDirectory.mockResolvedValue({
			files: [{ path: "/workspace/renamed.md", modified_at: 1 }],
			folders: [],
		});
		const { appStore, renameMarkdownFile, viewerStore } =
			await loadStoreActions(api);
		const path = "/workspace/original.md";

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path, modified_at: 1 }],
			},
		}));
		setAppliedChangeDocument(appStore, path);

		await renameMarkdownFile(path, "renamed");

		// The rename's pre-move force-save now runs unconditionally -- there is
		// no frozen baseline left to protect.
		expect(api.writeFileText).toHaveBeenCalledWith(path, externalEditText);
		expect(api.renameFile).toHaveBeenCalledWith(path, "/workspace/renamed.md");
		expect(viewerStore.get().currentPath).toBe("/workspace/renamed.md");
		expect(viewerStore.get().content).toBe(externalEditText);
	});

	it("moveSidebarItem force-saves the current content before moving, guard-free", async () => {
		const api = createDesktopApi();
		api.listDirectory.mockResolvedValue({
			files: [{ path: "/workspace/archive/note.md", modified_at: 1 }],
			folders: [],
		});
		const { appStore, moveSidebarItem, viewerStore } =
			await loadStoreActions(api);
		const path = "/workspace/note.md";

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path, modified_at: 1 }],
			},
		}));
		setAppliedChangeDocument(appStore, path);

		await moveSidebarItem({ kind: "file", path }, "/workspace/archive");

		expect(api.writeFileText).toHaveBeenCalledWith(path, externalEditText);
		expect(api.renameFile).toHaveBeenCalledWith(
			path,
			"/workspace/archive/note.md",
		);
		expect(viewerStore.get().currentPath).toBe("/workspace/archive/note.md");
		// The force-save's own write-back already cleared the applied change --
		// the Undo pill does not survive a move it was part of saving through.
		expect(viewerStore.get().externalChange).toEqual({ kind: "none" });
	});

	it("moveMarkdownFileToFolder force-saves the current content before moving, guard-free", async () => {
		const api = createDesktopApi();
		api.readFileText.mockResolvedValue(externalEditText);
		api.listDirectory.mockResolvedValue({
			files: [{ path: "/workspace/archive/note.md", modified_at: 1 }],
			folders: [{ path: "/workspace/archive", modified_at: 1 }],
		});
		const { appStore, moveMarkdownFileToFolder, viewerStore } =
			await loadStoreActions(api);
		const path = "/workspace/note.md";

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path, modified_at: 1 }],
			},
		}));
		setAppliedChangeDocument(appStore, path);

		const moved = await moveMarkdownFileToFolder(
			path,
			"/workspace/archive",
			"/workspace",
		);

		expect(moved).toBe(true);
		expect(api.writeFileText).toHaveBeenCalledWith(path, externalEditText);
		expect(api.renameFile).toHaveBeenCalledWith(
			path,
			"/workspace/archive/note.md",
		);
		expect(viewerStore.get().currentPath).toBe("/workspace/archive/note.md");
		expect(viewerStore.get().content).toBe(externalEditText);
	});
});

describe("desktop sidebar discovery preferences", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("passes the ignored-files preference when refreshing files", async () => {
		const api = createDesktopApi();
		const {
			appStore,
			refreshFiles,
			setShowIgnoredWorkspaceFiles,
			workspaceStore,
		} = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
			},
		}));

		await refreshFiles();
		expect(api.listDirectory).toHaveBeenLastCalledWith("/workspace", {
			includeIgnoredWorkspaceFiles: false,
		});

		setShowIgnoredWorkspaceFiles(true);
		await Promise.resolve();

		expect(api.listDirectory).toHaveBeenLastCalledWith("/workspace", {
			includeIgnoredWorkspaceFiles: true,
		});
		expect(workspaceStore.get().workspacePath).toBe("/workspace");
	});

	it("does not scan a persisted workspace before startup routing restores it", async () => {
		const api = createDesktopApi();
		const { restorePersistedWorkspace, workspaceStore } =
			await loadStoreActions(api, {
				workspace: {
					workspacePath: "/large-workspace",
					recentWorkspaces: ["/large-workspace"],
					lastOpenedPaths: {},
					sortMode: "recent",
				},
			});

		expect(workspaceStore.get().workspacePath).toBe("/large-workspace");
		expect(api.listDirectory).not.toHaveBeenCalled();

		await restorePersistedWorkspace();

		expect(api.listDirectory).toHaveBeenCalledWith("/large-workspace", {
			includeIgnoredWorkspaceFiles: false,
		});
	});

	it("turns tabs on for the workspace reopened at launch", async () => {
		const api = createDesktopApi();
		const { restorePersistedWorkspace } = await loadStoreActions(api, {
			workspace: {
				workspacePath: "/ws-launch",
				recentWorkspaces: ["/ws-launch"],
				lastOpenedPaths: {},
				sortMode: "recent",
			},
		});
		const { tabsEnabledStore } = await import("../tabs/tabStore");
		expect(tabsEnabledStore.get()).toBe(false);
		await restorePersistedWorkspace();
		expect(tabsEnabledStore.get()).toBe(true);
	});
});

describe("desktop renameMarkdownFile", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("reopens the active file from its renamed path", async () => {
		const api = createDesktopApi();
		api.readFileText.mockResolvedValue("embed content");
		api.listDirectory.mockResolvedValue({
			files: [{ path: "/workspace/renamed.md", modified_at: 1 }],
			folders: [],
		});
		const { appStore, renameMarkdownFile, viewerStore, workspaceStore } =
			await loadStoreActions(api);
		const path = "/workspace/original.md";

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path, modified_at: 1 }],
				lastOpenedPaths: { "/workspace": path },
			},
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				content: "embed content",
				diskContent: "embed content",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		await renameMarkdownFile(path, "renamed");

		expect(api.renameFile).toHaveBeenCalledWith(path, "/workspace/renamed.md");
		expect(api.readFileText).toHaveBeenLastCalledWith("/workspace/renamed.md");
		expect(viewerStore.get().currentPath).toBe("/workspace/renamed.md");
		expect(viewerStore.get().content).toBe("embed content");
		expect(workspaceStore.get().lastOpenedPaths["/workspace"]).toBe(
			"/workspace/renamed.md",
		);
	});

	it("renames a symlink target without moving the sidebar link", async () => {
		const api = createDesktopApi();
		api.readFileText.mockResolvedValue("target content");
		api.listDirectory.mockResolvedValue({
			files: [
				{
					path: "/workspace/linked.md",
					modified_at: 2,
					is_symlink: true,
					symlink_target: "/outside/target-renamed.md",
					symlink_target_exists: true,
				},
			],
			folders: [],
		});
		const { appStore, renameMarkdownFile, viewerStore, workspaceStore } =
			await loadStoreActions(api);
		const path = "/workspace/linked.md";

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{
						path,
						modified_at: 1,
						is_symlink: true,
						symlink_target: "/outside/target.md",
						symlink_target_exists: true,
					},
				],
				lastOpenedPaths: { "/workspace": path },
			},
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				content: "target content",
				diskContent: "target content",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		await renameMarkdownFile(path, "target-renamed");

		expect(api.renameSymlinkTarget).toHaveBeenCalledWith(
			path,
			"target-renamed.md",
		);
		expect(api.renameFile).not.toHaveBeenCalled();
		expect(viewerStore.get().currentPath).toBe(path);
		expect(workspaceStore.get().files[0]).toMatchObject({
			path,
			symlink_target: "/outside/target-renamed.md",
		});
	});

	it("updates pinned note paths in workspace config", async () => {
		const api = createDesktopApi();
		const { appStore, renameMarkdownFile, workspaceStore } =
			await loadStoreActions(api);
		const path = "/workspace/original.md";

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path, modified_at: 1 }],
				pinnedNotes: [path],
			},
		}));

		await renameMarkdownFile(path, "renamed");

		expect(workspaceStore.get().pinnedNotes).toEqual(["/workspace/renamed.md"]);
		expect(api.writeWorkspaceConfig).toHaveBeenCalledWith("/workspace", {
			version: 1,
			pinnedNotes: ["renamed.md"],
		});
	});

	it("renames to nested paths relative to the current folder", async () => {
		const api = createDesktopApi();
		api.listDirectory.mockResolvedValue({
			files: [{ path: "/workspace/notes/archive/q1-plan.md", modified_at: 1 }],
			folders: [],
		});
		const { appStore, renameMarkdownFile, viewerStore } =
			await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path: "/workspace/notes/plan.md", modified_at: 1 }],
			},
			document: {
				...current.document,
				currentPath: "/workspace/notes/plan.md",
				lastOpenedPath: "/workspace/notes/plan.md",
				content: "plan",
				diskContent: "plan",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		await renameMarkdownFile("/workspace/notes/plan.md", "archive/q1-plan");

		expect(api.renameFile).toHaveBeenCalledWith(
			"/workspace/notes/plan.md",
			"/workspace/notes/archive/q1-plan.md",
		);
		expect(viewerStore.get().currentPath).toBe(
			"/workspace/notes/archive/q1-plan.md",
		);
	});

	it("renames to nested paths in Windows workspaces", async () => {
		const api = createDesktopApi();
		api.listDirectory.mockResolvedValue({
			files: [
				{ path: "C:/workspace/notes/archive/q1-plan.md", modified_at: 1 },
			],
			folders: [],
		});
		const { appStore, renameMarkdownFile, viewerStore } =
			await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "C:\\workspace",
				files: [{ path: "C:\\workspace\\notes\\plan.md", modified_at: 1 }],
			},
			document: {
				...current.document,
				currentPath: "C:\\workspace\\notes\\plan.md",
				lastOpenedPath: "C:\\workspace\\notes\\plan.md",
				content: "plan",
				diskContent: "plan",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		await renameMarkdownFile(
			"C:\\workspace\\notes\\plan.md",
			"archive/q1-plan",
		);

		expect(api.renameFile).toHaveBeenCalledWith(
			"C:\\workspace\\notes\\plan.md",
			"C:/workspace/notes/archive/q1-plan.md",
		);
		expect(viewerStore.get().currentPath).toBe(
			"C:/workspace/notes/archive/q1-plan.md",
		);
	});

	it("does not rename a missing asset folder", async () => {
		const api = createDesktopApi();
		const { appStore, renameMarkdownFile } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path: "/workspace/notes/draft.md", modified_at: 1 }],
			},
		}));

		await renameMarkdownFile("/workspace/notes/draft.md", "archive/draft");

		expect(api.pathExists).toHaveBeenCalledWith(
			"/workspace/notes/draft.assets",
		);
		expect(api.renameFile).toHaveBeenCalledTimes(1);
		expect(api.renameFile).toHaveBeenCalledWith(
			"/workspace/notes/draft.md",
			"/workspace/notes/archive/draft.md",
		);
		expect(api.renameFile).not.toHaveBeenCalledWith(
			"/workspace/notes/draft.assets",
			"/workspace/notes/archive/draft.assets",
		);
	});

	it("rejects rename paths outside the workspace", async () => {
		const api = createDesktopApi();
		const { appStore, renameMarkdownFile } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path: "/workspace/original.md", modified_at: 1 }],
			},
		}));

		await renameMarkdownFile("/workspace/original.md", "../outside.md");

		expect(api.renameFile).not.toHaveBeenCalled();
	});

	it("updates backlinks to the renamed file", async () => {
		const api = createDesktopApi();
		api.pathExists.mockResolvedValue(true);
		api.readFileText.mockImplementation(async (path: string) => {
			if (path === "/workspace/notes/source.md") {
				return [
					"[Target](../target.md)",
					'[Titled](../target.md "caption")',
					"![Image](../target.assets/image.png)",
					"[[target.md|Target]]",
				].join("\n");
			}
			return "target";
		});
		const { appStore, renameMarkdownFile } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: "/workspace/notes/source.md", modified_at: 1 },
					{ path: "/workspace/target.md", modified_at: 1 },
				],
			},
		}));

		await renameMarkdownFile("/workspace/target.md", "renamed");

		expect(api.writeFileText).toHaveBeenCalledWith(
			"/workspace/notes/source.md",
			[
				"[Target](../renamed.md)",
				'[Titled](../renamed.md "caption")',
				"![Image](../renamed.assets/image.png)",
				"[[renamed.md|Target]]",
			].join("\n"),
		);
	});

	it("renames the associated asset folder and updates refs", async () => {
		const api = createDesktopApi();
		api.pathExists.mockResolvedValue(true);
		api.readFileText.mockImplementation(async (path: string) => {
			if (path === "/workspace/learning.md") {
				return "![Recall](effective-learning-techniques.assets/recall.jpg)";
			}
			return "";
		});
		const { appStore, renameMarkdownFile } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{
						path: "/workspace/effective-learning-techniques.md",
						modified_at: 1,
					},
				],
			},
		}));

		await renameMarkdownFile(
			"/workspace/effective-learning-techniques.md",
			"learning",
		);

		expect(api.renameFile).toHaveBeenCalledWith(
			"/workspace/effective-learning-techniques.assets",
			"/workspace/learning.assets",
		);
		expect(api.writeFileText).toHaveBeenCalledWith(
			"/workspace/learning.md",
			"![Recall](learning.assets/recall.jpg)",
		);
	});

	it("preserves unsaved edits when rewriting backlinks in the open file", async () => {
		const api = createDesktopApi();
		api.readFileText.mockImplementation(async (path: string) => {
			if (path === "/workspace/source.md") return "[Target](target.md)";
			return "target";
		});
		const { appStore, renameMarkdownFile, viewerStore } =
			await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: "/workspace/source.md", modified_at: 1 },
					{ path: "/workspace/target.md", modified_at: 1 },
				],
			},
			document: {
				...current.document,
				currentPath: "/workspace/source.md",
				lastOpenedPath: "/workspace/source.md",
				content: "[Target](target.md)\nunsaved edit",
				diskContent: "[Target](target.md)",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		await renameMarkdownFile("/workspace/target.md", "renamed");

		expect(api.writeFileText).toHaveBeenCalledWith(
			"/workspace/source.md",
			"[Target](renamed.md)\nunsaved edit",
		);
		expect(viewerStore.get().content).toBe(
			"[Target](renamed.md)\nunsaved edit",
		);
	});
});

describe("desktop moveSidebarItem", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("moves a file to a folder and updates opened state", async () => {
		const api = createDesktopApi();
		api.listDirectory.mockResolvedValue({
			files: [{ path: "/workspace/archive/note.md", modified_at: 1 }],
			folders: [],
		});
		const { appStore, moveSidebarItem, viewerStore, workspaceStore } =
			await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: "/workspace/note.md", modified_at: 1 },
					{ path: "/workspace/archive/existing.md", modified_at: 1 },
				],
				pinnedNotes: ["/workspace/note.md"],
				lastOpenedPaths: { "/workspace": "/workspace/note.md" },
			},
			document: {
				...current.document,
				currentPath: "/workspace/note.md",
				lastOpenedPath: "/workspace/note.md",
				content: "draft",
				diskContent: "draft",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		await moveSidebarItem(
			{ kind: "file", path: "/workspace/note.md" },
			"/workspace/archive",
		);

		expect(api.renameFile).toHaveBeenCalledWith(
			"/workspace/note.md",
			"/workspace/archive/note.md",
		);
		expect(viewerStore.get().currentPath).toBe("/workspace/archive/note.md");
		expect(workspaceStore.get().pinnedNotes).toEqual([
			"/workspace/archive/note.md",
		]);
		expect(api.writeWorkspaceConfig).toHaveBeenCalledWith("/workspace", {
			version: 1,
			pinnedNotes: ["archive/note.md"],
		});
	});

	it("moves a symlink file without rewriting target content", async () => {
		const api = createDesktopApi();
		api.pathExists.mockResolvedValue(true);
		api.listDirectory.mockResolvedValue({
			files: [
				{
					path: "/workspace/archive/linked.md",
					modified_at: 2,
					is_symlink: true,
					symlink_target: "/outside/target.md",
					symlink_target_exists: true,
				},
			],
			folders: [],
		});
		const { appStore, moveSidebarItem, workspaceStore } =
			await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{
						path: "/workspace/linked.md",
						modified_at: 1,
						is_symlink: true,
						symlink_target: "/outside/target.md",
						symlink_target_exists: true,
					},
				],
				folders: [{ path: "/workspace/archive", modified_at: 1 }],
			},
		}));

		await moveSidebarItem(
			{ kind: "file", path: "/workspace/linked.md" },
			"/workspace/archive",
		);

		expect(api.renameFile).toHaveBeenCalledWith(
			"/workspace/linked.md",
			"/workspace/archive/linked.md",
		);
		expect(api.readFileText).not.toHaveBeenCalled();
		expect(api.writeFileText).not.toHaveBeenCalled();
		expect(api.renameFile).not.toHaveBeenCalledWith(
			"/workspace/linked.assets",
			"/workspace/archive/linked.assets",
		);
		expect(workspaceStore.get().files[0]).toMatchObject({
			path: "/workspace/archive/linked.md",
			is_symlink: true,
		});
	});

	it("updates relative refs when moving a file", async () => {
		const api = createDesktopApi();
		api.readFileText.mockResolvedValue(
			[
				"![Recall](effective-learning-techniques.assets/recall-diagram.jpg)",
				'<iframe src="./file-index.html"></iframe>',
				"[External](https://example.com)",
			].join("\n"),
		);
		const { appStore, moveSidebarItem } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: "/workspace/samples/source.md", modified_at: 1 },
					{
						path: "/workspace/deeply/nested/folder/example.md",
						modified_at: 1,
					},
				],
			},
		}));

		await moveSidebarItem(
			{ kind: "file", path: "/workspace/samples/source.md" },
			"/workspace/deeply/nested/folder",
		);

		expect(api.writeFileText).toHaveBeenCalledWith(
			"/workspace/deeply/nested/folder/source.md",
			[
				"![Recall](../../../samples/effective-learning-techniques.assets/recall-diagram.jpg)",
				'<iframe src="../../../samples/file-index.html"></iframe>',
				"[External](https://example.com)",
			].join("\n"),
		);
	});

	it("moves the associated asset folder with a moved file", async () => {
		const api = createDesktopApi();
		api.pathExists.mockResolvedValue(true);
		api.readFileText.mockResolvedValue(
			"![Recall](source.assets/recall-diagram.jpg)",
		);
		const { appStore, moveSidebarItem } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: "/workspace/samples/source.md", modified_at: 1 },
					{
						path: "/workspace/deeply/nested/folder/example.md",
						modified_at: 1,
					},
				],
			},
		}));

		await moveSidebarItem(
			{ kind: "file", path: "/workspace/samples/source.md" },
			"/workspace/deeply/nested/folder",
		);

		expect(api.renameFile).toHaveBeenCalledWith(
			"/workspace/samples/source.assets",
			"/workspace/deeply/nested/folder/source.assets",
		);
		expect(api.writeFileText).not.toHaveBeenCalled();
	});

	it("suffixes folder conflicts and rewrites descendants", async () => {
		const api = createDesktopApi();
		api.readFileText.mockImplementation(async (path: string) => {
			if (path === "/workspace/archive/client 1/brief.md") {
				return "[Outside](../outside.md)";
			}
			return "outside";
		});
		const { appStore, moveSidebarItem, viewerStore } =
			await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: "/workspace/archive/client/existing.md", modified_at: 1 },
					{ path: "/workspace/client/brief.md", modified_at: 1 },
					{ path: "/workspace/outside.md", modified_at: 1 },
				],
			},
			document: {
				...current.document,
				currentPath: "/workspace/client/brief.md",
				lastOpenedPath: "/workspace/client/brief.md",
				content: "[Outside](../outside.md)",
				diskContent: "[Outside](../outside.md)",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		await moveSidebarItem(
			{ kind: "folder", folderId: "client/" },
			"/workspace/archive",
		);

		expect(api.renameFile).toHaveBeenCalledWith(
			"/workspace/client",
			"/workspace/archive/client 1",
		);
		expect(viewerStore.get().currentPath).toBe(
			"/workspace/archive/client 1/brief.md",
		);
		expect(api.writeFileText).toHaveBeenCalledWith(
			"/workspace/archive/client 1/brief.md",
			"[Outside](../../outside.md)",
		);
	});

	it("rewrites folder descendant refs and external backlinks", async () => {
		const api = createDesktopApi();
		api.readFileText.mockImplementation(async (path: string) => {
			if (path === "/workspace/archive/project/notes/a.md") {
				return [
					"[Outside](../../outside.md)",
					"[Peer](b.md)",
					'<img src="../../shared/image.png">',
				].join("\n");
			}
			if (path === "/workspace/archive/project/notes/b.md") {
				return "[Outside](../../outside.md)";
			}
			if (path === "/workspace/outside.md") {
				return ["[A](project/notes/a.md)", "[[project/notes/b.md|B]]"].join(
					"\n",
				);
			}
			return "";
		});
		const { appStore, moveSidebarItem } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: "/workspace/project/notes/a.md", modified_at: 1 },
					{ path: "/workspace/project/notes/b.md", modified_at: 1 },
					{ path: "/workspace/outside.md", modified_at: 1 },
				],
			},
		}));

		await moveSidebarItem(
			{ kind: "folder", folderId: "project/" },
			"/workspace/archive",
		);

		expect(api.writeFileText).toHaveBeenCalledWith(
			"/workspace/archive/project/notes/a.md",
			[
				"[Outside](../../../outside.md)",
				"[Peer](b.md)",
				'<img src="../../../shared/image.png">',
			].join("\n"),
		);
		expect(api.writeFileText).toHaveBeenCalledWith(
			"/workspace/archive/project/notes/b.md",
			"[Outside](../../../outside.md)",
		);
		expect(api.writeFileText).toHaveBeenCalledWith(
			"/workspace/outside.md",
			[
				"[A](archive/project/notes/a.md)",
				"[[archive/project/notes/b.md|B]]",
			].join("\n"),
		);
	});
});

describe("desktop moveMarkdownFileToFolder", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("moves a file with its existing name and updates pinned state", async () => {
		const api = createDesktopApi();
		api.listDirectory.mockResolvedValue({
			files: [{ path: "/workspace/archive/note.md", modified_at: 1 }],
			folders: [{ path: "/workspace/archive", modified_at: 1 }],
		});
		const { appStore, moveMarkdownFileToFolder, workspaceStore } =
			await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: "/workspace/note.md", modified_at: 1 },
					{ path: "/workspace/archive/existing.md", modified_at: 1 },
				],
				pinnedNotes: ["/workspace/note.md"],
			},
		}));

		await moveMarkdownFileToFolder(
			"/workspace/note.md",
			"/workspace/archive",
			"/workspace",
		);

		expect(api.renameFile).toHaveBeenCalledWith(
			"/workspace/note.md",
			"/workspace/archive/note.md",
		);
		expect(workspaceStore.get().pinnedNotes).toEqual([
			"/workspace/archive/note.md",
		]);
	});

	it("blocks target filename conflicts instead of suffixing", async () => {
		const api = createDesktopApi();
		const { appStore, moveMarkdownFileToFolder } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: "/workspace/note.md", modified_at: 1 },
					{ path: "/workspace/archive/note.md", modified_at: 1 },
				],
			},
		}));

		const moved = await moveMarkdownFileToFolder(
			"/workspace/note.md",
			"/workspace/archive",
			"/workspace",
		);

		expect(moved).toBe(false);
		expect(api.renameFile).not.toHaveBeenCalled();
	});

	it("moves the current file to another workspace and opens it there", async () => {
		const api = createDesktopApi();
		api.listDirectory.mockImplementation(async (path: string) => {
			if (path === "/target-workspace") {
				return {
					files: [{ path: "/target-workspace/note.md", modified_at: 2 }],
					folders: [],
				};
			}
			return { files: [], folders: [] };
		});
		api.readFileText.mockImplementation(async (path: string) =>
			path === "/target-workspace/note.md" ? "draft" : "before",
		);
		const { appStore, moveMarkdownFileToFolder, viewerStore, workspaceStore } =
			await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/source-workspace",
				files: [{ path: "/source-workspace/note.md", modified_at: 1 }],
				pinnedNotes: ["/source-workspace/note.md"],
				lastOpenedPaths: {
					"/source-workspace": "/source-workspace/note.md",
				},
			},
			document: {
				...current.document,
				currentPath: "/source-workspace/note.md",
				lastOpenedPath: "/source-workspace/note.md",
				content: "draft",
				diskContent: "draft",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		const moved = await moveMarkdownFileToFolder(
			"/source-workspace/note.md",
			"/target-workspace",
			"/target-workspace",
		);

		expect(moved).toBe(true);
		expect(api.renameFile).toHaveBeenCalledWith(
			"/source-workspace/note.md",
			"/target-workspace/note.md",
		);
		expect(api.writeWorkspaceConfig).toHaveBeenCalledWith("/source-workspace", {
			version: 1,
			pinnedNotes: [],
		});
		expect(workspaceStore.get().workspacePath).toBe("/target-workspace");
		expect(viewerStore.get().currentPath).toBe("/target-workspace/note.md");
		expect(viewerStore.get().content).toBe("draft");
	});
});

describe("desktop loadPath", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("records a history revision for the outgoing file's unsaved edit on a workspace/file switch (R17)", async () => {
		// EditorView's own unmount-cleanup forced cut always no-ops for this
		// switch (savePathContent's currentPath guard has already flipped to the
		// new path by the time it runs) — loadPath's own proactive outgoing-file
		// save is the only place this edit can be tagged with history, since it
		// runs before currentPath moves.
		const api = createDesktopApi();
		const outgoingPath = "/workspace/a.md";
		const nextPath = "/workspace/b.md";
		api.readFileText.mockImplementation(async (path: string) =>
			path === nextPath ? "b content" : "before",
		);
		const { appStore, loadPath, viewerStore } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: outgoingPath, modified_at: 1 },
					{ path: nextPath, modified_at: 1 },
				],
			},
			document: {
				...current.document,
				currentPath: outgoingPath,
				lastOpenedPath: outgoingPath,
				content: "unsaved edit on a.md",
				diskContent: "before",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		await loadPath(nextPath);

		expect(api.writeFileText).toHaveBeenCalledWith(
			outgoingPath,
			"unsaved edit on a.md",
			{ historyCause: "idle-session" },
		);
		expect(viewerStore.get().currentPath).toBe(nextPath);
		expect(viewerStore.get().content).toBe("b content");
	});

	it("refreshes the sidebar when a selected file no longer exists", async () => {
		const api = createDesktopApi();
		const missingPath = "/workspace/missing.md";
		const remainingPath = "/workspace/remaining.md";
		api.readFileText.mockRejectedValue(
			new Error(`ENOENT: no such file or directory, open '${missingPath}'`),
		);
		api.listDirectory.mockResolvedValue({
			files: [{ path: remainingPath, modified_at: 2 }],
			folders: [],
		});
		const { appStore, loadPath, workspaceStore } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: missingPath, modified_at: 1 },
					{ path: remainingPath, modified_at: 2 },
				],
			},
		}));

		await loadPath(missingPath);

		await vi.waitFor(() => {
			expect(workspaceStore.get().files).toEqual([
				{ path: remainingPath, modified_at: 2 },
			]);
		});
	});

	it("debounces repeated missing-file sidebar refreshes", async () => {
		vi.useFakeTimers();
		try {
			const api = createDesktopApi();
			api.readFileText.mockRejectedValue(
				new Error("ENOENT: no such file or directory"),
			);
			api.listDirectory.mockResolvedValue({ files: [], folders: [] });
			const { appStore, loadPath } = await loadStoreActions(api);

			appStore.set((current) => ({
				...current,
				workspace: {
					...current.workspace,
					workspacePath: "/workspace",
					files: [
						{ path: "/workspace/a.md", modified_at: 1 },
						{ path: "/workspace/b.md", modified_at: 1 },
					],
				},
			}));

			await loadPath("/workspace/a.md");
			await loadPath("/workspace/b.md");

			expect(api.listDirectory).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(250);

			expect(api.listDirectory).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("desktop loadPath — warm tabs", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	async function setup() {
		const api = createDesktopApi();
		const disk: Record<string, string> = {
			"/workspace/a.md": "a v1",
			"/workspace/b.md": "b v1",
		};
		api.readFileText.mockImplementation(async (path: string) => disk[path]);
		const loaded = await loadStoreActions(api);
		const mounted = await import("../tabs/mountedDocs");
		loaded.appStore.set((current) => ({
			...current,
			workspace: { ...current.workspace, workspacePath: "/workspace" },
		}));
		return { api, disk, ...loaded, mounted };
	}

	it("parks the note being left and brings it back without resetting its editor", async () => {
		const { api, loadPath, viewerStore, mounted } = await setup();
		await loadPath("/workspace/a.md");
		await loadPath("/workspace/b.md");
		expect(mounted.mountedDocsStore.get().paths).toEqual([
			"/workspace/b.md",
			"/workspace/a.md",
		]);
		expect(mounted.parkedDoc("/workspace/a.md")?.content).toBe("a v1");

		const reads = api.readFileText.mock.calls.length;
		const back = loadPath("/workspace/a.md");
		await back;
		// Shown from the parked state (same text => the editor is not reset).
		expect(viewerStore.get().currentPath).toBe("/workspace/a.md");
		expect(viewerStore.get().content).toBe("a v1");
		expect(viewerStore.get().status).toBe("ready");
		expect(mounted.parkedDoc("/workspace/a.md")).toBeUndefined();
		expect(mounted.parkedDoc("/workspace/b.md")?.content).toBe("b v1");
		// One background disk check, not a blocking load.
		await vi.waitFor(() =>
			expect(api.readFileText.mock.calls.length).toBe(reads + 1),
		);
	});

	it("a disk change while hidden lands in the parked note and fades in when shown", async () => {
		const { disk, loadPath, viewerStore, handleExternalFileChange, mounted } =
			await setup();
		await loadPath("/workspace/a.md");
		await loadPath("/workspace/b.md");
		disk["/workspace/a.md"] = "a v2 (agent)";
		handleExternalFileChange("/workspace/a.md", "a v2 (agent)");
		// The active note is untouched.
		expect(viewerStore.get().content).toBe("b v1");
		expect(mounted.parkedDoc("/workspace/a.md")?.content).toBe("a v2 (agent)");

		await loadPath("/workspace/a.md");
		expect(viewerStore.get().content).toBe("a v2 (agent)");
		expect(viewerStore.get().externalChange).toEqual({
			kind: "applied",
			previousContent: "a v1",
		});
	});

	it("deleting a warm note unmounts it", async () => {
		const { loadPath, mounted } = await setup();
		await loadPath("/workspace/a.md");
		await loadPath("/workspace/b.md");
		mounted.dropMounted("/workspace/a.md");
		expect(mounted.mountedDocsStore.get().paths).toEqual(["/workspace/b.md"]);
	});
});

describe("desktop workspace switching", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("returns false and leaves workspace unchanged when the folder picker is canceled", async () => {
		const api = createDesktopApi();
		api.openFolderPicker.mockResolvedValue(undefined);
		const { openWorkspace, workspaceStore } = await loadStoreActions(api);

		const opened = await openWorkspace();

		expect(opened).toBe(false);
		expect(api.openFolderPicker).toHaveBeenCalledOnce();
		expect(api.listDirectory).not.toHaveBeenCalled();
		expect(api.readWorkspaceConfig).not.toHaveBeenCalled();
		expect(workspaceStore.get().workspacePath).toBe(null);
	});

	it("returns true after opening a picked workspace", async () => {
		const api = createDesktopApi();
		api.openFolderPicker.mockResolvedValue("/workspace");
		const { openWorkspace, workspaceStore } = await loadStoreActions(api);

		const opened = await openWorkspace();

		expect(opened).toBe(true);
		expect(workspaceStore.get().workspacePath).toBe("/workspace");
		expect(workspaceStore.get().recentWorkspaces[0]).toBe("/workspace");
	});

	it("still reports the workspace as opened (with an empty file list) when listing fails", async () => {
		// A workspace switch (e.g. clicking a recent workspace) can fail server-side
		// for reasons like a revoked grant. It must surface an error, not silently
		// pretend the folder is empty with no explanation.
		const api = createDesktopApi();
		api.listDirectory.mockRejectedValue(
			new Error("Path is outside granted scope"),
		);
		const { openWorkspace, workspaceStore } = await loadStoreActions(api);

		const opened = await openWorkspace("/workspace");

		expect(opened).toBe(true);
		expect(workspaceStore.get().workspacePath).toBe("/workspace");
		expect(workspaceStore.get().files).toEqual([]);
	});
});

describe("desktop pinned notes", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("loads missing workspace config as an empty pin set", async () => {
		const api = createDesktopApi();
		api.readWorkspaceConfig.mockResolvedValue({ version: 1, pinnedNotes: [] });
		const { openWorkspace, workspaceStore } = await loadStoreActions(api);

		await openWorkspace("/workspace");

		expect(api.readWorkspaceConfig).toHaveBeenCalledWith("/workspace");
		expect(workspaceStore.get().pinnedNotes).toEqual([]);
	});

	it("loads persisted pins as absolute workspace paths", async () => {
		const api = createDesktopApi();
		api.readWorkspaceConfig.mockResolvedValue({
			version: 1,
			pinnedNotes: ["notes/a.md"],
		});
		const { openWorkspace, workspaceStore } = await loadStoreActions(api);

		await openWorkspace("/workspace");

		expect(workspaceStore.get().pinnedNotes).toEqual(["/workspace/notes/a.md"]);
	});

	it("pins and unpins notes through workspace config", async () => {
		const api = createDesktopApi();
		const { appStore, togglePinnedNote, workspaceStore } =
			await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path: "/workspace/note.md", modified_at: 1 }],
			},
		}));

		await togglePinnedNote("/workspace/note.md");
		expect(workspaceStore.get().pinnedNotes).toEqual(["/workspace/note.md"]);
		expect(api.writeWorkspaceConfig).toHaveBeenLastCalledWith("/workspace", {
			version: 1,
			pinnedNotes: ["note.md"],
		});

		await togglePinnedNote("/workspace/note.md");
		expect(workspaceStore.get().pinnedNotes).toEqual([]);
		expect(api.writeWorkspaceConfig).toHaveBeenLastCalledWith("/workspace", {
			version: 1,
			pinnedNotes: [],
		});
	});
});

describe("desktop document navigation (goBackDocument and goForwardDocument)", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("navigates back and forth between opened documents", async () => {
		const api = createDesktopApi();
		const files: Record<string, string> = {
			"/workspace/doc1.md": "Content of doc 1",
			"/workspace/doc2.md": "Content of doc 2",
			"/workspace/doc3.md": "Content of doc 3",
		};
		api.readFileText.mockImplementation(async (path: string) => {
			if (files[path]) return files[path];
			throw new Error("ENOENT");
		});

		const {
			appStore,
			clearDocNavigationHistory,
			goBackDocument,
			goForwardDocument,
			loadPath,
			viewerStore,
		} = await loadStoreActions(api);

		clearDocNavigationHistory();

		appStore.set((state) => ({
			...state,
			workspace: {
				...state.workspace,
				workspacePath: "/workspace",
			},
		}));

		// Open doc1, then doc2, then doc3
		await loadPath("/workspace/doc1.md");
		expect(viewerStore.get().currentPath).toBe("/workspace/doc1.md");

		await loadPath("/workspace/doc2.md");
		expect(viewerStore.get().currentPath).toBe("/workspace/doc2.md");

		await loadPath("/workspace/doc3.md");
		expect(viewerStore.get().currentPath).toBe("/workspace/doc3.md");

		// Go back to doc2
		const wentBack1 = await goBackDocument();
		expect(wentBack1).toBe(true);
		expect(viewerStore.get().currentPath).toBe("/workspace/doc2.md");
		expect(viewerStore.get().content).toBe("Content of doc 2");

		// Go back to doc1
		const wentBack2 = await goBackDocument();
		expect(wentBack2).toBe(true);
		expect(viewerStore.get().currentPath).toBe("/workspace/doc1.md");
		expect(viewerStore.get().content).toBe("Content of doc 1");

		// Go back again -> already at beginning, returns false
		const wentBack3 = await goBackDocument();
		expect(wentBack3).toBe(false);
		expect(viewerStore.get().currentPath).toBe("/workspace/doc1.md");

		// Go forward to doc2
		const wentForward1 = await goForwardDocument();
		expect(wentForward1).toBe(true);
		expect(viewerStore.get().currentPath).toBe("/workspace/doc2.md");

		// Go forward to doc3
		const wentForward2 = await goForwardDocument();
		expect(wentForward2).toBe(true);
		expect(viewerStore.get().currentPath).toBe("/workspace/doc3.md");

		// Go forward again -> already at end, returns false
		const wentForward3 = await goForwardDocument();
		expect(wentForward3).toBe(false);
		expect(viewerStore.get().currentPath).toBe("/workspace/doc3.md");
	});

	it("flushes unsaved draft of outgoing document when navigating back", async () => {
		const api = createDesktopApi();
		const files: Record<string, string> = {
			"/workspace/doc1.md": "Content 1",
			"/workspace/doc2.md": "Content 2",
		};
		api.readFileText.mockImplementation(
			async (path: string) => files[path] ?? "",
		);

		const {
			appStore,
			clearDocNavigationHistory,
			goBackDocument,
			loadPath,
			updateEditorContent,
			viewerStore,
		} = await loadStoreActions(api);

		clearDocNavigationHistory();

		appStore.set((state) => ({
			...state,
			workspace: {
				...state.workspace,
				workspacePath: "/workspace",
			},
		}));

		await loadPath("/workspace/doc1.md");
		await loadPath("/workspace/doc2.md");

		// Modify doc2 in editor
		updateEditorContent("/workspace/doc2.md", "Content 2 modified");

		// Navigate back to doc1
		await goBackDocument();
		expect(viewerStore.get().currentPath).toBe("/workspace/doc1.md");

		// doc2 should have been saved
		expect(api.writeFileText).toHaveBeenCalledWith(
			"/workspace/doc2.md",
			"Content 2 modified",
			{ historyCause: "idle-session" },
		);
	});
});

describe("desktop document-table seam", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("lands on the document table at launch instead of reopening the last document", async () => {
		const api = createDesktopApi();
		api.listDirectory.mockResolvedValue({
			files: [{ path: "/ws/a.md", modified_at: 10 }],
			folders: [],
		});
		const { restorePersistedWorkspace, viewerStore, workspaceStore } =
			await loadStoreActions(api, {
				workspace: {
					workspacePath: "/ws",
					lastOpenedPaths: { "/ws": "/ws/a.md" },
				},
				document: { lastOpenedPath: "/ws/a.md" },
			});

		await restorePersistedWorkspace();

		expect(viewerStore.get().requestedPath).toBeNull();
		expect(viewerStore.get().currentPath).toBeNull();
		expect(api.readFileText).not.toHaveBeenCalled();
		// The remembered document is still tracked; it is simply the top row.
		expect(workspaceStore.get().lastOpenedPaths["/ws"]).toBe("/ws/a.md");
	});

	it("lands on the document table on a workspace switch and keeps lastOpenedPaths", async () => {
		const api = createDesktopApi();
		const { openWorkspace, viewerStore, workspaceStore } =
			await loadStoreActions(api, {
				workspace: { lastOpenedPaths: { "/ws": "/ws/a.md" } },
			});

		await openWorkspace("/ws");

		expect(viewerStore.get().requestedPath).toBeNull();
		expect(viewerStore.get().currentPath).toBeNull();
		expect(api.readFileText).not.toHaveBeenCalled();
		expect(workspaceStore.get().lastOpenedPaths["/ws"]).toBe("/ws/a.md");
	});

	it("opens a launch file directly, bypassing the table (Finder carve-out)", async () => {
		const api = createDesktopApi();
		api.readFileText.mockResolvedValue("# launched");
		const { loadPath, viewerStore } = await loadStoreActions(api);

		await loadPath("/outside/note.md");

		expect(viewerStore.get().requestedPath).toBe("/outside/note.md");
		expect(viewerStore.get().currentPath).toBe("/outside/note.md");
		expect(viewerStore.get().status).toBe("ready");
	});

	it("openSingleFile empties the rehydrated workspace so no ghost sidebar/table shows", async () => {
		const api = createDesktopApi();
		api.readFileText.mockResolvedValue("# single");
		const { openSingleFile, uiStore, viewerStore, workspaceStore } =
			await loadStoreActions(api, {
				workspace: {
					workspacePath: "/ws",
					recentWorkspaces: ["/ws"],
					lastOpenedPaths: { "/ws": "/ws/a.md" },
				},
			});
		expect(workspaceStore.get().workspacePath).toBe("/ws");

		await openSingleFile("/outside/note.md");

		expect(workspaceStore.get().workspacePath).toBeNull();
		expect(workspaceStore.get().files).toEqual([]);
		expect(workspaceStore.get().recentWorkspaces).toEqual([]);
		expect(uiStore.get().singleFileWindow).toBe(true);
		expect(viewerStore.get().currentPath).toBe("/outside/note.md");
		expect(viewerStore.get().status).toBe("ready");
	});

	it("openWorkspace leaves single-file mode and tells the main process", async () => {
		const api = createDesktopApi();
		const { openSingleFile, openWorkspace, uiStore, workspaceStore } =
			await loadStoreActions(api);

		await openSingleFile("/outside/note.md");
		expect(uiStore.get().singleFileWindow).toBe(true);

		await openWorkspace("/ws");

		expect(uiStore.get().singleFileWindow).toBe(false);
		expect(workspaceStore.get().workspacePath).toBe("/ws");
		expect(api.exitSingleFileMode).toHaveBeenCalledTimes(1);
	});

	it("claims the document pane synchronously, before any await", async () => {
		const api = createDesktopApi();
		api.readFileText.mockReturnValue(new Promise<string>(() => {}));
		const { loadPath, viewerStore } = await loadStoreActions(api);

		void loadPath("/ws/slow.md");

		expect(viewerStore.get().requestedPath).toBe("/ws/slow.md");
		expect(viewerStore.get().currentPath).toBeNull();
	});

	it("keeps the document pane on a failed open instead of falling back to the table", async () => {
		const api = createDesktopApi();
		api.readFileText.mockRejectedValue(new Error("EACCES: denied"));
		const { loadPath, viewerStore } = await loadStoreActions(api);

		await loadPath("/ws/gone.md");

		expect(viewerStore.get().requestedPath).toBe("/ws/gone.md");
		expect(viewerStore.get().status).toBe("error");
		expect(viewerStore.get().error).toContain("EACCES");
		expect(viewerStore.get().currentPath).toBeNull();
	});

	it("saves a dirty draft and then clears the viewer when closing to the table", async () => {
		const api = createDesktopApi();
		api.readFileText.mockResolvedValue("before");
		const { appStore, closeDocumentToTable, viewerStore } =
			await loadStoreActions(api);
		const path = "/ws/note.md";
		appStore.set((current) => ({
			...current,
			document: {
				...current.document,
				requestedPath: path,
				currentPath: path,
				lastOpenedPath: path,
				content: "unsaved draft",
				diskContent: "before",
				externalChange: { kind: "none" },
				status: "ready",
				error: null,
			},
		}));

		await closeDocumentToTable();

		expect(api.writeFileText).toHaveBeenCalledWith(path, "unsaved draft", {
			historyCause: "idle-session",
		});
		expect(viewerStore.get().requestedPath).toBeNull();
		expect(viewerStore.get().currentPath).toBeNull();
		expect(viewerStore.get().lastOpenedPath).toBe(path);
	});

	it("cancels an in-flight open so a late read cannot re-open the closed document", async () => {
		const api = createDesktopApi();
		let finishRead: (content: string) => void = () => {};
		api.readFileText.mockReturnValue(
			new Promise<string>((resolve) => {
				finishRead = resolve;
			}),
		);
		const { closeDocumentToTable, loadPath, viewerStore } =
			await loadStoreActions(api);

		const open = loadPath("/ws/slow.md");
		await closeDocumentToTable();
		finishRead("# arrived too late");
		await open;

		expect(viewerStore.get().requestedPath).toBeNull();
		expect(viewerStore.get().currentPath).toBeNull();
	});

	it("reopens the just-closed document with Back, and returns to the table with Forward", async () => {
		const api = createDesktopApi();
		api.readFileText.mockResolvedValue("# a");
		const {
			closeDocumentToTable,
			getDocNavigationHistory,
			goBackDocument,
			goForwardDocument,
			loadPath,
			openWorkspace,
			TABLE_NAV_ENTRY,
			viewerStore,
		} = await loadStoreActions(api);

		await openWorkspace("/ws");
		await loadPath("/ws/a.md");
		await closeDocumentToTable();

		expect(getDocNavigationHistory().current).toBe(TABLE_NAV_ENTRY);

		expect(await goBackDocument()).toBe(true);
		expect(viewerStore.get().currentPath).toBe("/ws/a.md");
		expect(viewerStore.get().requestedPath).toBe("/ws/a.md");

		expect(await goForwardDocument()).toBe(true);
		expect(viewerStore.get().currentPath).toBeNull();
		expect(viewerStore.get().requestedPath).toBeNull();
	});

	it("auto-collapses the sidebar without rewriting the session preference", async () => {
		const api = createDesktopApi();
		const {
			appStore,
			autoCollapseSidebarForDocument,
			setSidebarOpen,
			toggleSidebar,
			uiStore,
		} = await loadStoreActions(api);

		// The sidebar always starts hidden; the user opens it for the session.
		expect(uiStore.get().sidebarOpen).toBe(false);
		setSidebarOpen(true);

		autoCollapseSidebarForDocument();
		expect(uiStore.get().sidebarAutoCollapsed).toBe(true);
		expect(uiStore.get().sidebarOpen).toBe(true);
		expect(JSON.stringify(serialize(appStore.get()))).not.toContain(
			"sidebarAutoCollapsed",
		);

		// Any deliberate reveal clears the flag, so a manual reopen sticks.
		setSidebarOpen(true);
		expect(uiStore.get().sidebarAutoCollapsed).toBe(false);

		autoCollapseSidebarForDocument();
		toggleSidebar();
		expect(uiStore.get().sidebarAutoCollapsed).toBe(false);
	});

	it("distinguishes a failed workspace listing from a genuinely empty one", async () => {
		const api = createDesktopApi();
		const { openWorkspace, refreshFiles, workspaceStore } =
			await loadStoreActions(api);

		expect(workspaceStore.get().hasListedOnce).toBe(false);

		await openWorkspace("/ws");
		expect(workspaceStore.get().hasListedOnce).toBe(true);
		expect(workspaceStore.get().listingError).toBeNull();
		expect(workspaceStore.get().files).toEqual([]);

		api.listDirectory.mockRejectedValueOnce(new Error("EACCES: denied"));
		await refreshFiles("/ws");
		expect(workspaceStore.get().hasListedOnce).toBe(true);
		expect(workspaceStore.get().listingError).toContain("EACCES");
		expect(workspaceStore.get().files).toEqual([]);
	});

	it("never persists the document the user was last looking at as an open document", async () => {
		const api = createDesktopApi();
		api.readFileText.mockResolvedValue("# a");
		const { appStore, loadPath } = await loadStoreActions(api);

		await loadPath("/ws/a.md");

		const snapshot = JSON.stringify(serialize(appStore.get()));
		expect(snapshot).not.toContain("requestedPath");
		expect(snapshot).toContain("lastOpenedPath");
	});
});
