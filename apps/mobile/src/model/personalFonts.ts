/**
 * The owner's personal Mac fonts on the phone (pure). The value is pulled
 * from the signed-in person's settings and cached on the Keychain session, so
 * it shows offline, and goes with the session on sign-out or account switch.
 * Tests: test/personalFonts.test.ts.
 */
import {
	emptyTheme,
	isNeutralPersonalFonts,
	type PersonalFonts,
	parsePersonalFonts,
	samePersonalChoice,
} from "@mdly/workspace-theme";
import { DEFAULT_FONT_PLAN, personalFontPlan } from "./fonts";
import type { PhoneThemeOverride } from "./workspaceTheme";

/** The override for screens outside a workspace (workspace list, sign-in): personal fonts only. */
export function personalOverrideFrom(
	personal: PersonalFonts | null,
): PhoneThemeOverride | null {
	if (isNeutralPersonalFonts(personal)) return null;
	return {
		theme: emptyTheme(),
		fonts: personalFontPlan(DEFAULT_FONT_PLAN, personal),
	};
}

/**
 * The session with the server's latest value. `raw` is the unvalidated
 * server answer: `null` = nothing stored (clears the cached value), a valid
 * value replaces it, anything else (old server, bad data) keeps what is
 * cached. The same object comes back when nothing changed.
 */
export function applyServerFonts<S extends { fonts?: PersonalFonts }>(
	session: S,
	raw: unknown,
): S {
	if (raw === null) {
		if (session.fonts === undefined) return session;
		const { fonts: _gone, ...rest } = session;
		return rest as S;
	}
	const incoming = parsePersonalFonts(raw);
	if (!incoming) return session;
	const current = session.fonts;
	if (
		current &&
		samePersonalChoice(current, incoming) &&
		current.updatedAt === incoming.updatedAt
	)
		return session;
	return { ...session, fonts: incoming };
}
