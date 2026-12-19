/**
 * The owner's PERSONAL font choices (Mac Appearance: "Editor font" and
 * "Heading font"), synced per signed-in person so their phone can show them.
 * Not part of the workspace theme: `.hubble/theme.json` is shared with
 * teammates, this never is. Pure: validation and last-writer-wins only.
 *
 * The Worker keeps a mirror of `parsePersonalFonts`
 * (apps/www/worker/identity/userSettings.ts); keep the two in step.
 */

/** The editor-font value meaning "no personal choice". */
export const SYSTEM_EDITOR_FONT = "system";
/** The heading-font id meaning "no personal choice". */
export const DEFAULT_HEADING_FONT_ID = "default";

export const MAX_EDITOR_FONT_LENGTH = 120;
const HEADING_FONT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export interface PersonalFonts {
	/** `"system"` or a font family name installed on the Mac. */
	editorFont: string;
	/** A heading-font id from the Mac's list (`default`, `fraunces`, …). */
	headingFont: string;
	/** Epoch ms of the last change; the newest wins across Macs. */
	updatedAt: number;
}

function hasControlCharacter(value: string): boolean {
	for (const character of value) {
		const codePoint = character.codePointAt(0) ?? 0;
		if (codePoint <= 31 || codePoint === 127) return true;
	}
	return false;
}

/** Strict parse of one value from the Mac or the server; anything off → null (never throws). */
export function parsePersonalFonts(input: unknown): PersonalFonts | null {
	if (typeof input !== "object" || input === null || Array.isArray(input))
		return null;
	const raw = input as Record<string, unknown>;
	if (typeof raw.editorFont !== "string") return null;
	const editorFont = raw.editorFont.trim();
	if (
		editorFont.length === 0 ||
		editorFont.length > MAX_EDITOR_FONT_LENGTH ||
		hasControlCharacter(editorFont)
	)
		return null;
	if (
		typeof raw.headingFont !== "string" ||
		!HEADING_FONT_ID.test(raw.headingFont)
	)
		return null;
	if (
		typeof raw.updatedAt !== "number" ||
		!Number.isSafeInteger(raw.updatedAt) ||
		raw.updatedAt < 0
	)
		return null;
	return {
		editorFont,
		headingFont: raw.headingFont,
		updatedAt: raw.updatedAt,
	};
}

/** True when the value changes nothing (system editor font, default heading). */
export function isNeutralPersonalFonts(fonts: PersonalFonts | null): boolean {
	return (
		fonts === null ||
		(fonts.editorFont === SYSTEM_EDITOR_FONT &&
			fonts.headingFont === DEFAULT_HEADING_FONT_ID)
	);
}

/** Last writer wins; a tie keeps `current`. */
export function newerPersonalFonts(
	current: PersonalFonts | null,
	incoming: PersonalFonts | null,
): PersonalFonts | null {
	if (!incoming) return current;
	if (!current) return incoming;
	return incoming.updatedAt > current.updatedAt ? incoming : current;
}

/** Same choices (ignoring the stamp)? */
export function samePersonalChoice(
	a: Pick<PersonalFonts, "editorFont" | "headingFont">,
	b: Pick<PersonalFonts, "editorFont" | "headingFont">,
): boolean {
	return a.editorFont === b.editorFont && a.headingFont === b.headingFont;
}
