// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommentInboxDocument } from "../desktopApi/types";
import { InboxBadge } from "./InboxBadge";
import { inboxStore } from "./inboxStore";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const by = { kind: "human" as const, id: "me" };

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
		currentAuthor: by,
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

	it("counts open threads only, hides at zero, caps at 99+, and updates live", async () => {
		setThreads(threads(0, 3));
		await act(async () => root.render(<InboxBadge />));
		expect(badge()).toBeUndefined();

		await act(async () => setThreads(threads(2, 3)));
		expect(badge()).toBe("2");

		await act(async () => setThreads(threads(120)));
		expect(badge()).toBe("99+");
	});
});
