import type { NavEntryId } from "../documentTable/navHiddenViews";

/**
 * Command-bar view switching: every view the left view bar offers, as one
 * flat, searchable list. Pure so the candidates and their order are tested
 * without React; selection goes through the view bar's own actions.
 */
export type ViewChoiceTarget =
	| { kind: "builtin"; view: NavEntryId }
	| { kind: "saved"; id: string; name: string; icon?: string }
	| { kind: "plugin"; pluginId: string; screenId: string };

export type ViewChoice = {
	/** Unique across sources: built-in id, `saved:<id>`, `plugin:<plugin>/<screen>`. */
	key: string;
	label: string;
	/** Muted kind/source text; also what tells same-named views apart. */
	detail: string;
	current: boolean;
	hidden: boolean;
	target: ViewChoiceTarget;
};

export type ViewChoiceSources = {
	builtIns: readonly { view: NavEntryId; label: string }[];
	hidden: readonly string[];
	saved: readonly { id: string; name: string; icon?: string }[];
	plugins: readonly {
		pluginId: string;
		pluginName: string;
		screenId: string;
		title: string;
	}[];
	/** The key of the view now showing (see `ViewChoice.key`), or null. */
	activeKey: string | null;
};

export function pluginViewKey(pluginId: string, screenId: string) {
	return `plugin:${pluginId}/${screenId}`;
}

/**
 * Candidates in the view bar's order (built-ins, saved views, plugin screens),
 * filtered with the same case-insensitive substring match on name or detail
 * the workspace entries use. Hidden built-ins stay: picking one restores it,
 * as clicking it in the view bar does.
 */
export function buildViewChoices({
	builtIns,
	hidden,
	saved,
	plugins,
	activeKey,
	query,
	limit = 20,
}: ViewChoiceSources & { query: string; limit?: number }): ViewChoice[] {
	const all: Omit<ViewChoice, "current">[] = [
		...builtIns.map(({ view, label }) => {
			const isHidden = view !== "recent" && hidden.includes(view);
			return {
				key: view,
				label,
				// `recent` is the unsaved "All documents" view; say so for search.
				detail: isHidden
					? "Built-in view · Hidden"
					: view === "recent"
						? "Built-in view · All documents"
						: "Built-in view",
				hidden: isHidden,
				target: { kind: "builtin", view } as const,
			};
		}),
		...saved.map((view) => ({
			key: `saved:${view.id}`,
			label: view.name,
			detail: "Saved view",
			hidden: false,
			target: {
				kind: "saved",
				id: view.id,
				name: view.name,
				...(view.icon ? { icon: view.icon } : {}),
			} as const,
		})),
		...plugins.map((screen) => ({
			key: pluginViewKey(screen.pluginId, screen.screenId),
			label: screen.title,
			detail: `Plugin · ${screen.pluginName}`,
			hidden: false,
			target: {
				kind: "plugin",
				pluginId: screen.pluginId,
				screenId: screen.screenId,
			} as const,
		})),
	];
	const normalizedQuery = query.trim().toLocaleLowerCase();
	const seen = new Set<string>();
	const choices: ViewChoice[] = [];
	for (const choice of all) {
		if (choices.length >= Math.max(0, limit)) break;
		if (seen.has(choice.key)) continue;
		seen.add(choice.key);
		if (
			normalizedQuery &&
			!choice.label.toLocaleLowerCase().includes(normalizedQuery) &&
			!choice.detail.toLocaleLowerCase().includes(normalizedQuery)
		) {
			continue;
		}
		choices.push({ ...choice, current: choice.key === activeKey });
	}
	return choices;
}
