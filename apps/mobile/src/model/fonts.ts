/**
 * Font plan for the phone (pure): which face a text role uses, and the
 * system fallback while a bundled face loads or if it fails. The theme's
 * font names come from the shared fixed list (@mdly/workspace-theme); the
 * bundled files live in assets/fonts (see ui/fontAssets.ts).
 */
import {
	type PersonalFonts,
	SYSTEM_EDITOR_FONT,
	type ThemeFontKey,
} from "@mdly/workspace-theme";

export type FontRole = "body" | "heading" | "code";

/** Bundled families and the weights shipped for each (static Latin subsets). */
export const BUNDLED_FACES = {
	Inter: [400, 600],
	Fraunces: [400, 600],
	"Instrument Serif": [400],
	Lilex: [400, 600],
	"Geist Mono": [400, 600],
} as const;
export type BundledFamily = keyof typeof BUNDLED_FACES;

/** What shows while a bundled face is not loaded (or failed to load). */
const BUNDLED_FALLBACK: Record<BundledFamily, string | undefined> = {
	Inter: undefined, // SF, the iOS system face
	Fraunces: "ui-serif",
	"Instrument Serif": "ui-serif",
	Lilex: "ui-monospace",
	"Geist Mono": "ui-monospace",
};

/** The theme's `system*`/`Georgia` names on iOS (undefined = default system face). */
const SYSTEM_FAMILY: Record<string, string | undefined> = {
	system: undefined,
	"system-serif": "ui-serif",
	"system-rounded": "ui-rounded",
	"system-mono": "ui-monospace",
	Georgia: "Georgia",
};

export type FontChoice =
	| { kind: "bundled"; family: BundledFamily }
	/** `weights`: the weights a named iOS family ships; a request snaps to one of them. */
	| {
			kind: "system";
			family: string | undefined;
			weights?: readonly number[];
	  };

export type FontPlan = Record<FontRole, FontChoice>;

/** Today's phone look: system text everywhere, Menlo for code. */
export const DEFAULT_FONT_PLAN: FontPlan = {
	body: { kind: "system", family: undefined },
	heading: { kind: "system", family: undefined },
	code: { kind: "system", family: "Menlo" },
};

const ROLE_KEY: Record<FontRole, ThemeFontKey> = {
	body: "font.body",
	heading: "font.heading",
	code: "font.code",
};

function choiceFor(name: string | undefined): FontChoice | null {
	if (name === undefined) return null;
	if (Object.hasOwn(BUNDLED_FACES, name))
		return { kind: "bundled", family: name as BundledFamily };
	if (Object.hasOwn(SYSTEM_FAMILY, name))
		return { kind: "system", family: SYSTEM_FAMILY[name] };
	return null;
}

/** The validated theme's `fonts` → a plan; any role it does not set keeps today's default. */
export function fontPlanFor(
	fonts: Partial<Record<ThemeFontKey, string>>,
): FontPlan {
	const plan: FontPlan = { ...DEFAULT_FONT_PLAN };
	for (const role of Object.keys(ROLE_KEY) as FontRole[]) {
		const choice = choiceFor(fonts[ROLE_KEY[role]]);
		if (choice) plan[role] = choice;
	}
	return plan;
}

/** Registered name of one bundled face (the key given to expo-font). */
export function faceName(family: BundledFamily, weight: number): string {
	return `mdly-${family.replace(/ /g, "")}-${weight}`;
}

/** Every face a plan needs loaded (regular and bold of each bundled role). */
export function facesToLoad(plan: FontPlan): string[] {
	const names = new Set<string>();
	for (const role of Object.keys(plan) as FontRole[]) {
		const choice = plan[role];
		if (choice.kind !== "bundled") continue;
		for (const w of BUNDLED_FACES[choice.family])
			names.add(faceName(choice.family, w));
	}
	return [...names];
}

/**
 * Families iOS ships with, by the name the Mac shows, and the weights each
 * has. From Apple's iOS font list (iosfonts.com / Apple's "Fonts Included
 * with iOS"); not probed on a device. RN picks the face from family +
 * fontWeight, so a name outside this list is never passed to it: it would
 * silently render in the default face with the wrong weight.
 */
export const IOS_FONT_FAMILIES: Record<string, readonly number[]> = {
	"American Typewriter": [300, 400, 700],
	Arial: [400, 700],
	Avenir: [300, 400, 500, 800, 900],
	"Avenir Next": [100, 400, 500, 600, 700, 800],
	"Avenir Next Condensed": [100, 400, 500, 600, 700, 800],
	Baskerville: [400, 600, 700],
	"Bodoni 72": [400, 700],
	Charter: [400, 700, 900],
	"Chalkboard SE": [300, 400, 700],
	Cochin: [400, 700],
	Copperplate: [300, 400, 700],
	Courier: [400, 700],
	"Courier New": [400, 700],
	Didot: [400, 700],
	Futura: [500, 700],
	Georgia: [400, 700],
	"Gill Sans": [300, 400, 600, 700],
	Helvetica: [300, 400, 700],
	"Helvetica Neue": [100, 200, 300, 400, 500, 700],
	"Hoefler Text": [400, 700, 900],
	"Iowan Old Style": [400, 700, 900],
	"Marker Felt": [400],
	Menlo: [400, 700],
	Noteworthy: [300, 700],
	Optima: [400, 500, 700, 800],
	Palatino: [400, 700],
	Superclarendon: [300, 400, 700, 900],
	Thonburi: [300, 400, 700],
	"Times New Roman": [400, 700],
	"Trebuchet MS": [400, 700],
	Verdana: [400, 700],
};

