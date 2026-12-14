Use logical CSS spacing props (`margin/padding` inline/block/start/end), not physical left/right/top/bottom.

Check work: `pnpm build:desktop` (builds packages, runs biome check, tsc, vite build, cargo check). For quick iteration use `pnpm check` and desktop tsc.

## Ship = build + restart the app, every time

A source-level fix is NOT done until it's rebuilt and running. Passing tests alone does not
verify a desktop-app change is actually live. Every time you ship a change (finish a fix,
finish a feature, before any handoff or "done" report):

```bash
pnpm install:dev-app
```

This rebuilds the Hubble/mdly dev launcher, installs it to `/Applications/mdly.app`, and opens
it, which restarts the `hubble_desktop_dev` tmux session and the Electron app. Do this even when
the user didn't explicitly ask — "implemented and tested" without this step is an incomplete
report.

After desktop builds, review large derivative artifacts and clean clearly stale ones before handoff. Common candidates include old `.dev-electron` app bundles, repo-local launcher `.app` outputs, stale release packages, and root `.build`; keep current release deliverables, active dev app caches/watchers, and anything ambiguous. Report what was removed and what was kept.

Test the web app by appending `?test=1` to the dev server URL — bypasses the connect / workspace-picker screens. Requires `VITE_TEST_CONVEX_URL` and `VITE_TEST_WORKSPACE_ID` in `apps/www/.env.local` (see `apps/www/.env.example`).

When asked why you made a decision, answer why. Don't take it as a challenge to your approach, or pressure to change your solution.

Comments aren't evil. Use doc comments on complex functions, or inline comments where the "why" behind code isn't immediately clear by the implementation. Continue omitting comments for other cases, by your best judgment.

## Agent skills

### Domain docs

Single-context — `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Review readiness

Use `.agents/skills/review-readiness` before handing code to a human reviewer.

### Deliver — standard shipping loop

The reusable workflow at `.claude/workflows/deliver.js` is the standard loop for shipping any
change in this monorepo (Electron desktop, web apps, or a published package): oracle-first,
grep-grounded wiring, verified via Vitest and a manual desktop dev-app pass (this repo has no
code-intel tool and no e2e harness — don't invent either). Tracking is local-only, never wired
to an external tracker.

Invoke (requires ultracode / explicit opt-in — it fans out subagents):
`Workflow({ name: "deliver", args: { item, kind: "feature"|"fix", stage: "plan"|"validate" } })`

Loop: run `stage:"plan"` (defines oracles, designs + door-census, writes the frozen charter +
living test plan + coverage ledger) → **implement inline** in the main loop (delegate to a
FRESH agent, not a fork; verify real changes with `git status` before trusting the report) →
run `stage:"validate"` with `changedFiles` + the plan's `spec` (proves wiring live, QA reviews,
emits a verification checklist you then drive inline). Strategic forks halt the run and bubble
up as decisions to ask the user. Use `size:"small"` for one-line fixes.

**Artifacts live one level up, not in this repo.** This repo is the public `tektrg/mdly`
checkout; delivery scratch (charter, test plan, status, coverage) must never enter its git
history. Everything is written under the parent `markdown-lite-mac` project's PARA `memory/`
tree instead: `../memory/Projects/deliver-<slug>/charter.md` (frozen ask + numbered rules
R1..Rn), `test-plan.md` (living case checklist), `status.md` (live stage), `coverage.json`
(machine-readable rule ledger). The index `../memory/Projects/ACTIVE-DELIVERY.md` is
**generated** by `../scripts/gen-active-delivery-index.py` — never hand-edit it; close a
delivery by prefixing its `status.md` Stage with `DONE —` and re-running the script.

Known limitation: verification for anything UI-visible in the Electron desktop app is a manual
dev-app pass, not an automated check — there is no e2e harness in this repo.
## UI consistency

**The user's arrangement is the only arrangement; every surface derives from it. Chrome appears on intent (hover, selection, ⋯), never by default. Every drag has a keyboard or menu twin.**

`pnpm check` runs `scripts/ui-consistency/check.mjs` (+ its tests, which replay the past mistakes). It fails only when a change ADDS a violation; old ones sit in `scripts/ui-consistency/baseline.json`, which may only go down (`--update` after fixing some). Exception on the line: `ui-lint-allow <rule>: <reason> (until YYYY-MM-DD, approved: <human>)`.

| Rule | Past mistake | Enforced by |
| --- | --- | --- |
| Fields + order come from the view: table/condensed rows = `getCurrentColumnOrder()`, board cards = `cardFields()` (`documentTable/viewFields.ts`; own list only when `source: "own"`) | condensed rows hard-coded date/folder/tags (8876d02); built-ins and properties couldn't mix (3c15b40); board "Add property" edited the table list (3f3a5ad) | architecture (one derivation) + type (`CardFields`) + lint `arrangement` (`cardProperties ??` or `.includes("folder")` in a surface) + test `viewFields.test.ts` |
| Spacing from the scale: Tailwind 4px steps, or `var(--space-N)` in CSS (`packages/ui/src/theme.css`) | 6px board gap, 8px comment gaps, icon min sizes fixed one spot at a time (e59cf81, dec817b) | lint `space-raw` (arbitrary `gap-[7px]`, `[padding-inline:6px]`, raw px margin/padding/gap in CSS) |
| Stacking by named layer: `--z-raised/sticky/chrome/overlay/panel/menu/toast` (`z-(--z-menu)`) | menu drawn under the Comments panel (b33d805) | lint `z-raw` |
| `view-transition-name` only under `:root[data-layout-transition]` | permanent name made the pane a backdrop root, chip blur died (d5ff945) | lint `vt-permanent` |
| A drag reorder ships with Move up/down/left/right + Alt+Arrow via `stepTarget()` / `moveInColumnOrder()` | view icon drag and column drag got twins later (17a5e8f, 6da0e99) | lint: files using `useViewReorderDrag`/`resolveColumnDrop`/`dropBeforeAt` must be registered in `REORDER_TWINS` with a twin file calling those helpers |
| A surface at the top of a window column (first in the `data-window-row` of `App.tsx`: tab strip, nav bar, list/table header, Inbox/Plugin header) reserves the drag band with `WINDOW_CHROME_INSET_CLASS` (`documentTable/windowChromeInset.ts`); only the topmost one reserves it (`data-window-stack` resets the rest). The tab strip is the band itself (`WINDOW_BAND_ROW_CLASS`: chips beside the ⋯ pill, empty space drags, tabs `data-window-no-drag`) | clicks on the header dragged the window: document-table header (2dadf96, fixed by windowChromeInset), tab strip (9c091db); empty tab row under the band (afc8109) | lint `chrome-inset`: components in App's window row must be in `WINDOW_TOP_SURFACES` and use the class + test `documentTableWindowChrome.test.tsx` (band reserved once) |
| Chrome on intent (info chips, Raw diff button hidden until hover/selection/⋯) | 81901fa, external-review chip | prose only (judgment) |
