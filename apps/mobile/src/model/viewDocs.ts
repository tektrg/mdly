import type { ViewDoc } from "@mdly/saved-views";
import { isNotePath, parseMarkdownFrontMatter } from "@mdly/team-view";

type Value = string | number | boolean | string[];

/**
 * A note's front matter as view values (stored per note, kept after its
 * body is evicted, so views work offline). Unsupported values are skipped;
 * no/invalid front matter = known and empty.
 */
export function frontMatterProps(markdown: string): Record<string, Value> {
	const parsed = parseMarkdownFrontMatter(markdown);
	if (parsed.type !== "valid") return {};
	const out: Record<string, Value> = {};
	for (const p of parsed.properties)
		if (p.type !== "unsupported") out[p.key] = p.value;
	return out;
}

/** Cache rows → view input. `props` null = this note's front matter never reached the phone. */
export function toViewDocs(
	rows: readonly { path: string; updatedAt: number; props: string | null }[],
): ViewDoc[] {
	const docs: ViewDoc[] = [];
	for (const r of rows) {
		if (!isNotePath(r.path)) continue;
		let properties: ViewDoc["properties"] = null;
		if (r.props != null) {
			try {
				properties = JSON.parse(r.props);
			} catch {
				properties = null;
			}
		}
		docs.push({ path: r.path, modified: r.updatedAt, properties });
	}
	return docs;
}

/** Notes whose front matter is missing or older than the file: fetch these for views, newest first. */
export function propsToFill(
	rows: readonly {
		path: string;
		updatedAt: number;
		contentHash: string;
		props: string | null;
		propsHash: string | null;
	}[],
): string[] {
	return rows
		.filter(
			(r) =>
				isNotePath(r.path) &&
				(r.props === null || r.propsHash !== r.contentHash),
		)
		.sort((a, b) => b.updatedAt - a.updatedAt)
		.map((r) => r.path);
}
