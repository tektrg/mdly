// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CloudSyncGitignoredState } from "../desktopApi/types";
import {
	GitignoredSkippedLine,
	GitignoredSyncSettings,
	syncableGitignoredPaths,
} from "./GitignoredSyncSettings";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const { setCloudSyncGitignoredInclude } = vi.hoisted(() => ({
	setCloudSyncGitignoredInclude: vi.fn(),
}));
vi.mock("../desktopApi", () => ({
	desktopApi: { setCloudSyncGitignoredInclude },
}));

const STATE: CloudSyncGitignoredState = {
	rows: [
		{
			path: "memory",
			markdownCount: 11000,
			countIsLowerBound: false,
			alwaysExcluded: false,
			ticked: false,
		},
		{
			path: ".ssh",
			markdownCount: 0,
			countIsLowerBound: false,
			alwaysExcluded: true,
			ticked: false,
		},
		{
			path: ".",
			markdownCount: 3,
			countIsLowerBound: false,
			alwaysExcluded: false,
			ticked: false,
		},
	],
	skippedNotes: 11003,
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	setCloudSyncGitignoredInclude.mockReset();
	setCloudSyncGitignoredInclude.mockResolvedValue({});
});
afterEach(() => {
	act(() => root.unmount());
	container.remove();
});

function render(state: CloudSyncGitignoredState) {
	const onStateChange = vi.fn();
	act(() =>
		root.render(
			<GitignoredSyncSettings
				workspacePath="/ws"
				state={state}
				onSaved={() => {}}
				onStateChange={onStateChange}
			/>,
		),
	);
	return onStateChange;
}

function input(label: string): HTMLInputElement {
	const found = [...container.querySelectorAll("label")].find((el) =>
		el.textContent?.includes(label),
	);
	return found?.querySelector("input") as HTMLInputElement;
}

describe("GitignoredSyncSettings", () => {
	it("defaults to Skip with no folder list", () => {
		render(STATE);
		expect(input("Skip").checked).toBe(true);
		expect(container.textContent).not.toContain("Sync all gitignored notes");
	});

	it("Choose folders lists rows with counts; the secret row cannot be ticked", () => {
		render(STATE);
		act(() => input("Choose folders").click());
		expect(container.textContent).toContain("memory");
		expect(container.textContent).toContain("11,000 notes");
		expect(container.textContent).toContain("Other files in the root");
		const secret = container.querySelector(
			'input[aria-label="Sync .ssh"]',
		) as HTMLInputElement;
		expect(secret.disabled).toBe(true);
	});

	it("bulk tick saves every row except the always-excluded ones", async () => {
		render(STATE);
		act(() => input("Choose folders").click());
		await act(async () => input("Sync all gitignored notes").click());
		expect(setCloudSyncGitignoredInclude).toHaveBeenCalledWith("/ws", [
			"memory",
			".",
		]);
		expect(syncableGitignoredPaths(STATE.rows)).toEqual(["memory", "."]);
	});

	it("ticking one folder saves just that folder", async () => {
		render(STATE);
		act(() => input("Choose folders").click());
		const memory = container.querySelector(
			'input[aria-label="Sync memory"]',
		) as HTMLInputElement;
		await act(async () => memory.click());
		expect(setCloudSyncGitignoredInclude).toHaveBeenCalledWith("/ws", [
			"memory",
		]);
	});

	it("the status line names the skipped count and links to the setting", () => {
		act(() => root.render(<GitignoredSkippedLine skippedNotes={11003} />));
		expect(container.textContent).toContain(
			"11,003 notes skipped by .gitignore",
		);
		expect(container.querySelector("a")?.getAttribute("href")).toBe(
			"#cloud-sync-gitignored-setting",
		);
	});
});
