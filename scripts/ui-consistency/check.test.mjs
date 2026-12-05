// Each case replays the real shape of a past mistake (commit in the name) and
// proves the lint rejects it, then shows the fixed shape passes.
// Run: node --test scripts/ui-consistency/ (part of `pnpm check`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { scanReorderTwins, scanSource } from "./check.mjs";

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
