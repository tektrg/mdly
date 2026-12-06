import { afterEach, describe, expect, it, vi } from "vitest";
import {
	sanitizeDocumentViews,
	sanitizeSavedView,
	savedViewToRecord,
} from "./properties/documentViews";

const record = {
	id: "v1",
	name: "Locked",
	sort: { column: "modified", direction: "desc" },
	filters: [],
	groupBy: null,
	propertyColumns: [],
	viewType: "table",
};

describe("per-view list shape lock (listDensity) persistence", () => {
	it("round-trips a locked tier through views.json", () => {
		const view = sanitizeSavedView({ ...record, listDensity: "table" });
		expect(view?.listDensity).toBe("table");
		if (!view) throw new Error("unusable");
		const written = { ...record, ...savedViewToRecord(view) };
		expect(sanitizeSavedView(written)?.listDensity).toBe("table");
	});

	it("drops auto and unknown values (auto = absent)", () => {
		for (const listDensity of ["auto", "huge", 3]) {
			const view = sanitizeSavedView({ ...record, listDensity });
			expect(view && "listDensity" in view).toBe(false);
		}
	});

	it("keeps each built-in view's lock in workspace state", () => {
		expect(
			sanitizeDocumentViews({
				"/ws": {
					propertyColumns: [],
					listDensityByView: { folder: "card", tag: "auto" },
				},
			}),
		).toEqual({
			"/ws": {
				propertyColumns: [],
				listDensityByView: { folder: "card" },
				saved: [],
			},
		});
	});

	it("drops the old single shared workspace lock", () => {
		expect(
			sanitizeDocumentViews({
				"/ws": { propertyColumns: [], listDensity: "card", saved: [record] },
			})["/ws"],
		).toEqual({ propertyColumns: [], saved: [expect.anything()] });
	});
});

async function loadStore() {
	vi.resetModules();
	vi.stubGlobal("localStorage", {
		getItem: vi.fn(() => null),
		setItem: vi.fn(),
	});
	const tableStore = await import("./documentTableStore");
	const state = await import("../store/state");
	const { getSavedViews } = await import("./documentViewsFileStore");
	return { ...tableStore, ...state, getSavedViews };
}

describe("setCurrentListDensity", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("locks the current view; Auto clears it; saved views keep their own", async () => {
		const {
			getCurrentListDensity,
			setCurrentListDensity,
			saveCurrentViewAs,
			selectSavedView,
			getSavedViews,
			workspacePathStore,
		} = await loadStore();
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(getCurrentListDensity()).toBe("auto");
		setCurrentListDensity("card");
		expect(getCurrentListDensity()).toBe("card");

		const id = saveCurrentViewAs("Pipeline");
		setCurrentListDensity("table");
		expect(getSavedViews("/ws").find((v) => v.id === id)?.listDensity).toBe(
			"table",
		);
		setCurrentListDensity("auto");
		expect(getSavedViews("/ws").find((v) => v.id === id)?.listDensity).toBe(
			undefined,
		);
		selectSavedView(null);
		expect(getCurrentListDensity()).toBe("card");
	});
});

describe("built-in views lock independently", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("locking Folder leaves Tags and Recent on Auto", async () => {
		const {
			getCurrentListDensity,
			setCurrentListDensity,
			documentTableViewStore,
			workspacePathStore,
		} = await loadStore();
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));
		const show = (groupBy: "folder" | "tag" | null) =>
			documentTableViewStore.set((view) => ({ ...view, groupBy }));

		show("folder");
		setCurrentListDensity("table");
		expect(getCurrentListDensity()).toBe("table");
		show("tag");
		expect(getCurrentListDensity()).toBe("auto");
		show(null);
		expect(getCurrentListDensity()).toBe("auto");
		show("folder");
		expect(getCurrentListDensity()).toBe("table");
		setCurrentListDensity("auto");
		expect(getCurrentListDensity()).toBe("auto");
	});
});
