/**
 * Per-person settings (GET/PUT /api/me/settings): the owner's personal Mac
 * font choices, kept per signed-in user so their phone can show them while
 * teammates never see them (nothing here touches a workspace file).
 *
 * The shape mirrors `parsePersonalFonts` in @mdly/workspace-theme (the
 * clients' copy); the Worker keeps its own so it needs no extra dependency.
 * Keep the two in step.
 */

/** A settings body bigger than this is refused (the real payload is ~100 bytes). */
export const MAX_USER_SETTINGS_BYTES = 1024;
const MAX_EDITOR_FONT_LENGTH = 120;
/** Tolerated Mac clock lead; a stamp further ahead is clamped, so one wrong clock can't pin the value forever. */
export const MAX_CLOCK_LEAD_MS = 5 * 60 * 1000;
const HEADING_FONT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export type UserSettings = {
	/** `"system"` or any font family name from the Mac. */
	editorFont: string;
	/** A heading-font id from the Mac's list (`default`, `fraunces`, …). */
	headingFont: string;
	/** Epoch ms of the person's last change; the newest wins. */
	updatedAt: number;
};

function hasControlCharacter(value: string): boolean {
	for (const character of value) {
		const codePoint = character.codePointAt(0) ?? 0;
		if (codePoint <= 31 || codePoint === 127) return true;
	}
	return false;
}

/** Strict parse: wrong types, empty/oversized/control-character values → null. Unknown keys are dropped. */
export function parseUserSettings(input: unknown): UserSettings | null {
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

/** Last writer wins by `updatedAt`; a tie keeps what is stored (so retries are idempotent). */
export function incomingWins(
	stored: UserSettings | null,
	incoming: UserSettings,
): boolean {
	return stored === null || incoming.updatedAt > stored.updatedAt;
}
