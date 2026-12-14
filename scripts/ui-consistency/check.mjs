#!/usr/bin/env node
/**
 * UI consistency lint (AGENTS.md "UI consistency"). Fails when a change ADDS a
 * violation; existing ones live in baseline.json and may only go down.
 *
 *   node scripts/ui-consistency/check.mjs            # check (run by `pnpm check`)
 *   node scripts/ui-consistency/check.mjs --update   # rewrite baseline (only to LOWER counts)
 *
 * Exception on the offending line (or the line above):
 *   ui-lint-allow <rule>: <reason> (until YYYY-MM-DD, approved: <human>)
 * An exception past its date stops counting as an exception.
 *
 * No dependencies: runs with plain node, before `pnpm install`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const BASELINE = join(HERE, "baseline.json");

/** UI source scanned (desktop renderer, workspace-kit, ui package). */
const SCOPES = [
	"apps/desktop/src/",
	"apps/desktop/index.css",
	"packages/workspace-kit/src/",
	"packages/ui/src/",
];
const SOURCE = /\.(css|tsx|ts)$/;
const SKIP = /\.(test|spec)\.|\.d\.ts$|__tests__|\/fixtures\//;

const THEME = "packages/ui/src/theme.css";

/** Surfaces that display a view's fields; they must derive, not pick. */
const ARRANGEMENT_SURFACE =
	/^apps\/desktop\/src\/documentTable\/(?!viewFields\.ts$|columnOrder\.ts$|cardDetails\.ts$|documentTableStore\.ts$|documentTableLayout\.ts$).*\.tsx$/;

/**
 * Reorder surfaces → the file(s) holding their keyboard/menu twin. A twin file
 * must call `stepTarget(` or `moveInColumnOrder(` (the Move up/down/left/right
 * and Alt+Arrow paths share those helpers with the drag).
 */
export const REORDER_TWINS = {
	"apps/desktop/src/documentTable/DocumentTable.tsx": [
		"apps/desktop/src/documentTable/documentTableStore.ts",
	],
	"apps/desktop/src/documentTable/NavViewBar.tsx": [
		"apps/desktop/src/documentTable/useSavedViewMenus.tsx",
	],
	"apps/desktop/src/documentTable/NavViewDots.tsx": [
		"apps/desktop/src/documentTable/useSavedViewMenus.tsx",
	],
	"apps/desktop/src/documentTable/NavListHeader.tsx": [
		"apps/desktop/src/documentTable/useSavedViewMenus.tsx",
	],
	"apps/desktop/src/tabs/TabStrip.tsx": ["apps/desktop/src/tabs/tabActions.ts"],
};
const REORDER_DEFINERS = new Set([
	"apps/desktop/src/documentTable/viewReorderDrag.ts",
	"apps/desktop/src/documentTable/columnOrder.ts",
]);

/**
 * Top-of-window surfaces: components that can be the first in-flow thing in a
 * window column, i.e. sit under `.desktop-window-drag-strip` (fixed, z-10,
 * `-webkit-app-region: drag`). Each must reserve that band, or its clicks drag
 * the window (documentTable/windowChromeInset.ts). `proof` defaults to using
 * WINDOW_CHROME_INSET_CLASS outside an import line.
 *
 * Every component rendered inside App.tsx's `data-window-row` block must be
 * listed here (or in WINDOW_TOP_CONTAINERS), so a new header can't slip in.
 */
export const WINDOW_TOP_FILE = "apps/desktop/src/App.tsx";
export const WINDOW_TOP_SURFACES = {
	// Rendered by MainPanel's document pane only (see WINDOW_ROW_FORBIDDEN).
	// It occupies the band (chips beside the ⋯ pill, owner 2026-12-14) rather
	// than starting below it, so it must use the band-row class: plain
	// WINDOW_CHROME_INSET_CLASS brings back the empty row under the band.
	TabStrip: {
		file: "apps/desktop/src/tabs/TabStrip.tsx",
		proof: /^(?!\s*import\b).*\bWINDOW_BAND_ROW_CLASS\b/m,
	},
	NavViewBar: { file: "apps/desktop/src/documentTable/NavViewBar.tsx" },
	// The kit sidebar's own header is a drag region that clears the traffic lights.
	Sidebar: {
		file: "packages/workspace-kit/src/nav/Sidebar.tsx",
		proof: /desktop-window-drag-region[^"]*--hubble-traffic-light-top-inset/,
	},
	InboxScreen: { file: "apps/desktop/src/inbox/InboxScreen.tsx" },
	PluginScreen: { file: "apps/desktop/src/plugins/PluginScreen.tsx" },
	DocumentTable: { file: "apps/desktop/src/documentTable/DocumentTable.tsx" },
	DocumentNarrowList: {
		file: "apps/desktop/src/documentTable/DocumentNarrowList.tsx",
	},
};
/** Pass-through wrappers: their top surfaces are registered above. */
export const WINDOW_TOP_CONTAINERS = new Set(["MainPanel"]);
/**
 * Surfaces that must not sit directly in App's window row. Tabs belong over the
 * note, not over the list/sidebar column (owner 2026-12-13): they render at the
 * top of MainPanel's `data-document-pane`.
 */
export const WINDOW_ROW_FORBIDDEN = {
	TabStrip:
		"tabs span the list/sidebar column here: render <TabStrip /> at the top of MainPanel's data-document-pane instead (owner 2026-12-13)",
};
export const TAB_STRIP_HOME = "apps/desktop/src/components/MainPanel.tsx";
const INSET_USE = /^(?!\s*import\b).*\bWINDOW_CHROME_INSET_CLASS\b/m;
const INSET_ALLOW =
	/ui-lint-allow chrome-inset:\s*\S.*\(until (\d{4}-\d{2}-\d{2}), approved: [^)\s][^)]*\)/;

