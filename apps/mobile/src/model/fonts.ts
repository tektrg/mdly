/**
 * Font plan for the phone (pure): which face a text role uses, and the
 * system fallback while a bundled face loads or if it fails. The theme's
 * font names come from the shared fixed list (@mdly/workspace-theme); the
 * bundled files live in assets/fonts (see ui/fontAssets.ts).
 */
import type { ThemeFontKey } from "@mdly/workspace-theme";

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
	| { kind: "system"; family: string | undefined };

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
	const asWeight = weight === 400 ? undefined : String(weight);
	if (choice.kind === "system")
		return { fontFamily: choice.family, fontWeight: asWeight };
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
