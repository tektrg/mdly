// Each case replays the real shape of a past mistake (commit in the name) and
// proves the lint rejects it, then shows the fixed shape passes.
// Run: node --test scripts/ui-consistency/ (part of `pnpm check`).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	scanReorderTwins,
	scanSource,
	scanWindowTop,
	TAB_STRIP_HOME,
	WINDOW_TOP_FILE,
	WINDOW_TOP_SURFACES,
} from "./check.mjs";

const rules = (file, text) =>
	scanSource(file, text, "2026-12-05").map((h) => h.rule);

test("C d5ff945: permanent view-transition-name on the document pane", () => {
	const bad = `[data-peek-split] > [data-document-pane] {\n\tview-transition-name: doc-pane;\n}\n`;
	assert.deepEqual(rules("apps/desktop/src/index.css", bad), ["vt-permanent"]);
	const fixed = `:root[data-layout-transition] [data-peek-split] > [data-document-pane] {\n\tview-transition-name: doc-pane;\n}\n`;
	assert.deepEqual(rules("apps/desktop/src/index.css", fixed), []);
	assert.deepEqual(
		rules("x.tsx", `style={{ viewTransitionName: "doc-pane" }}`),
		["vt-permanent"],
	);
});

test("C b33d805: menu with a raw z number drawn under the Comments panel", () => {
	assert.deepEqual(
		rules(
			"apps/desktop/src/components/WritingDot.tsx",
			`className="fixed z-50"`,
		),
		["z-raw"],
	);
	assert.deepEqual(rules("a.tsx", `className="fixed z-[60]"`), ["z-raw"]);
	assert.deepEqual(rules("a.css", `.m { z-index: 60; }`), ["z-raw"]);
	assert.deepEqual(rules("a.tsx", `className="fixed z-(--z-menu)"`), []);
	assert.deepEqual(rules("a.tsx", `className="size-10 shrink-0"`), []);
});

test("B 8876d02 (old card row): ad-hoc spacing values", () => {
	const old = `className="mdly-chip shrink-0 [block-size:18px] [font-size:11px] [padding-inline:6px]"`;
	assert.deepEqual(
		rules("apps/desktop/src/documentTable/DocumentListRow.tsx", old),
		["space-raw"],
	);
	assert.deepEqual(rules("a.tsx", `className="flex gap-[6px] px-[7px]"`), [
		"space-raw",
		"space-raw",
	]);
	assert.deepEqual(
		rules("a.css", `.c { gap: 6px; padding-inline: 8px 1px; }`),
		["space-raw", "space-raw"],
	);
	assert.deepEqual(rules("a.tsx", `className="flex gap-1.5 px-2"`), []);
	assert.deepEqual(
		rules(
			"a.css",
			`.c { gap: var(--space-1_5); margin: 0; border-width: 1px; }`,
		),
		[],
	);
});

test("A 8876d02 / 3f3a5ad: surfaces picking fields instead of the view's arrangement", () => {
	const row = "apps/desktop/src/documentTable/DocumentListRow.tsx";
	assert.deepEqual(
		rules(row, `const showFolder = metaColumns.includes("folder");`),
		["arrangement"],
	);
	const board = "apps/desktop/src/documentTable/views/DocumentBoard.tsx";
	assert.deepEqual(
		rules(board, `(boardSettings.cardProperties ?? propertyColumns).filter(`),
		["arrangement"],
	);
	assert.deepEqual(
		rules(board, `cardFields(boardSettings, propertyColumns).fields.filter(`),
		[],
	);
	// The derivation module itself may hold the fallback.
	assert.deepEqual(
		rules(
			"apps/desktop/src/documentTable/viewFields.ts",
			`x.cardProperties ?? y`,
		),
		[],
	);
});

test("D 17a5e8f / 6da0e99: drag reorder without a keyboard/menu twin", () => {
	const files = {
		"apps/desktop/src/documentTable/NewSwitcher.tsx":
			"useViewReorderDrag({ axis: 'x' })",
		"apps/desktop/src/documentTable/NavViewBar.tsx":
			"useViewReorderDrag({ axis: 'x' })",
		"apps/desktop/src/documentTable/useSavedViewMenus.tsx":
			"stepTarget(order, id, -1)",
	};
	const read = (f) => files[f];
	const errs = scanReorderTwins(Object.keys(files), read);
	assert.deepEqual(
		errs.map((e) => e.file),
		["apps/desktop/src/documentTable/NewSwitcher.tsx"],
	);
	// Twin removed later → the registered surface fails too.
	files["apps/desktop/src/documentTable/useSavedViewMenus.tsx"] = "";
	assert.equal(scanReorderTwins(Object.keys(files), read).length, 2);
});

test("exceptions need a reason, an expiry and a human approver", () => {
	const line = `className="z-50" // ui-lint-allow z-raw: Radix portal parity (until 2027-01-31, approved: owner)`;
	assert.deepEqual(rules("a.tsx", line), []);
	assert.deepEqual(
		rules("a.tsx", `className="z-50" // ui-lint-allow z-raw: because`),
		["z-raw"],
	);
	assert.deepEqual(
		rules(
			"a.tsx",
			`className="z-50" // ui-lint-allow z-raw: old (until 2026-01-01, approved: owner)`,
		),
		["z-raw"],
	);
});