/** Components rendered in the window row block of App.tsx (element with `data-window-row`). */
export function windowRowComponents(text) {
	const lines = text.split("\n");
	const start = lines.findIndex((l) => /\bdata-window-row\b/.test(l));
	if (start < 0) return null;
	let open = start;
	while (open > 0 && !/<[a-z]+[\s>]|<[a-z]+$/.test(lines[open])) open -= 1;
	const tag = lines[open].match(/<([a-z]+)/)[1];
	const opener = new RegExp(`<${tag}(?=[\\s>])|<${tag}$`, "g");
	const closer = new RegExp(`</${tag}>`, "g");
	let depth = 0;
	const names = new Set();
	for (let i = open; i < lines.length; i += 1) {
		depth += (lines[i].match(opener) ?? []).length;
		depth -= (lines[i].match(closer) ?? []).length;
		if (i > start)
			for (const m of lines[i].matchAll(/<([A-Z]\w*)/g)) names.add(m[1]);
		if (depth <= 0 && i >= start) break;
	}
	return [...names];
}

/** Top-of-window surfaces that don't reserve the drag band, or aren't registered. */
export function scanWindowTop(
	read,
	today = new Date().toISOString().slice(0, 10),
) {
	const out = [];
	const names = windowRowComponents(read(WINDOW_TOP_FILE));
	if (!names)
		return [
			{
				file: WINDOW_TOP_FILE,
				msg: "no `data-window-row` element: keep the marker on the window's content row so chrome-inset can find top-of-window surfaces",
			},
		];
	let home = "";
	try {
		home = read(TAB_STRIP_HOME);
	} catch {}
	if (
		!/data-document-pane[^>]*>\s*(\{\/\*[\s\S]*?\*\/\}\s*)?<TabStrip\b/.test(
			home,
		)
	)
		out.push({
			file: TAB_STRIP_HOME,
			msg: "<TabStrip /> must be the first child of the document pane (data-document-pane), so tabs sit over the note only (owner 2026-12-13)",
		});
	for (const name of names) {
		if (WINDOW_ROW_FORBIDDEN[name]) {
			out.push({
				file: WINDOW_TOP_FILE,
				msg: `<${name}>: ${WINDOW_ROW_FORBIDDEN[name]}`,
			});
			continue;
		}
		if (WINDOW_TOP_CONTAINERS.has(name) || WINDOW_TOP_SURFACES[name]) continue;
		out.push({
			file: WINDOW_TOP_FILE,
			msg: `<${name}> renders at the top of a window column but isn't in WINDOW_TOP_SURFACES (scripts/ui-consistency/check.mjs): give its header WINDOW_CHROME_INSET_CLASS (documentTable/windowChromeInset.ts), then register it`,
		});
	}
	for (const [name, { file, proof }] of Object.entries(WINDOW_TOP_SURFACES)) {
		let text = "";
		try {
			text = read(file);
		} catch {}
		const allow = text.match(INSET_ALLOW);
		if (allow && allow[1] >= today) continue;
		if ((proof ?? INSET_USE).test(text)) continue;
		out.push({
			file,
			msg: `${name} sits in the window's top drag band without reserving it, so clicks there drag the window: add WINDOW_CHROME_INSET_CLASS (documentTable/windowChromeInset.ts) to its top element (chrome-inset)`,
		});
	}
	return out;
}

const isCss = (file) => file.endsWith(".css");

