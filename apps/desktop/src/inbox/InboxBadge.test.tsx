// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommentInboxDocument } from "../desktopApi/types";
import { workspaceStore } from "../store/state";
import { InboxBadge } from "./InboxBadge";
import { buildInboxRows } from "./inboxModel";
import { inboxStore, markAllThreadsRead } from "./inboxStore";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const me = { kind: "human" as const, id: "me" };
const by = { kind: "agent" as const, id: "bot" };

function threads(open: number, resolved = 0): CommentInboxDocument["threads"] {
	const make = (i: number, state: "open" | "resolved") => {
		const id = `${(Date.UTC(2026, 0, 1) + i).toString(36).padStart(9, "0")}00t${i}`;
		return {
			id,
			opener: {
				id,
				by,
				text: "x",
				anchor: { from: 0, to: 1, quote: "q", mode: "quote" as const },
			},
			events: [],
			state,
		};
	};
	return [
		...Array.from({ length: open }, (_, i) => make(i, "open")),
		...Array.from({ length: resolved }, (_, i) => make(1000 + i, "resolved")),
	];
}

function setThreads(list: CommentInboxDocument["threads"]) {
	inboxStore.set({
		workspacePath: "/ws",
		status: "ready",
		error: null,
		currentAuthor: me,
		byDocId: {
			d: {
				seq: 1,
				document: {
					docId: "d",
					path: "/ws/a.md",
					relativePath: "a.md",
					threads: list,
				},
			},
		},
	});
}

describe("InboxBadge", () => {
	let container: HTMLDivElement;
	let root: Root;
	beforeEach(() => {
		workspaceStore.set((state) => ({
			...state,
			workspacePath: "/ws",
			inboxRead: { "/ws": { since: 0, seen: {} } },
		}));
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});
	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		inboxStore.set({
			workspacePath: null,
			status: "idle",
			error: null,
			currentAuthor: null,
			byDocId: {},
		});
	});

	const badge = () =>
		container.querySelector("[data-inbox-badge]")?.textContent;

	it("shows nothing before read tracking starts for the workspace", async () => {
		workspaceStore.set((state) => ({ ...state, inboxRead: {} }));
		setThreads(threads(3));
		await act(async () => root.render(<InboxBadge />));
		expect(badge()).toBeUndefined();
	});

	it("counts unread threads, hides at zero, caps at 99+, and updates live", async () => {
		setThreads([]);
		await act(async () => root.render(<InboxBadge />));
		expect(badge()).toBeUndefined();

		await act(async () => setThreads(threads(2, 3)));
		expect(badge()).toBe("5");

		await act(async () =>
			markAllThreadsRead(buildInboxRows([inboxStore.get().byDocId.d.document])),
		);
		expect(badge()).toBeUndefined();

		await act(async () =>
			workspaceStore.set((state) => ({
				...state,
				inboxRead: { "/ws": { since: 0, seen: {} } },
			})),
		);
		await act(async () => setThreads(threads(120)));
		expect(badge()).toBe("99+");
	});
});
