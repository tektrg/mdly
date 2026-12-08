import { parseMarkdownFrontMatter } from "./frontMatter.js";

/** One note as the phone lists it: metadata always, body only once fetched. */
export type DocMeta = {
	path: string;
	updatedAt: number;
	/** Body byte length when known (metadata listing), else null. */
	size: number | null;
	updatedByName: string | null;
	/** True once the body is in the local cache (readable offline). */
	cached: boolean;
	pinned: boolean;
};

const NOTE_EXT = /\.(md|markdown|mdx)$/i;

/** A listable note: markdown, not a sidecar, not hidden. */
export function isNotePath(path: string): boolean {
	if (!NOTE_EXT.test(path)) return false;
	return !path.split("/").some((part) => part.startsWith("."));
}

export function noteTitle(path: string): string {
	const base = path.split("/").pop() ?? path;
	return base.replace(NOTE_EXT, "") || base;
}

export function noteFolder(path: string): string {
	const i = path.lastIndexOf("/");
	return i === -1 ? "" : path.slice(0, i);
}

/** Recent first; ties by path so the order is stable. Pinned notes lead. */
export function sortDocs(docs: readonly DocMeta[]): DocMeta[] {
	return [...docs].sort(
		(a, b) =>
			Number(b.pinned) - Number(a.pinned) ||
			b.updatedAt - a.updatedAt ||
			a.path.localeCompare(b.path),
	);
}

/**
 * Case- and accent-insensitive search over title and folder; every word of
 * the query must match somewhere. Empty query = everything.
 */
export function searchDocs(docs: readonly DocMeta[], query: string): DocMeta[] {
	const words = fold(query).split(/\s+/).filter(Boolean);
	if (words.length === 0) return [...docs];
	return docs.filter((doc) => {
		const hay = fold(doc.path);
		return words.every((word) => hay.includes(word));
	});
}

function fold(text: string): string {
	return text
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase();
}

/** The doc list screen's rows: notes only, searched, sorted. */
export function visibleDocs(
	docs: readonly DocMeta[],
	query: string,
): DocMeta[] {
	return sortDocs(
		searchDocs(
			docs.filter((d) => isNotePath(d.path)),
			query,
		),
	);
}

export type DocProperty = { key: string; value: string };

export type ReviewStatus = { value: string; tone: "need" | "run" | "park" };

/** How a note body splits for the reader: properties block + markdown body. */
export type DocView = {
	properties: DocProperty[];
	/** `review:` front-matter value, surfaced as a status chip. */
	review: ReviewStatus | null;
	body: string;
	/** Front matter that didn't parse: shown raw so nothing is hidden. */
	invalidFrontMatter: string | null;
};

/**
 * Review tones keep the shared status meanings: needs-you (changes asked),
 * working (in review), parked (approved/done). Unknown values are neutral.
 */
export function reviewTone(value: string): ReviewStatus["tone"] {
	const v = value.trim().toLowerCase();
	if (/(change|reject|block|todo|needs?)/.test(v)) return "need";
	if (/(approv|done|ship|publish|lgtm|accept)/.test(v)) return "park";
	return "run";
}

export function docView(markdown: string): DocView {
	const parsed = parseMarkdownFrontMatter(markdown);
	if (parsed.type === "none")
		return {
			properties: [],
			review: null,
			body: parsed.body,
			invalidFrontMatter: null,
		};
	if (parsed.type === "invalid")
		return {
			properties: [],
			review: null,
			body: parsed.body,
			invalidFrontMatter: parsed.raw,
		};
	const properties: DocProperty[] = parsed.properties.map((p) => ({
		key: p.key,
		value:
			p.type === "unsupported"
				? p.preview
				: p.type === "tags"
					? p.value.join(", ")
					: String(p.value),
	}));
	const reviewProp = properties.find((p) => p.key.toLowerCase() === "review");
	const reviewValue = reviewProp?.value.trim() ?? "";
	return {
		properties: properties.filter((p) => p !== reviewProp),
		review:
			reviewValue !== ""
				? { value: reviewValue, tone: reviewTone(reviewValue) }
				: null,
		body: parsed.body,
		invalidFrontMatter: null,
	};
}
