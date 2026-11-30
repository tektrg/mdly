import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDesktopApi, loadStoreActions } from "./storeTestHarness";

const toastMock = Object.assign(vi.fn(), {
	success: vi.fn(),
	error: vi.fn(),
	warning: vi.fn(),
});

vi.mock("sonner", () => ({
	toast: toastMock,
}));

type ToastCallOptions = {
	id?: string;
	duration?: number;
	action?: { label: string; onClick: () => void };
};

describe("deleteMarkdownFile toast undo", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
		toastMock.mockReset();
		toastMock.success.mockReset();
		toastMock.error.mockReset();
		toastMock.warning.mockReset();
	});

	it("shows an undo toast and restores the file, pinned state, and open document", async () => {
		const api = createDesktopApi();
		const path = "/workspace/note.md";
		api.readFileText.mockResolvedValue("# Restored");
		const { appStore, deleteMarkdownFile, viewerStore } =
			await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path, modified_at: 1 }],
				pinnedNotes: [path],
			},
			document: {
				...current.document,
				currentPath: path,
				lastOpenedPath: path,
				content: "# Unsaved draft",
				diskContent: "# Old disk",
				status: "ready",
				error: null,
			},
		}));

		await deleteMarkdownFile(path);

		expect(api.deleteFile).toHaveBeenCalledWith(path);
		expect(viewerStore.get().currentPath).toBeNull();
		expect(toastMock).toHaveBeenCalledTimes(1);
		const [message, options] = toastMock.mock.calls[0] as [
			string,
			ToastCallOptions,
		];
		expect(message).toBe("Deleted “note.md”");
		expect(options.id).toBe("file-deleted");
		expect(options.action?.label).toBe("Undo");

		options.action?.onClick();
		await vi.waitFor(() => {
			expect(api.writeFileText).toHaveBeenCalledWith(path, "# Unsaved draft");
		});
		await vi.waitFor(() => {
			expect(appStore.get().workspace.pinnedNotes).toContain(path);
			expect(viewerStore.get().currentPath).toBe(path);
		});
	});

	it("reads content from disk when deleting a non-open file and restores it on undo", async () => {
		const api = createDesktopApi();
		const path = "/workspace/other.md";
		api.readFileText.mockResolvedValue("from disk");
		const { appStore, deleteMarkdownFile, viewerStore } =
			await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path, modified_at: 1 }],
			},
		}));

		await deleteMarkdownFile(path);

		expect(api.readFileText).toHaveBeenCalledWith(path);
		const [, options] = toastMock.mock.calls[0] as [string, ToastCallOptions];
		options.action?.onClick();
		await vi.waitFor(() => {
			expect(api.writeFileText).toHaveBeenCalledWith(path, "from disk");
		});
		// Should not hijack the viewer when the file wasn't open.
		expect(viewerStore.get().currentPath).toBeNull();
	});

	it("refuses to overwrite if a file already exists at the path on undo", async () => {
		const api = createDesktopApi();
		const path = "/workspace/note.md";
		api.readFileText.mockResolvedValue("original");
		api.pathExists.mockResolvedValue(true);
		const { appStore, deleteMarkdownFile } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [{ path, modified_at: 1 }],
			},
		}));

		await deleteMarkdownFile(path);
		const [, options] = toastMock.mock.calls[0] as [string, ToastCallOptions];
		options.action?.onClick();

		await vi.waitFor(() => {
			expect(toastMock.error).toHaveBeenCalledWith("Couldn't restore file", {
				description: "note.md already exists at this location.",
			});
		});
		expect(api.writeFileText).not.toHaveBeenCalled();
	});

	it("only allows undoing the latest deleted file", async () => {
		const api = createDesktopApi();
		api.readFileText.mockImplementation(async (p: string) => `body:${p}`);
		const { appStore, deleteMarkdownFile } = await loadStoreActions(api);

		appStore.set((current) => ({
			...current,
			workspace: {
				...current.workspace,
				workspacePath: "/workspace",
				files: [
					{ path: "/workspace/a.md", modified_at: 1 },
					{ path: "/workspace/b.md", modified_at: 2 },
				],
			},
		}));

		await deleteMarkdownFile("/workspace/a.md");
		await deleteMarkdownFile("/workspace/b.md");

		const [, firstOpts] = toastMock.mock.calls[0] as [string, ToastCallOptions];
		const [, secondOpts] = toastMock.mock.calls[1] as [
			string,
			ToastCallOptions,
		];

		firstOpts.action?.onClick();
		await Promise.resolve();
		expect(api.writeFileText).not.toHaveBeenCalled();

		secondOpts.action?.onClick();
		await vi.waitFor(() => {
			expect(api.writeFileText).toHaveBeenCalledWith(
				"/workspace/b.md",
				"body:/workspace/b.md",
			);
		});
	});
});
