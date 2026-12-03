import {
	type MouseEvent as ReactMouseEvent,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";

/**
 * Drag-to-reorder for saved-view icons, shared by every view switcher (left
 * view bar, Rail dots, list-header strip). Pointer events, not HTML5 drag:
 * a press only becomes a drag after moving `DRAG_THRESHOLD_PX`, so a plain
 * click still selects; Escape cancels; the click that ends a drag is
 * swallowed. Built-ins are never dragged nor drop targets (fixed order); the
 * move itself is `reorderSavedViews`, which writes views.json.
 */
export const DRAG_THRESHOLD_PX = 4;

export type ReorderAxis = "x" | "y";

/** True once the pointer has moved far enough from the press to count as a drag. */
export function passedDragThreshold(
	dx: number,
	dy: number,
	threshold = DRAG_THRESHOLD_PX,
): boolean {
	return dx * dx + dy * dy >= threshold * threshold;
}

export type ItemRect = { id: string; start: number; size: number };

/**
 * Where the dragged view lands, as the saved view it goes before (null = the
 * end): the first item whose midpoint is past the pointer. `items` are the
 * saved views in order, measured along the axis.
 */
export function dropBeforeAt(
	items: readonly ItemRect[],
	pointer: number,
): string | null {
	for (const item of items) {
		if (pointer < item.start + item.size / 2) return item.id;
	}
	return null;
}

/** Whether dropping `id` before `beforeId` changes the order at all. */
export function isNoopMove(
	order: readonly string[],
	id: string,
	beforeId: string | null,
): boolean {
	const from = order.indexOf(id);
	if (from < 0) return true;
	if (beforeId === id) return true;
	const nextId = order[from + 1] ?? null;
	return beforeId === nextId;
}

/** Target for "Move up"/"Move down" in a view's menu: the `beforeId` to pass to `reorderSavedViews`, or undefined at an edge. */
export function stepTarget(
	order: readonly string[],
	id: string,
	direction: -1 | 1,
): string | null | undefined {
	const at = order.indexOf(id);
	if (at < 0) return undefined;
	if (direction === -1) return at === 0 ? undefined : order[at - 1];
	if (at === order.length - 1) return undefined;
	return order[at + 2] ?? null;
}

type DragState = {
	id: string;
	pointerId: number;
	x: number;
	y: number;
	active: boolean;
};

/**
 * Wires the pointer handlers. Render `itemProps(id)` on each saved-view button
 * (`data-reorder-id` is how drop positions are measured), read `dragId` and
 * `dropBefore` for styling and the drop indicator.
 */
export function useViewReorderDrag({
	axis,
	savedIds,
	onReorder,
}: {
	axis: ReorderAxis;
	savedIds: readonly string[];
	onReorder: (id: string, beforeId: string | null) => void;
}) {
	const drag = useRef<DragState | null>(null);
	const suppressClick = useRef(false);
	const [dragId, setDragId] = useState<string | null>(null);
	const [dropBefore, setDropBefore] = useState<string | null>(null);
	const latest = useRef({ savedIds, onReorder, axis });
	latest.current = { savedIds, onReorder, axis };
	const containerRef = useRef<HTMLElement | null>(null);

	const reset = useCallback(() => {
		drag.current = null;
		setDragId(null);
		setDropBefore(null);
	}, []);

	const measure = useCallback((event: PointerEvent): string | null => {
		const root = containerRef.current;
		if (!root) return null;
		const { axis: currentAxis, savedIds: ids } = latest.current;
		const items: ItemRect[] = [];
		for (const el of root.querySelectorAll<HTMLElement>("[data-reorder-id]")) {
			const id = el.dataset.reorderId;
			if (!id || !ids.includes(id)) continue;
			const r = el.getBoundingClientRect();
			items.push(
				currentAxis === "y"
					? { id, start: r.top, size: r.height }
					: { id, start: r.left, size: r.width },
			);
		}
		return dropBeforeAt(
			items,
			currentAxis === "y" ? event.clientY : event.clientX,
		);
	}, []);

	// Always listening (cheap: each handler returns at once without a press).
	useEffect(() => {
		const onMove = (event: PointerEvent) => {
			const state = drag.current;
			if (!state || event.pointerId !== state.pointerId) return;
			if (!state.active) {
				if (
					!passedDragThreshold(event.clientX - state.x, event.clientY - state.y)
				)
					return;
				state.active = true;
				setDragId(state.id);
			}
			event.preventDefault();
			setDropBefore(measure(event));
		};
		const onUp = (event: PointerEvent) => {
			const state = drag.current;
			if (!state || event.pointerId !== state.pointerId) return;
			if (state.active) {
				suppressClick.current = true;
				const before = measure(event);
				if (!isNoopMove(latest.current.savedIds, state.id, before)) {
					latest.current.onReorder(state.id, before);
				}
			}
			reset();
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || !drag.current) return;
			event.preventDefault();
			event.stopPropagation();
			if (drag.current.active) suppressClick.current = true;
			reset();
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", reset);
		window.addEventListener("keydown", onKey, true);
		return () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", reset);
			window.removeEventListener("keydown", onKey, true);
		};
	}, [measure, reset]);

	const itemProps = (id: string) => ({
		"data-reorder-id": id,
		onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
			if (event.button !== 0) return;
			containerRef.current =
				(event.currentTarget.closest("[data-reorder-root]") as HTMLElement) ??
				event.currentTarget.parentElement;
			suppressClick.current = false;
			drag.current = {
				id,
				pointerId: event.pointerId,
				x: event.clientX,
				y: event.clientY,
				active: false,
			};
		},
		onClickCapture: (event: ReactMouseEvent<HTMLElement>) => {
			if (!suppressClick.current) return;
			suppressClick.current = false;
			event.preventDefault();
			event.stopPropagation();
		},
	});

	return { dragId, dropBefore, itemProps };
}

/**
 * Drop indicator: a 2px ink line before the target saved view, or after the
 * last one when dropping at the end. Empty when not dragging.
 */
export function dropIndicatorClass(
	axis: ReorderAxis,
	id: string,
	savedIds: readonly string[],
	dragId: string | null,
	dropBefore: string | null,
): string {
	if (dragId === null) return "";
	const before = dropBefore === id;
	const after = dropBefore === null && savedIds[savedIds.length - 1] === id;
	if (!before && !after) return "";
	if (axis === "y") {
		return before
			? "before:absolute before:inset-x-1 before:-top-0.5 before:h-0.5 before:rounded-full before:bg-mdly-ink before:content-['']"
			: "before:absolute before:inset-x-1 before:-bottom-0.5 before:h-0.5 before:rounded-full before:bg-mdly-ink before:content-['']";
	}
	return before
		? "before:absolute before:inset-y-0.5 before:-start-1 before:w-0.5 before:rounded-full before:bg-mdly-ink before:content-['']"
		: "before:absolute before:inset-y-0.5 before:-end-1 before:w-0.5 before:rounded-full before:bg-mdly-ink before:content-['']";
}
