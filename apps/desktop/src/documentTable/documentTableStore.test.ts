import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_FIELD_IDS } from "./properties/builtinFields";
import { DEFAULT_BOARD_VIEW_SETTINGS } from "./properties/documentViews";

const WORD_COUNT = BUILTIN_FIELD_IDS.wordCount;

/**
 * The view store lives outside `appStore`, so it has to be imported fresh (with
 * a stubbed localStorage for the store module graph) exactly like the action
 * tests do.
 */
async function loadDocumentTableStore() {
	vi.resetModules();
	const setItem = vi.fn();
	vi.stubGlobal("localStorage", { getItem: vi.fn(() => null), setItem });
	const tableStore = await import("./documentTableStore");
	const state = await import("../store/state");
	const { getSavedViews } = await import("./documentViewsFileStore");
	return { ...tableStore, ...state, getSavedViews, setItem };
}

describe("documentTableStore", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("defaults to an empty filter on the recent (flat) view, with no sort of its own", async () => {
		const { documentTableViewStore } = await loadDocumentTableStore();

		expect(documentTableViewStore.get()).toEqual({
			filter: "",
			groupBy: null,
			mode: "browse",
			propertyFilters: [],
			propertyGroupBy: null,
			activeSavedViewId: null,
			layout: {
				viewType: "table",
				boardField: null,
				calendarField: null,
				board: DEFAULT_BOARD_VIEW_SETTINGS,
			},
		});
	});

	it("keeps the persisted sort while the filter changes", async () => {
		const {
			documentTableViewStore,
			setDocumentTableFilter,
			toggleDocumentTableSort,
			workspaceStore,
			workspacePathStore,
		} = await loadDocumentTableStore();
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));

		toggleDocumentTableSort("name");
		setDocumentTableFilter("spec");

		expect(documentTableViewStore.get()).toEqual({
			filter: "spec",
			groupBy: null,
			mode: "browse",
			propertyFilters: [],
			propertyGroupBy: null,
			activeSavedViewId: null,
			layout: {
				viewType: "table",
				boardField: null,
				calendarField: null,
				board: DEFAULT_BOARD_VIEW_SETTINGS,
			},
		});
		expect(workspaceStore.get().navViewSorts["/ws"]).toEqual({
			recent: { column: "name", direction: "asc" },
		});
	});

	it("forgets the filter, the grouping and the mode on a workspace switch, but keeps each workspace's sorts", async () => {
		const {
			documentTableViewStore,
			setDocumentTableFilter,
			setDocumentTableGroupBy,
			setDocumentTableMode,
			toggleDocumentTableSort,
			workspaceStore,
			workspacePathStore,
		} = await loadDocumentTableStore();
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));

		setDocumentTableFilter("spec");
		toggleDocumentTableSort("name");
		setDocumentTableGroupBy("tag");
		setDocumentTableMode("search");
		workspacePathStore.set("/other-workspace");
		// Store notifications are delivered on a microtask.
		await new Promise((resolve) => setTimeout(resolve, 0));

		// EC-72: the view resets on a switch the way the sidebar's active page
		// did, and one store owns all three fields so none can survive alone.
		expect(documentTableViewStore.get()).toEqual({
			filter: "",
			groupBy: null,
			mode: "browse",
			propertyFilters: [],
			propertyGroupBy: null,
			activeSavedViewId: null,
			layout: {
				viewType: "table",
				boardField: null,
				calendarField: null,
				board: DEFAULT_BOARD_VIEW_SETTINGS,
			},
		});
		// Sort is persisted per workspace, not session state: it stays put.
		expect(workspaceStore.get().navViewSorts["/ws"]?.recent).toEqual({
			column: "name",
			direction: "asc",
		});
	});

	it("keeps a separate sort per view: sorting tag by name leaves folder and recent alone", async () => {
		const {
			setDocumentTableGroupBy,
			toggleDocumentTableSort,
			workspaceStore,
			workspacePathStore,
		} = await loadDocumentTableStore();
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));

		setDocumentTableGroupBy("tag");
		toggleDocumentTableSort("name");
		setDocumentTableGroupBy("folder");
		toggleDocumentTableSort("modified");

		expect(workspaceStore.get().navViewSorts["/ws"]).toEqual({
			tag: { column: "name", direction: "asc" },
			// Modified is already the default (desc), so a click flips it.
			folder: { column: "modified", direction: "asc" },
		});
	});

	it("carries grouping and mode on the one view store (defect 4)", async () => {
		const {
			documentTableViewStore,
			setDocumentTableGroupBy,
			setDocumentTableMode,
			setDocumentTableFilter,
		} = await loadDocumentTableStore();

		setDocumentTableGroupBy("folder");
		setDocumentTableMode("search");
		setDocumentTableFilter("q");

		expect(documentTableViewStore.get()).toMatchObject({
			groupBy: "folder",
			mode: "search",
			filter: "q",
		});
	});

	it("never writes the filter to persisted storage", async () => {
		const { setDocumentTableFilter, setItem } = await loadDocumentTableStore();

		setDocumentTableFilter("secret-query");

		for (const call of setItem.mock.calls) {
			expect(String(call[1])).not.toContain("secret-query");
		}
	});

	it("keeps unsaved chips for the session and snapshots them into a saved view", async () => {
		const {
			addPropertyFilter,
			documentTableViewStore,
			saveCurrentViewAs,
			getSavedViews,
			selectSavedView,
			setPropertyGroupBy,
			togglePropertyColumn,
			workspaceStore,
			workspacePathStore,
		} = await loadDocumentTableStore();
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));

		addPropertyFilter({ fieldId: "prop:due", kind: "has" });
		addPropertyFilter({ fieldId: "prop:due", kind: "has" });
		setPropertyGroupBy("prop:status");
		togglePropertyColumn("prop:status");
		expect(documentTableViewStore.get().propertyFilters).toEqual([
			{ fieldId: "prop:due", kind: "has" },
		]);
		expect(workspaceStore.get().documentViews["/ws"]?.propertyColumns).toEqual([
			"prop:status",
		]);

		const id = saveCurrentViewAs("  Due work  ");
		const saved = getSavedViews("/ws")[0];
		expect(saved).toMatchObject({
			id,
			name: "Due work",
			filters: [{ fieldId: "prop:due", kind: "has" }],
			groupBy: "prop:status",
			propertyColumns: ["prop:status"],
		});
		expect(documentTableViewStore.get().activeSavedViewId).toBe(id);

		// Edits while the saved view is shown are written into it, not the session.
		addPropertyFilter({ fieldId: "prop:status", kind: "is", value: "Done" });
		expect(getSavedViews("/ws")[0]?.filters).toHaveLength(2);
		expect(documentTableViewStore.get().propertyFilters).toHaveLength(1);

		selectSavedView(null);
		expect(documentTableViewStore.get().activeSavedViewId).toBeNull();
	});

	it("moves any column across built-ins and properties, in the session and a saved view", async () => {
		const {
			getCurrentColumnOrder,
			getSavedViews,
			moveTableColumn,
			saveCurrentViewAs,
			togglePropertyColumn,
			workspaceStore,
			workspacePathStore,
		} = await loadDocumentTableStore();
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));

		togglePropertyColumn("prop:status");
		togglePropertyColumn(WORD_COUNT);
		// Old layout until the first move: built-ins, then properties.
		expect(getCurrentColumnOrder()).toEqual([
			"folder",
			"modified",
			"created",
			"prop:status",
			WORD_COUNT,
		]);
		// Word count right after Name (the owner's ask).
		moveTableColumn(4, 0);
		expect(getCurrentColumnOrder()).toEqual([
			WORD_COUNT,
			"folder",
			"modified",
			"created",
			"prop:status",
		]);
		const session = workspaceStore.get().documentViews["/ws"];
		expect(session?.columnOrder).toEqual(getCurrentColumnOrder());
		expect(session?.propertyColumns).toEqual([WORD_COUNT, "prop:status"]);
		// A built-in moves past a property too.
		moveTableColumn(1, 4);
		expect(getCurrentColumnOrder()).toEqual([
			WORD_COUNT,
			"modified",
			"created",
			"prop:status",
			"folder",
		]);

		saveCurrentViewAs("Ordered");
		expect(getSavedViews("/ws")[0]?.columnOrder).toEqual(
			getCurrentColumnOrder(),
		);
		togglePropertyColumn("prop:owner");
		moveTableColumn(5, 1);
		expect(getSavedViews("/ws")[0]?.columnOrder).toEqual([
			WORD_COUNT,
			"prop:owner",
			"modified",
			"created",
			"prop:status",
			"folder",
		]);
		expect(getSavedViews("/ws")[0]?.propertyColumns).toEqual([
			WORD_COUNT,
			"prop:owner",
			"prop:status",
		]);
		// Hiding drops it from the order; showing again appends at the end.
		togglePropertyColumn("prop:owner");
		togglePropertyColumn("prop:owner");
		expect(getCurrentColumnOrder().slice(-1)[0]).toBe("prop:owner");
		// Out-of-range moves are no-ops, not corruptions.
		moveTableColumn(0, 9);
		expect(getCurrentColumnOrder()).toHaveLength(6);
	});

	it("keeps the layout per view: session for All documents, saved into a saved view", async () => {
		const {
			documentTableViewStore,
			saveCurrentViewAs,
			getSavedViews,
			selectSavedView,
			setBoardField,
			updateBoardSettings,
			setCalendarField,
			setDocumentViewType,
			workspacePathStore,
		} = await loadDocumentTableStore();
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));

		setDocumentViewType("board");
		setBoardField("prop:stage");
		expect(documentTableViewStore.get().layout).toEqual({
			viewType: "board",
			boardField: "prop:stage",
			calendarField: null,
			board: DEFAULT_BOARD_VIEW_SETTINGS,
		});

		const id = saveCurrentViewAs("Pipeline");
		expect(getSavedViews("/ws")[0]).toMatchObject({
			id,
			viewType: "board",
			boardField: "prop:stage",
			calendarField: null,
		});

		setDocumentViewType("calendar");
		setCalendarField("prop:start");
		expect(getSavedViews("/ws")[0]).toMatchObject({
			viewType: "calendar",
			calendarField: "prop:start",
		});
		updateBoardSettings((board) => ({
			...board,
			columnOrder: ["v:done"],
			hiddenColumns: ["v:later"],
			columnColors: { "v:done": "green" },
			cardProperties: ["prop:due"],
		}));
		expect(getSavedViews("/ws")[0]?.board).toMatchObject({
			columnOrder: ["v:done"],
			hiddenColumns: ["v:later"],
			columnColors: { "v:done": "green" },
			cardProperties: ["prop:due"],
		});
		// The unsaved view's own layout is untouched by edits to the saved one.
		expect(documentTableViewStore.get().layout.board).toEqual(
			DEFAULT_BOARD_VIEW_SETTINGS,
		);
		expect(documentTableViewStore.get().layout.viewType).toBe("board");
		selectSavedView(null);
		expect(documentTableViewStore.get().layout.viewType).toBe("board");
	});

	it("'Add property' on a board with its own card list adds the property to the cards", async () => {
		const {
			saveCurrentViewAs,
			getSavedViews,
			setBoardField,
			setDocumentViewType,
			togglePropertyColumn,
			updateBoardSettings,
			workspacePathStore,
		} = await loadDocumentTableStore();
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));

		setDocumentViewType("board");
		setBoardField("prop:stage");
		saveCurrentViewAs("Pipeline");
		// null card list: cards follow the property columns.
		togglePropertyColumn("prop:owner");
		expect(getSavedViews("/ws")[0]?.propertyColumns).toEqual(["prop:owner"]);
		expect(getSavedViews("/ws")[0]?.board.cardProperties).toBeNull();

		// Once the cards have their own list (the board's Properties picker),
		// the board ignores propertyColumns, so Add property must edit the list.
		updateBoardSettings((board) => ({
			...board,
			cardProperties: ["prop:due"],
		}));
		togglePropertyColumn("prop:priority");
		expect(getSavedViews("/ws")[0]?.board.cardProperties).toEqual([
			"prop:due",
			"prop:priority",
		]);
		togglePropertyColumn("prop:due");
		expect(getSavedViews("/ws")[0]?.board.cardProperties).toEqual([
			"prop:priority",
		]);
		expect(getSavedViews("/ws")[0]?.propertyColumns).toEqual(["prop:owner"]);
	});

	it("routes a header sort into the active saved view and drops a deleted view", async () => {
		const {
			deleteSavedView,
			documentTableViewStore,
			saveCurrentViewAs,
			getSavedViews,
			toggleDocumentTableSort,
			workspaceStore,
			workspacePathStore,
		} = await loadDocumentTableStore();
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));

		const id = saveCurrentViewAs("Mine") as string;
		toggleDocumentTableSort("prop:priority");
		expect(getSavedViews("/ws")[0]?.sort).toEqual({
			column: "prop:priority",
			direction: "asc",
		});
		expect(workspaceStore.get().navViewSorts["/ws"]).toBeUndefined();

		deleteSavedView(id);
		expect(getSavedViews("/ws")).toEqual([]);
		expect(documentTableViewStore.get().activeSavedViewId).toBeNull();
	});

	it("reorders saved views and saves the new order to the views file", async () => {
		const {
			reorderSavedViews,
			saveCurrentViewAs,
			getSavedViews,
			workspacePathStore,
		} = await loadDocumentTableStore();
		const {
			flushSavedViews,
			loadWorkspaceSavedViews,
			setViewStoreFactoryForTest,
		} = await import("./documentViewsFileStore");
		const { createLocalStorageViewStore } = await import("./viewStores");
		const disk = new Map<string, string>();
		const factory = (ws: string) =>
			createLocalStorageViewStore(
				{
					getItem: (k) => disk.get(k) ?? null,
					setItem: (k, v) => void disk.set(k, v),
				},
				ws,
			);
		setViewStoreFactoryForTest(factory);
		workspacePathStore.set("/ws");
		await loadWorkspaceSavedViews("/ws");

		const a = saveCurrentViewAs("A") as string;
		const b = saveCurrentViewAs("B") as string;
		const c = saveCurrentViewAs("C") as string;
		const names = () => getSavedViews("/ws").map((view) => view.name);
		expect(names()).toEqual(["A", "B", "C"]);

		expect(reorderSavedViews(c, a)).toBe(true);
		expect(names()).toEqual(["C", "A", "B"]);
		expect(reorderSavedViews(c, null)).toBe(true);
		expect(names()).toEqual(["A", "B", "C"]);
		expect(reorderSavedViews(a, b)).toBe(false);
		expect(reorderSavedViews("missing", null)).toBe(false);
		expect(reorderSavedViews(a, "missing")).toBe(false);
		expect(reorderSavedViews(b, a)).toBe(true);
		await flushSavedViews("/ws");

		// A fresh read of the file sees the new order.
		setViewStoreFactoryForTest(factory);
		await loadWorkspaceSavedViews("/ws");
		expect(names()).toEqual(["B", "A", "C"]);
		setViewStoreFactoryForTest(null);
	});

	it("leaves the saved view and the property grouping when a folder/tag view is picked", async () => {
		const {
			documentTableViewStore,
			saveCurrentViewAs,
			setDocumentTableGroupBy,
			setPropertyGroupBy,
			workspacePathStore,
		} = await loadDocumentTableStore();
		workspacePathStore.set("/ws");
		await new Promise((resolve) => setTimeout(resolve, 0));

		setPropertyGroupBy("prop:status");
		saveCurrentViewAs("Board");
		setDocumentTableGroupBy("folder");
		expect(documentTableViewStore.get()).toMatchObject({
			groupBy: "folder",
			propertyGroupBy: null,
			activeSavedViewId: null,
			layout: {
				viewType: "table",
				boardField: null,
				calendarField: null,
				board: DEFAULT_BOARD_VIEW_SETTINGS,
			},
		});
	});
});
