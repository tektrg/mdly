// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	externalChangeInlineRequestStore,
	externalChangeRawDialogOpenStore,
	externalInlineReviewActivePathStore,
} from "../store/externalChangeUi";
import { cleanFileState, viewerStore, workspaceStore } from "../store/state";
import { Toolbar } from "./Toolbar";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const {
	getRevisionHistoryMock,
	readRevisionContentMock,
	restoreExternalPreviousContentMock,
	undoExternalChangeMock,
} = vi.hoisted(() => ({
	getRevisionHistoryMock: vi.fn(),
	readRevisionContentMock: vi.fn(),
	restoreExternalPreviousContentMock: vi.fn(),
	undoExternalChangeMock: vi.fn(),
}));

vi.mock("@base-ui/react/menu", () => {
	const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
	return {
		Menu: {
			Root: Pass,
			Trigger: Pass,
			Portal: Pass,
			Positioner: Pass,
			Popup: Pass,
			Item: Pass,
			Separator: () => null,
			SubmenuRoot: Pass,
			SubmenuTrigger: Pass,
		},
	};
});

vi.mock("@hubble.md/ui", () => ({
	Button: ({
		children,
		onClick,
	}: {
		children: ReactNode;
		onClick?: () => void;
	}) => (
		<button type="button" onClick={onClick}>
			{children}
		</button>
	),
}));

vi.mock("sonner", () => ({
	toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("../desktopApi", () => ({
	desktopApi: {
		getCloudSyncState: vi.fn().mockResolvedValue({ pendingFolders: [] }),
		onCloudSyncStatusChange: vi.fn().mockResolvedValue(() => {}),
		getRevisionHistory: getRevisionHistoryMock,
		readRevisionContent: readRevisionContentMock,
		listBacklinks: vi.fn().mockResolvedValue([]),
	},
}));

vi.mock("../store/actions", () => ({
	deleteMarkdownFile: vi.fn(),
	restoreExternalPreviousContent: restoreExternalPreviousContentMock,
	togglePinnedNote: vi.fn(),
	undoExternalChange: undoExternalChangeMock,
}));

vi.mock("./BacklinksSubmenu", () => ({
	BacklinksSubmenu: () => null,
}));

vi.mock("./ExternalChangeReviewDialog", () => ({
	ExternalChangeReviewDialog: ({
		open,
		previousContent,
		currentContent,
		onUndo,
	}: {
		open: boolean;
		previousContent: string;
		currentContent: string;
		onUndo: () => void;
	}) =>
		open ? (
			<div
				data-testid="external-review-dialog"
				data-previous={previousContent}
				data-current={currentContent}
			>
				<button type="button" onClick={onUndo}>
					Undo
				</button>
			</div>
		) : null,
}));

const noop = () => {};

function renderToolbar(root: Root) {
	act(() => {
		root.render(
			<Toolbar
				isSingleFile={false}
				hasWorkspaceSidecar={true}
				scrollContainer={null}
				onOpenNotionPage={noop}
				onOpenNotionInBrowser={noop}
				onPushNotionPage={noop}
				onRefreshNotionPage={noop}
				onReimportDoc={noop}
				onMoveCurrentFile={noop}
				onOpenRevisionHistory={noop}
				onOpenComments={noop}
				notionSyncMode="none"
				docImported={false}
			/>,
		);
	});
}

async function flushEffects() {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
	});
}

describe("Toolbar external change chip", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		vi.clearAllMocks();
		externalChangeRawDialogOpenStore.set(false);
		workspaceStore.set((s) => ({
			...s,
			workspacePath: "/workspace",
		}));
		viewerStore.set((s) => ({
			...s,
			requestedPath: "/workspace/note.md",
			currentPath: "/workspace/note.md",
			...cleanFileState("current text"),
		}));
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
	});

	it("keeps the Review external change chip visible when an external-write exists in the last 24 hours", async () => {
		getRevisionHistoryMock.mockResolvedValue([
			{
				id: "rev-1",
				hash: "h1",
				at: Date.now() - 2 * 60 * 60 * 1000,
				by: { kind: "human", id: "u" },
				cause: "manual",
				bytes: 10,
				prev: null,
			},
			{
				id: "rev-2",
				hash: "h2",
				at: Date.now() - 60 * 60 * 1000,
				by: { kind: "external", id: "external-tool" },
				cause: "external-write",
				bytes: 12,
				prev: "rev-1",
			},
		]);
		readRevisionContentMock.mockResolvedValue({
			status: "ok",
			content: "before external edit",
		});

		renderToolbar(root);
		await flushEffects();

		const chip = [...container.querySelectorAll("button")].find((el) =>
			el.textContent?.includes("Review external change"),
		);
		expect(chip).toBeDefined();

		// One control: the chip opens the inline review...
		act(() => chip?.click());
		await flushEffects();
		expect(externalChangeInlineRequestStore.get()).toMatchObject({
			kind: "open",
			path: "/workspace/note.md",
			previousContent: "before external edit",
		});

		// ...and, once the review is showing, the same chip hides it.
		act(() => externalInlineReviewActivePathStore.set("/workspace/note.md"));
		await flushEffects();
		const hideChip = [...container.querySelectorAll("button")].find((el) =>
			el.textContent?.includes("Hide external change"),
		);
		expect(hideChip).toBeDefined();
		act(() => hideChip?.click());
		await flushEffects();
		expect(externalChangeInlineRequestStore.get()).toMatchObject({
			kind: "close",
			path: "/workspace/note.md",
		});
		act(() => externalInlineReviewActivePathStore.set(null));
		expect(restoreExternalPreviousContentMock).not.toHaveBeenCalled();
	});

	it("hides the chip when externalChange is none and the last external-write is older than 24 hours", async () => {
		getRevisionHistoryMock.mockResolvedValue([
			{
				id: "rev-old",
				hash: "h0",
				at: Date.now() - 25 * 60 * 60 * 1000,
				by: { kind: "external", id: "external-tool" },
				cause: "external-write",
				bytes: 10,
				prev: null,
			},
		]);

		renderToolbar(root);
		await flushEffects();

		const chip = [...container.querySelectorAll("button")].find((el) =>
			el.textContent?.includes("Review external change"),
		);
		expect(chip).toBeUndefined();
	});
});