// App.tsx shape: the window row; tabs live in MainPanel's document pane.
const PANEL = `
			<div
				data-document-pane
				data-window-stack
				className="flex min-h-0 flex-1 flex-col overflow-hidden"
			>
				{/* Tabs sit over the note only. */}
				<TabStrip />
				<DocumentPaneBody />
			</div>`;
const APP = `
	return (
		<main className="flex h-dvh flex-col">
			<WindowDragRegion />
			<div className="flex min-h-0 flex-1 overflow-hidden" data-window-row>
				{showViewBar ? <NavViewBar /> : <Sidebar footer={footer} />}
				<section className="flex min-h-0 flex-1 flex-col overflow-hidden">
					{inboxOpen ? <InboxScreen /> : pluginOpen ? <PluginScreen /> : <MainPanel />}
				</section>
			</div>
			<SettingsDialog open={settingsOpen} />
		</main>
	);`;
const INSET = `import { WINDOW_CHROME_INSET_CLASS } from "./windowChromeInset";\n<header className={cn("px-3", WINDOW_CHROME_INSET_CLASS)}>`;
const BAND_ROW = `import { WINDOW_BAND_ROW_CLASS } from "../documentTable/windowChromeInset";\n<div className={cn("flex", WINDOW_BAND_ROW_CLASS)} data-tab-strip>`;
function windowTop(overrides) {
	const files = { [WINDOW_TOP_FILE]: APP, [TAB_STRIP_HOME]: PANEL };
	for (const { file } of Object.values(WINDOW_TOP_SURFACES))
		files[file] = INSET;
	files["apps/desktop/src/tabs/TabStrip.tsx"] = BAND_ROW;
	files["packages/workspace-kit/src/nav/Sidebar.tsx"] =
		`<div className="desktop-window-drag-region flex pt-[calc(var(--hubble-traffic-light-top-inset,0px)+0.375rem)]">`;
	Object.assign(files, overrides);
	return scanWindowTop((f) => {
		if (!(f in files)) throw new Error(f);
		return files[f];
	}, "2026-12-13");
}

test("E 9c091db: tab strip painted in the window's drag band", () => {
	assert.deepEqual(windowTop({}), []);
	// The pre-fix strip: first child of the document column, no inset.
	const strip = "apps/desktop/src/tabs/TabStrip.tsx";
	const errs = windowTop({
		[strip]: `<div className="flex h-9 shrink-0 items-end gap-1 border-b border-border/60 px-2" data-tab-strip>`,
	});
	assert.deepEqual(
		errs.map((e) => e.file),
		[strip],
	);
	// Importing the class without using it doesn't count.
	assert.equal(
		windowTop({
			[strip]: `import { WINDOW_BAND_ROW_CLASS } from "../documentTable/windowChromeInset";\n<div className="h-9">`,
		}).length,
		1,
	);
});

test("E 2026-12-14: tab strip as an empty row under the band, not chips in it", () => {
	// afc8109 shape: the strip reserved the band and sat below it, so the
	// window had a 36px band plus a tab row. The tabs belong in the band.
	const strip = "apps/desktop/src/tabs/TabStrip.tsx";
	const errs = windowTop({ [strip]: INSET });
	assert.deepEqual(
		errs.map((e) => e.file),
		[strip],
	);
});

test("E windowChromeInset.ts origin: document-table header under the drag strip", () => {
	const table = "apps/desktop/src/documentTable/DocumentTable.tsx";
	const errs = windowTop({
		[table]: `<header data-document-table-header className="shrink-0 px-3 pt-3">`,
	});
	assert.deepEqual(
		errs.map((e) => e.file),
		[table],
	);
});

test("E: a new header rendered in the window row must be registered", () => {
	const app = APP.replace("<MainPanel />", "<MainPanel />\n<FilterBar />");
	const errs = windowTop({ [WINDOW_TOP_FILE]: app });
	assert.equal(errs.length, 1);
	assert.match(errs[0].msg, /<FilterBar>/);
	// Marker removed → the check can't silently pass.
	assert.equal(
		windowTop({ [WINDOW_TOP_FILE]: APP.replace(" data-window-row", "") })
			.length,
		1,
	);
	// Exception needs a reason, expiry and approver.
	const strip = "apps/desktop/src/tabs/TabStrip.tsx";
	assert.deepEqual(
		windowTop({
			[strip]: `// ui-lint-allow chrome-inset: floats below a fixed bar (until 2027-01-31, approved: owner)`,
		}),
		[],
	);
});

test("E 2026-12-13: tab strip spanning the list/sidebar column", () => {
	// The pre-fix shape: TabStrip first in App's document column, over the list.
	const app = APP.replace(
		"{inboxOpen",
		"{isSingleFile ? null : <TabStrip />}\n{inboxOpen",
	);
	const errs = windowTop({ [WINDOW_TOP_FILE]: app, [TAB_STRIP_HOME]: "" });
	assert.equal(errs.length, 2);
	assert.match(errs[0].msg, /first child of the document pane/);
	assert.match(errs[1].msg, /<TabStrip>: tabs span the list/);
	// Moved out of the pane's top (e.g. under the body) also fails.
	assert.equal(
		windowTop({
			[TAB_STRIP_HOME]: PANEL.replace("<TabStrip />", "").replace(
				"<DocumentPaneBody />",
				"<DocumentPaneBody />\n<TabStrip />",
			),
		}).length,
		1,
	);
});
