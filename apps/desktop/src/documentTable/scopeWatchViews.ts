import {
	applyDocumentTableView,
	createDefaultDocumentTableView,
	type DocumentTableRow,
} from "./documentTableView";
import type { SavedDocumentView } from "./properties/documentViews";
import type { PropertyField } from "./properties/propertyFields";

export type PublishedScopeView = { id: string; name: string; paths?: string[] };

/**
 * What the app publishes for agent scope watches: every saved view's id +
 * name, and for watched views the docs its filter matches now. Uses the same
 * view evaluation as the list (`applyDocumentTableView`), never a copy; a
 * saved view's filter is its `filters`, independent of the session's search.
 */
export function publishedScopeViews(
	saved: readonly SavedDocumentView[],
	watched: ReadonlySet<string>,
	rows: DocumentTableRow[],
	fields: readonly PropertyField[],
): PublishedScopeView[] {
	const base = createDefaultDocumentTableView();
	return saved.map((view) => {
		if (!watched.has(view.id)) return { id: view.id, name: view.name };
		const matched = applyDocumentTableView(
			rows,
			{
				...base,
				sort: view.sort,
				propertyFilters: view.filters,
				propertyGroupBy: view.groupBy,
			},
			null,
			fields,
		);
		return {
			id: view.id,
			name: view.name,
			paths: matched.map((row) => row.path).sort(),
		};
	});
}
