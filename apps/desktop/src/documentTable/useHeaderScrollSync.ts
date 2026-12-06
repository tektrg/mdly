import { type FocusEvent, useCallback, useRef } from "react";

/**
 * The one owner of header/body horizontal alignment. The header never scrolls
 * itself (it clips); its track is moved with `translateX(-body.scrollLeft)`.
 * The body element can be swapped (empty/loading states replace the
 * scroller), so the body ref is a callback ref that re-binds the listener and
 * re-applies the offset on every mount; no body means offset 0.
 */
export function useHeaderScrollSync() {
	const bodyRef = useRef<HTMLElement | null>(null);
	const trackRef = useRef<HTMLElement | null>(null);

	const apply = useCallback(() => {
		const track = trackRef.current;
		if (!track) return;
		const offset = bodyRef.current?.scrollLeft ?? 0;
		const next = `translateX(${-offset}px)`;
		if (track.style.transform !== next) track.style.transform = next;
	}, []);

	const setBody = useCallback(
		(element: HTMLElement | null) => {
			bodyRef.current?.removeEventListener("scroll", apply);
			bodyRef.current = element;
			element?.addEventListener("scroll", apply, { passive: true });
			apply();
		},
		[apply],
	);

	const setTrack = useCallback(
		(element: HTMLElement | null) => {
			trackRef.current = element;
			apply();
		},
		[apply],
	);

	/**
	 * A focused header cell outside the visible band scrolls the BODY, which
	 * then moves the header; the header's own scroll stays 0.
	 */
	const onHeaderFocus = useCallback(
		(event: FocusEvent<HTMLElement>) => {
			const header = event.currentTarget;
			if (header.scrollLeft !== 0) header.scrollLeft = 0;
			const body = bodyRef.current;
			const track = trackRef.current;
			const cell = (event.target as HTMLElement).closest<HTMLElement>(
				"[data-header-cell]",
			);
			if (!body || !track || !cell || !track.contains(cell)) return;
			const trackLeft = track.getBoundingClientRect().left;
			const rect = cell.getBoundingClientRect();
			// Both rects carry the same transform, so this is the cell's
			// position in unscrolled track coordinates.
			const start = rect.left - trackLeft;
			const end = start + rect.width;
			const visible = header.clientWidth;
			const current = body.scrollLeft;
			let next = current;
			if (start < current) next = start;
			else if (end > current + visible) next = end - visible;
			if (next !== current) {
				body.scrollLeft = next;
				apply();
			}
		},
		[apply],
	);

	return { setBody, setTrack, onHeaderFocus };
}
