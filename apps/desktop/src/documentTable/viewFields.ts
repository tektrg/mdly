/**
 * The ONE answer to "which fields, in what order" for board cards, and the one
 * edit "Add property" makes. Table and condensed rows read the view's column
 * order (`getCurrentColumnOrder()` / `resolveColumnOrder` in columnOrder.ts);
 * board cards read `cardFields()`. Surfaces never re-derive either
 * (`cardProperties ?? …` in a component is rejected by
 * scripts/ui-consistency/check.mjs).
 *
 * The user's arrangement is the only arrangement: a board shows the view's
 * property columns on its cards unless the user explicitly gave the board its
 * own list (`cardProperties` set, not null).
 */
import type { PropertyFieldId } from "./properties/propertyFields";

/** Where a board's card fields come from; `own` only when explicitly set. */
export type CardFields =
	| { source: "view"; fields: readonly PropertyFieldId[] }
	| { source: "own"; fields: readonly PropertyFieldId[] };

export function cardFields(
	board: { cardProperties: readonly PropertyFieldId[] | null | undefined },
	propertyColumns: readonly PropertyFieldId[],
): CardFields {
	return board.cardProperties == null
		? { source: "view", fields: propertyColumns }
		: { source: "own", fields: board.cardProperties };
}

/** Toggle one id in a list: removed when present, appended otherwise. */
export function toggleField<T extends string>(
	list: readonly T[],
	id: T,
): T[] {
	return list.includes(id)
		? list.filter((entry) => entry !== id)
		: [...list, id];
}
