/**
 * "Open in a new tab" intent, captured once for every surface.
 *
 * Every open-door in the app (table/list rows, board cards, calendar, Inbox,
 * command palette, wiki links, plugin rows…) ends in `loadPath`. Rather than
 * thread a modifier flag through ~20 call sites, a capture-phase listener
 * records the modifiers of the click / Enter that started the open, and
 * `loadPath` takes it: ⌘ = new background tab, ⌘⇧ = new focused tab. An
 * explicit intent (context menu "Open in New Tab", ⌘T picker) is set with
 * `setOpenIntent`. Consumed by the first open; a stale one expires.
 */
export type OpenIntent = "background" | "focused";

const GESTURE_TTL_MS = 600;
/** ⌘T: the palette stays open while the user types a query. */
const EXPLICIT_TTL_MS = 120_000;

let current: { intent: OpenIntent; at: number; ttl: number } | null = null;

export function intentFromModifiers(event: {
	metaKey: boolean;
	ctrlKey?: boolean;
	shiftKey: boolean;
	altKey?: boolean;
}): OpenIntent | null {
	if (!event.metaKey || event.altKey) return null;
	return event.shiftKey ? "focused" : "background";
}

export function setOpenIntent(
	intent: OpenIntent | null,
	now = Date.now(),
	ttl = EXPLICIT_TTL_MS,
) {
	current = intent ? { intent, at: now, ttl } : null;
}

export function takeOpenIntent(now = Date.now()): OpenIntent | null {
	const taken = current;
	current = null;
	if (!taken || now - taken.at > taken.ttl) return null;
	return taken.intent;
}

export function recordGesture(
	event: {
		metaKey: boolean;
		shiftKey: boolean;
		altKey?: boolean;
		ctrlKey?: boolean;
	},
	now = Date.now(),
) {
	const intent = intentFromModifiers(event);
	// A plain click clears a leftover gesture intent but never an explicit one.
	if (intent) setOpenIntent(intent, now, GESTURE_TTL_MS);
	else if (current && current.ttl === GESTURE_TTL_MS) current = null;
}

let installed = false;
/** Installs the capture listeners once per window. */
export function installOpenIntentCapture(target: Window = window) {
	if (installed) return;
	installed = true;
	const onPointer = (event: MouseEvent) => {
		if (event.button === 0) recordGesture(event);
	};
	const onKey = (event: KeyboardEvent) => {
		if (event.key === "Enter") recordGesture(event);
	};
	target.addEventListener("mousedown", onPointer, true);
	target.addEventListener("click", onPointer, true);
	target.addEventListener("dblclick", onPointer, true);
	target.addEventListener("keydown", onKey, true);
}