/** Pixel values other than 0 / 1px hairlines. */
const offScalePx = (value) =>
	[...value.matchAll(/(-?\d*\.?\d+)px/g)].some(
		(m) => Math.abs(Number(m[1])) > 1,
	);

const SPACE_TOKENS =
	"Tailwind scale (gap-1.5 = 6px, px-2 = 8px; 4px steps) or var(--space-N) from " +
	THEME;

/**
 * Each rule: (file, line) → list of offending snippets. Line-based on purpose:
 * agents copy lines, so lines are what we police.
 */
export const RULES = {
	"z-raw": {
		why: "raw z-index number",
		fix: `use a named layer: var(--z-<layer>) in CSS, z-(--z-<layer>) in Tailwind (layers in ${THEME})`,
		test: (file, line) => {
			const hits = [];
			for (const m of line.matchAll(/z-index\s*:\s*(-?\d+)/g))
				if (m[1] !== "0") hits.push(m[0]);
			if (!isCss(file)) {
				for (const m of line.matchAll(/zIndex\s*:\s*(-?\d+)/g))
					if (m[1] !== "0") hits.push(m[0]);
				for (const m of line.matchAll(
					/(?<![\w-])-?z-(\d+|\[-?\d+\])(?![\w-])/g,
				))
					if (m[1] !== "0") hits.push(m[0]);
			}
			return hits;
		},
	},
	"space-raw": {
		why: "ad-hoc spacing value",
		fix: `use the ${SPACE_TOKENS}`,
		test: (file, line) => {
			const hits = [];
			if (isCss(file)) {
				for (const m of line.matchAll(
					/(?<![\w-])(margin|padding|gap|row-gap|column-gap)(-[a-z-]+)?\s*:\s*([^;{}]+)/g,
				))
					if (!m[3].includes("var(") && offScalePx(m[3]))
						hits.push(m[0].trim());
			} else {
				for (const m of line.matchAll(
					/(?<![\w-])-?(p[xytrblse]?|pb[se]|m[xytrblse]?|mb[se]|gap(-[xy])?|space-[xy])-\[(-?\d*\.?\d+)(px|rem)\]/g,
				))
					hits.push(m[0]);
				for (const m of line.matchAll(
					/\[(margin|padding|gap)[-a-z]*:([^\]]+)\]/g,
				))
					if (!m[2].includes("var(") && offScalePx(m[2])) hits.push(m[0]);
			}
			return hits;
		},
	},
	"vt-permanent": {
		why: "permanent view-transition-name (makes the element a backdrop root: backdrop-filter under it stops blurring)",
		fix: "scope it to `:root[data-layout-transition] …` (set only while a transition runs, see documentTable/layoutTransition.ts)",
		// CSS needs the selector: handled in scanSource.
		test: (file, line) => {
			if (isCss(file)) return [];
			const m = line.match(
				/viewTransitionName\s*[:=]\s*(?!["'`]none["'`])["'`{]/,
			);
			return m ? [m[0]] : [];
		},
	},
	arrangement: {
		why: "surface picks fields itself instead of following the user's arrangement",
		fix: "derive fields from the view: getCurrentColumnOrder() for table/condensed rows, cardFields() in documentTable/viewFields.ts for board cards; render each column generically (cardDetails.ts)",
		test: (file, line) => {
			if (!ARRANGEMENT_SURFACE.test(file)) return [];
			const hits = [];
			for (const m of line.matchAll(/cardProperties\s*\?\?/g)) hits.push(m[0]);
			for (const m of line.matchAll(
				/\.includes\(\s*"(?:folder|modified|created|tags)"\s*\)/g,
			))
				hits.push(m[0]);
			return hits;
		},
	},
};

const ALLOW =
	/ui-lint-allow ([a-z-]+):\s*\S.*\(until (\d{4}-\d{2}-\d{2}), approved: [^)\s][^)]*\)/;

function allowed(lines, i, rule, today) {
	for (const line of [lines[i], lines[i - 1] ?? ""]) {
		const m = line.match(ALLOW);
		if (m && m[1] === rule && m[2] >= today) return true;
	}
	return false;
}

/** Violations in one file: [{ rule, line, snippet }]. */
export function scanSource(
	file,
	text,
	today = new Date().toISOString().slice(0, 10),
) {
	const lines = text.split("\n");
	const out = [];
	const push = (rule, i, snippet) => {
		if (!allowed(lines, i, rule, today))
			out.push({ rule, line: i + 1, snippet });
	};
	lines.forEach((line, i) => {
		for (const [rule, def] of Object.entries(RULES))
			for (const snippet of def.test(file, line)) push(rule, i, snippet);
	});
	if (isCss(file)) {
		// Track the selector of the block each declaration sits in.
		const selectors = [];
		let pending = "";
		lines.forEach((line, i) => {
			for (const ch of line.replace(/\/\*.*?\*\//g, "")) {
				if (ch === "{") {
					selectors.push(pending.trim());
					pending = "";
				} else if (ch === "}") {
					selectors.pop();
					pending = "";
				} else if (ch === ";") pending = "";
				else pending += ch;
			}
			pending += " ";
			const m = line.match(/view-transition-name\s*:\s*([\w-]+)/);
			if (m && m[1] !== "none") {
				const scoped = selectors.some((s) =>
					s.includes("[data-layout-transition]"),
				);
				if (!scoped) push("vt-permanent", i, m[0]);
			}
		});
	}
	return out;
}

/** Reorder surfaces without a registered keyboard/menu twin. */
export function scanReorderTwins(files, read) {
	const out = [];
	for (const file of files) {
		if (REORDER_DEFINERS.has(file) || file.endsWith(".css")) continue;
		const text = read(file);
		if (!/useViewReorderDrag\(|resolveColumnDrop\(|dropBeforeAt\(/.test(text))
			continue;
		const twins = REORDER_TWINS[file];
		if (!twins) {
			out.push({
				file,
				msg: "drag reorder without a keyboard/menu twin: add Move up/down (or left/right) menu items + Alt+Arrow using stepTarget()/moveInColumnOrder(), then register the file in REORDER_TWINS (scripts/ui-consistency/check.mjs)",
			});
			continue;
		}
		const ok = twins.some((twin) => {
			try {
				return /stepTarget\(|moveInColumnOrder\(/.test(read(twin));
			} catch {
				return false;
			}
		});
		if (!ok)
			out.push({
				file,
				msg: `registered twin (${twins.join(", ")}) no longer calls stepTarget()/moveInColumnOrder(): restore the keyboard/menu Move path`,
			});
	}
	return out;
}

function listFiles() {
	return execFileSync(
		"git",
		["ls-files", "--cached", "--others", "--exclude-standard", ...SCOPES],
		{
			cwd: ROOT,
			encoding: "utf8",
		},
	)
		.split("\n")
		.filter((f) => f && SOURCE.test(f) && !SKIP.test(f));
}

function main() {
	const update = process.argv.includes("--update");
	const read = (f) => readFileSync(join(ROOT, f), "utf8");
	const files = listFiles().filter((f) => {
		try {
			read(f);
			return true;
		} catch {
			return false; // deleted in the worktree
		}
	});
	const counts = {};
	const byFile = {};
	for (const file of files) {
		const hits = scanSource(file, read(file));
		if (!hits.length) continue;
		byFile[file] = hits;
		for (const h of hits) {
			counts[file] ??= {};
			counts[file][h.rule] = (counts[file][h.rule] ?? 0) + 1;
		}
	}
	const twinErrors = [...scanReorderTwins(files, read), ...scanWindowTop(read)];
	if (update) {
		const sorted = Object.fromEntries(
			Object.keys(counts)
				.sort()
				.map((k) => [k, counts[k]]),
		);
		writeFileSync(BASELINE, `${JSON.stringify(sorted, null, "\t")}\n`);
		console.log(
			`ui-consistency: baseline written (${Object.keys(sorted).length} files)`,
		);
	}
	const baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
	let failed = false;
	for (const [file, rules] of Object.entries(counts)) {
		for (const [rule, n] of Object.entries(rules)) {
			const allowedN = baseline[file]?.[rule] ?? 0;
			if (n <= allowedN) continue;
			failed = true;
			const def = RULES[rule];
			console.error(
				`\n✗ ${file}: ${n - allowedN} new ${def.why} (${rule}; baseline ${allowedN})`,
			);
			for (const h of byFile[file].filter((h) => h.rule === rule))
				console.error(`    ${file}:${h.line}  ${h.snippet}`);
			console.error(`  → ${def.fix}`);
		}
	}
	for (const e of twinErrors) {
		failed = true;
		console.error(`\n✗ ${e.file}: ${e.msg}`);
	}
	let lower = 0;
	for (const [file, rules] of Object.entries(baseline))
		for (const [rule, n] of Object.entries(rules))
			if ((counts[file]?.[rule] ?? 0) < n) lower += 1;
	if (failed) {
		console.error(
			'\nui-consistency: FAILED. Rules: hubble-source/AGENTS.md "UI consistency". Never raise baseline.json to pass.',
		);
		process.exit(1);
	}
	console.log(
		`ui-consistency: ok${lower ? ` (${lower} baseline entries can go down: run with --update)` : ""}`,
	);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
	main();
