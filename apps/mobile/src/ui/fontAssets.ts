import * as Font from "expo-font";
import { useSyncExternalStore } from "react";
import { faceName } from "../model/fonts";

/**
 * Bundled faces (assets/fonts, SIL OFL; see LICENSES.txt there). Latin
 * subsets, two weights per family, ~350 KB on disk in total. They are
 * registered lazily, only for the faces the active theme asks for, so a
 * workspace with no theme loads nothing. A face that fails to load simply
 * never joins `loaded`: text keeps its system fallback (model/fonts.ts).
 */
const FILES: Record<string, number> = {
	[faceName("Inter", 400)]: require("../../assets/fonts/Inter-400.ttf"),
	[faceName("Inter", 600)]: require("../../assets/fonts/Inter-600.ttf"),
	[faceName("Fraunces", 400)]: require("../../assets/fonts/Fraunces-400.ttf"),
	[faceName("Fraunces", 600)]: require("../../assets/fonts/Fraunces-600.ttf"),
	[faceName(
		"Instrument Serif",
		400,
	)]: require("../../assets/fonts/InstrumentSerif-400.ttf"),
	[faceName("Lilex", 400)]: require("../../assets/fonts/Lilex-400.ttf"),
	[faceName("Lilex", 600)]: require("../../assets/fonts/Lilex-600.ttf"),
	[faceName(
		"Geist Mono",
		400,
	)]: require("../../assets/fonts/GeistMono-400.ttf"),
	[faceName(
		"Geist Mono",
		600,
	)]: require("../../assets/fonts/GeistMono-600.ttf"),
};

let loaded: ReadonlySet<string> = new Set();
const pending = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

/** Starts loading the named faces in the background; never throws, never awaited by a screen. */
export function ensureFaces(names: readonly string[]): void {
	for (const name of names) {
		const file = FILES[name];
		if (file === undefined || loaded.has(name) || pending.has(name)) continue;
		pending.set(
			name,
			Font.loadAsync({ [name]: file })
				.then(() => {
					loaded = new Set([...loaded, name]);
					for (const l of listeners) l();
				})
				.catch(() => {
					// Stays on the system fallback; retried next time a theme asks.
				})
				.finally(() => pending.delete(name)),
		);
	}
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Faces that are ready to draw; the set identity changes each time one arrives. */
export function useLoadedFaces(): ReadonlySet<string> {
	return useSyncExternalStore(
		subscribe,
		() => loaded,
		() => loaded,
	);
}
