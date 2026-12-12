import { type RefObject, useLayoutEffect } from "react";

/**
 * Tailwind classes for a comment textarea that grows with its text, then
 * scrolls inside once it hits the cap (~12 lines, or 40% of the viewport on
 * short windows). Native via `field-sizing: content` (Chromium 123+, so every
 * shipping Electron); `useAutoGrowTextarea` below covers engines without it.
 */
export const AUTO_GROW_TEXTAREA_CLASS =
	"[field-sizing:content] max-h-[min(40vh,18rem)] overflow-y-auto";

/** Pure sizing rule for the JS fallback: content height clamped to [min, max]. */
export function computeAutoGrowHeight({
	scrollHeight,
	minHeight,
	maxHeight,
}: {
	scrollHeight: number;
	minHeight: number;
	maxHeight: number;
}): number {
	const max = maxHeight > 0 ? maxHeight : Number.POSITIVE_INFINITY;
	return Math.min(Math.max(scrollHeight, minHeight), max);
}

function supportsFieldSizing(): boolean {
	return (
		typeof CSS !== "undefined" &&
		typeof CSS.supports === "function" &&
		CSS.supports("field-sizing", "content")
	);
}

/**
 * JS fallback for engines without `field-sizing`: re-measures on every value
 * change (so it also shrinks back after send/clear). Runs in a layout effect,
 * before paint, so there is no visible jump.
 */
export function useAutoGrowTextarea(
	ref: RefObject<HTMLTextAreaElement | null>,
	value: string,
) {
	// biome-ignore lint/correctness/useExhaustiveDependencies: `value` is the re-measure trigger.
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el || supportsFieldSizing()) return;
		const style = getComputedStyle(el);
		el.style.height = "auto";
		el.style.height = `${computeAutoGrowHeight({
			scrollHeight: el.scrollHeight,
			minHeight: Number.parseFloat(style.minHeight) || 0,
			maxHeight: Number.parseFloat(style.maxHeight) || 0,
		})}px`;
	}, [ref, value]);
}
