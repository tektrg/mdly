/**
 * The top band of the window belongs to the window chrome, not to page content.
 *
 * `.desktop-window-drag-strip` (index.css) is a `position: fixed`, `z-10`,
 * `2.75rem`-tall `-webkit-app-region: drag` overlay, and the floating
 * note-actions pill (`Toolbar`, `fixed end-3 top-3`) lives inside it. The
 * traffic lights sit there too. `Toolbar` renders only fixed content, so the
 * first in-flow child of `<main>` starts at y=0 — underneath all of them.
 *
 * Any header that puts controls up there loses them: the pill paints over it,
 * and Chromium resolves `-webkit-app-region` by paint order, so a `no-drag`
 * control below the strip is not reliably clickable at all. Reserving the band
 * is the fix the rest of the app already uses (`Sidebar.tsx`), and it needs no
 * stacking-context tricks.
 *
 * `max()` of two independent constraints:
 * - `2.75rem` — the drag strip's own height, which is also where the pill ends.
 * - the traffic-light inset — what `Sidebar.tsx` reserves, so a zoom level that
 *   pushes the macOS window buttons lower pushes this header down with them.
 *
 * Logical property (`padding-block-start`), per the repo's spacing rule.
 *
 * Reserved once: the rule lives in index.css (`.mdly-window-top`). A surface
 * stacked under another reserving surface in a `data-window-stack` column (the
 * list under the tab strip), or nested inside one, gets `--space-2` instead of
 * a second empty band.
 *
 * Enforced: every top-of-window surface is registered in WINDOW_TOP_SURFACES
 * (scripts/ui-consistency/check.mjs) and must use this class.
 */
export const WINDOW_CHROME_INSET_CLASS = "mdly-window-top";
