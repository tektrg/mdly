/**
 * Where the tab chips may sit inside the window's top band (owner 2026-12-14:
 * tabs share the row with the ⋯ note-actions pill). The pill is `position:
 * fixed` at the window's end and grows (review chip, sync count), and the
 * traffic lights cover the band's start when the note pane touches the window's
 * left edge, so the strip pads itself away from both. Measured in viewport px
 * (LTR: start = left).
 */
export type BandMeasure = {
	/** The strip's own edges. */
	stripStart: number;
	stripEnd: number;
	/** Where the traffic lights end (0 when there are none). */
	lightsEnd: number;
	/** Where the note-actions pill starts; null when it isn't shown. */
	pillStart: number | null;
	/** Breathing room at each edge. */
	gap: number;
};

export function tabBandInsets(m: BandMeasure): { start: number; end: number } {
	const start = Math.max(m.gap, m.lightsEnd + m.gap - m.stripStart);
	const end =
		m.pillStart === null
			? m.gap
			: Math.max(m.gap, m.stripEnd - m.pillStart + m.gap);
	return { start: Math.round(start), end: Math.round(end) };
}

/** Marks the note-actions pill (Toolbar) so the strip can measure it. */
export const BAND_PILL_ATTR = "data-window-band-pill";
