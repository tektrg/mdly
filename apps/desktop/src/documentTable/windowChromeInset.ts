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
 * The tab strip doesn't reserve the band, it IS the band (owner 2026-12-14:
 * tab chips on the ⋯ pill's row): WINDOW_BAND_ROW_CLASS makes it exactly the
 * band tall, floating and transparent over the note (which scrolls under it), painted above the drag strip, empty space draggable and every
 * tab `no-drag`.
 *
 * Enforced: every top-of-window surface is registered in WINDOW_TOP_SURFACES
 * (scripts/ui-consistency/check.mjs) and must use this class.
 */
export const WINDOW_CHROME_INSET_CLASS = "mdly-window-top";

/** A row that occupies the band itself instead of starting below it (TabStrip). */
export const WINDOW_BAND_ROW_CLASS = `${WINDOW_CHROME_INSET_CLASS} mdly-window-band-row desktop-window-drag-region`;

/**
 * The frosted chip look of the band: the ⋯ note-actions pill and each tab.
 * 2rem tall chips (the pill = p-0.5 + 1.75rem segments), centred in the band.
 */
export const WINDOW_BAND_CHIP_CLASS =
	"rounded-full bg-background/78 shadow-[0_2px_8px_rgb(15_23_42/0.045)] backdrop-blur-md";
