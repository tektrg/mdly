/**
 * The top band of the window belongs to the window chrome, not to page content.
 *
 * `.desktop-window-drag-strip` (index.css) is a `position: fixed`, `z-10`,
 * `-webkit-app-region: drag` overlay, one slim row tall
 * (`--mdly-window-band-height`: the traffic-light row, floor 2.25rem). The
 * note-actions pill (`Toolbar`, `.mdly-window-band-pill`) is centred in it
 * beside the traffic lights. `Toolbar` renders only fixed content, so the
 * first in-flow child of `<main>` starts at y=0 — underneath all of them.
 *
 * Any header that puts controls up there loses them: Chromium resolves
 * `-webkit-app-region` by paint order, so a `no-drag` control below the strip
 * is not reliably clickable at all. Reserving the band is the fix the rest of
 * the app already uses (`Sidebar.tsx`), and it needs no stacking-context tricks.
 *
 * Logical property (`padding-block-start`), per the repo's spacing rule.
 *
 * Reserved once: the rule lives in index.css (`.mdly-window-top`). A surface
 * stacked under another reserving surface in a `data-window-stack` column (the
 * note under the tab strip in MainPanel's document pane), or nested inside one, gets `--space-2` instead of
 * a second empty band.
 *
 * Enforced: every top-of-window surface is registered in WINDOW_TOP_SURFACES
 * (scripts/ui-consistency/check.mjs) and must use this class.
 */
export const WINDOW_CHROME_INSET_CLASS = "mdly-window-top";
