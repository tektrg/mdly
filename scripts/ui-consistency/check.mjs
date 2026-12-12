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
	const twinErrors = scanReorderTwins(files, read);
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
