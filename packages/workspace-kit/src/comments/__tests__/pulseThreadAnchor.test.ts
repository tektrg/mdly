// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { revealAndPulseThreadAnchor } from "../pulseThreadAnchor";

function setup(top: number) {
	document.body.innerHTML = `
		<div id="viewport"><div id="pm">
			<span data-thread-id="t1">a</span><span data-thread-id="t1">b</span>
			<span data-thread-id="t2">c</span>
		</div></div>`;
	const viewport = document.getElementById("viewport") as HTMLElement;
	const root = document.getElementById("pm") as HTMLElement;
	viewport.getBoundingClientRect = () => ({ top: 0, bottom: 500 }) as DOMRect;
	const animate = vi.fn();
	const scroll = vi.fn();
	for (const el of root.querySelectorAll<HTMLElement>("[data-thread-id]")) {
		el.animate = animate;
		el.scrollIntoView = scroll;
		el.getBoundingClientRect = () => ({ top, bottom: top + 20 }) as DOMRect;
	}
	return { viewport, root, animate, scroll };
}

describe("revealAndPulseThreadAnchor", () => {
	afterEach(() => {
		document.body.innerHTML = "";
	});

	it("pulses every highlight piece of the thread twice in ~700ms, no scroll when on screen", () => {
		const { viewport, root, animate, scroll } = setup(100);
		expect(revealAndPulseThreadAnchor(root, viewport, "t1", false)).toBe(true);
		expect(animate).toHaveBeenCalledTimes(2);
		const [, timing] = animate.mock.calls[0];
		expect(timing.iterations).toBe(2);
		expect(timing.duration * timing.iterations).toBeGreaterThanOrEqual(600);
		expect(timing.duration * timing.iterations).toBeLessThanOrEqual(800);
		expect(scroll).not.toHaveBeenCalled();
	});

	it("scrolls the anchor into view when it is off screen", () => {
		const { viewport, root, scroll } = setup(900);
		revealAndPulseThreadAnchor(root, viewport, "t2", false);
		expect(scroll).toHaveBeenCalledWith({
			block: "center",
			behavior: "smooth",
		});
	});

	it("reduced motion: one static emphasis, no repeating pulse, instant scroll", () => {
		const { viewport, root, animate, scroll } = setup(900);
		revealAndPulseThreadAnchor(root, viewport, "t2", true);
		const [frames, timing] = animate.mock.calls[0];
		expect(timing.iterations).toBe(1);
		expect(frames[0].backgroundColor).toBe(frames[1].backgroundColor);
		expect(scroll).toHaveBeenCalledWith({ block: "center", behavior: "auto" });
	});

	it("returns false when the anchor is missing", () => {
		const { viewport, root } = setup(0);
		expect(revealAndPulseThreadAnchor(root, viewport, "nope", false)).toBe(
			false,
		);
	});
});