/** Mac family names that are Apple's own faces, which iOS has as design families. */
const APPLE_DESIGN_FAMILY: Record<string, string | undefined> = {
	"sf pro": undefined,
	"sf pro text": undefined,
	"sf pro display": undefined,
	"san francisco": undefined,
	"system-ui": undefined,
	"sf pro rounded": "ui-rounded",
	"new york": "ui-serif",
	"sf mono": "ui-monospace",
	"sf compact": undefined,
};

const SYSTEM_DEFAULT: FontChoice = { kind: "system", family: undefined };

/** Mac family aliases for an iOS built-in. */
const IOS_ALIAS: Record<string, string> = { times: "Times New Roman" };

const BY_LOWERCASE = new Map<string, string>([
	...Object.keys(BUNDLED_FACES).map((n) => [n.toLowerCase(), n] as const),
	...Object.keys(IOS_FONT_FAMILIES).map((n) => [n.toLowerCase(), n] as const),
]);

/**
 * One font family name from the Mac (any installed family) → a face the
 * phone can draw: a bundled file, an iOS built-in by name, or the system
 * font. Never throws; a Mac-only font is the system font.
 */
export function macFamilyChoice(name: string): FontChoice {
	const key = name.trim().toLowerCase();
	if (Object.hasOwn(APPLE_DESIGN_FAMILY, key))
		return { kind: "system", family: APPLE_DESIGN_FAMILY[key] };
	const canonical = Object.hasOwn(IOS_ALIAS, key)
		? IOS_ALIAS[key]
		: BY_LOWERCASE.get(key);
	if (canonical === undefined) return SYSTEM_DEFAULT;
	if (Object.hasOwn(BUNDLED_FACES, canonical))
		return { kind: "bundled", family: canonical as BundledFamily };
	return {
		kind: "system",
		family: canonical,
		weights: IOS_FONT_FAMILIES[canonical],
	};
}

/** The Mac's heading-font ids (apps/desktop HEADING_FONT_OPTIONS) on the phone. */
function macHeadingChoice(id: string): FontChoice | null {
	switch (id) {
		case "default":
			return null;
		case "fraunces":
			return { kind: "bundled", family: "Fraunces" };
		case "instrument-serif":
			return { kind: "bundled", family: "Instrument Serif" };
		case "system-serif":
			return { kind: "system", family: "ui-serif" };
		default:
			return SYSTEM_DEFAULT;
	}
}

/**
 * The owner's personal Mac choices laid over a plan (precedence: personal >
 * workspace theme > defaults). The editor font replaces the body role (notes
 * and the UI around them), the heading font the heading role; code is never
 * touched. "system" / "default" mean no personal choice.
 */
export function personalFontPlan(
	plan: FontPlan,
	personal: PersonalFonts | null,
): FontPlan {
	if (!personal) return plan;
	const next = { ...plan };
	if (personal.editorFont !== SYSTEM_EDITOR_FONT)
		next.body = macFamilyChoice(personal.editorFont);
	const heading = macHeadingChoice(personal.headingFont);
	if (heading) next.heading = heading;
	return next;
}

/** The weight in `available` nearest to `weight` (a tie goes to the heavier). */
function snapWeight(available: readonly number[], weight: number): number {
	let best = available[0] ?? weight;
	for (const w of available)
		if (
			Math.abs(w - weight) < Math.abs(best - weight) ||
			(Math.abs(w - weight) === Math.abs(best - weight) && w > best)
		)
			best = w;
	return best;
}

/** Numeric weight from a RN `fontWeight` value (default regular). */
export function weightOf(value: string | number | undefined): number {
	if (value === undefined || value === "normal") return 400;
	if (value === "bold") return 700;
	const n = typeof value === "number" ? value : Number.parseInt(value, 10);
	return Number.isFinite(n) ? n : 400;
}

export type ResolvedFont = {
	fontFamily?: string;
	/** Undefined when the face already carries its weight (never fake-bold a bundled face). */
	fontWeight?: string;
};

/**
 * The style props for one role at one weight. A bundled face is used only
 * once loaded; until then (or if it never loads) the system fallback keeps
 * the screen readable, with the weight applied the normal way.
 */
export function resolveFont(
	plan: FontPlan,
	role: FontRole,
	weight: number,
	loaded: ReadonlySet<string>,
): ResolvedFont {
	const choice = plan[role];
	if (choice.kind === "system") {
		const w = choice.weights ? snapWeight(choice.weights, weight) : weight;
		return {
			fontFamily: choice.family,
			fontWeight: w === 400 ? undefined : String(w),
		};
	}
	const asWeight = weight === 400 ? undefined : String(weight);
	const shipped: readonly number[] = BUNDLED_FACES[choice.family];
	const bold = weight >= 600 && shipped.includes(600) ? 600 : 400;
	const name = faceName(choice.family, bold);
	if (loaded.has(name)) {
		// Medium (500) shows as regular; heavy with no heavy face (Instrument
		// Serif) shows as regular: weight is carried by the face, never faked.
		return { fontFamily: name };
	}
	return {
		fontFamily: BUNDLED_FALLBACK[choice.family],
		fontWeight: asWeight,
	};
}
