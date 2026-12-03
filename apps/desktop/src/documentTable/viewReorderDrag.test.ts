import { describe, expect, it } from "vitest";
import {
	DRAG_THRESHOLD_PX,
	dropBeforeAt,
	dropIndicatorClass,
	isNoopMove,
	passedDragThreshold,
	stepTarget,
} from "./viewReorderDrag";

describe("view reorder drag", () => {
	it("only counts as a drag past the movement threshold", () => {
		expect(passedDragThreshold(0, 0)).toBe(false);
		expect(passedDragThreshold(2, 2)).toBe(false);
		expect(passedDragThreshold(DRAG_THRESHOLD_PX, 0)).toBe(true);
		expect(passedDragThreshold(0, -10)).toBe(true);
	});

	it("drops before the first item whose midpoint is past the pointer", () => {
		const items = [
			{ id: "a", start: 0, size: 32 },
			{ id: "b", start: 40, size: 32 },
			{ id: "c", start: 80, size: 32 },
		];
		expect(dropBeforeAt(items, -5)).toBe("a");
		expect(dropBeforeAt(items, 15)).toBe("a");
		expect(dropBeforeAt(items, 17)).toBe("b");
		expect(dropBeforeAt(items, 97)).toBeNull();
		expect(dropBeforeAt([], 10)).toBeNull();
	});

	it("knows which drops leave the order unchanged", () => {
		const order = ["a", "b", "c"];
		expect(isNoopMove(order, "b", "b")).toBe(true);
		expect(isNoopMove(order, "b", "c")).toBe(true);
		expect(isNoopMove(order, "c", null)).toBe(true);
		expect(isNoopMove(order, "c", "a")).toBe(false);
		expect(isNoopMove(order, "a", null)).toBe(false);
		expect(isNoopMove(order, "x", null)).toBe(true);
	});

	it("steps up and down for the menu, undefined at the edges", () => {
		const order = ["a", "b", "c"];
		expect(stepTarget(order, "a", -1)).toBeUndefined();
		expect(stepTarget(order, "b", -1)).toBe("a");
		expect(stepTarget(order, "a", 1)).toBe("c");
		expect(stepTarget(order, "b", 1)).toBeNull();
		expect(stepTarget(order, "c", 1)).toBeUndefined();
		expect(stepTarget(order, "x", 1)).toBeUndefined();
	});

	it("draws the indicator before the target, or after the last at the end", () => {
		const ids = ["a", "b"];
		expect(dropIndicatorClass("y", "a", ids, null, "a")).toBe("");
		expect(dropIndicatorClass("y", "a", ids, "b", "a")).toContain("-top-0.5");
		expect(dropIndicatorClass("x", "b", ids, "a", null)).toContain("-end-1");
		expect(dropIndicatorClass("x", "a", ids, "b", null)).toBe("");
	});
});
