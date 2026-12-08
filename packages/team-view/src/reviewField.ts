/**
 * Pure front-matter field edits for the phone's review control: read one
 * field, rewrite ONLY that field (every other byte of the note stays put, so
 * the Mac's diff/history sees a one-line change), re-apply after a write
 * conflict, and read the allowed values from `.hubble/schema.json`.
 */
import { isMap, isScalar, parseDocument, type Scalar } from "yaml";
import { parseMarkdownFrontMatter } from "./frontMatter.js";

export const REVIEW_FIELD_KEY = "review";

/** Built-in review values; mirrors `REVIEW_OPTIONS` in the desktop's fieldSettings.ts. */
export const DEFAULT_REVIEW_OPTIONS: readonly string[] = [
	"needs-review",
	"changes-requested",
	"approved",
	"done",
];

const MAX_OPTIONS = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Options for a field from the workspace's `.hubble/schema.json` text
 * (`{"fields": {"review": {"options": [...]}}}`), same sanitising as the
 * desktop (trim, case-insensitive de-dupe, cap 50). Missing/bad file or no
 * options → the built-in review values.
 */
export function fieldOptions(
	schemaText: string | null,
	key: string = REVIEW_FIELD_KEY,
): string[] {
	const fallback =
		key.toLowerCase() === REVIEW_FIELD_KEY ? [...DEFAULT_REVIEW_OPTIONS] : [];
	if (schemaText === null) return fallback;
	let parsed: unknown;
	try {
		parsed = JSON.parse(schemaText);
	} catch {
		return fallback;
	}
	if (!isRecord(parsed) || !isRecord(parsed.fields)) return fallback;
	const entry = Object.entries(parsed.fields).find(
		([k]) => k.trim().toLowerCase() === key.toLowerCase(),
	)?.[1];
	if (!isRecord(entry) || !Array.isArray(entry.options)) return fallback;
	const seen = new Set<string>();
	const options: string[] = [];
	for (const raw of entry.options) {
		const option =
			typeof raw === "string"
				? raw.trim()
				: typeof raw === "number" || typeof raw === "boolean"
					? String(raw)
					: "";
		if (option === "" || seen.has(option.toLowerCase())) continue;
		seen.add(option.toLowerCase());
		options.push(option);
		if (options.length >= MAX_OPTIONS) break;
	}
	return options.length > 0 ? options : fallback;
}

/** A field's value as text (case-insensitive key); null when absent, empty or front matter is invalid. */
export function readFieldValue(markdown: string, key: string): string | null {
	const parsed = parseMarkdownFrontMatter(markdown);
	if (parsed.type !== "valid") return null;
	const prop = parsed.properties.find(
		(p) => p.key.toLowerCase() === key.toLowerCase(),
	);
	if (!prop) return null;
	const value =
		prop.type === "unsupported"
			? prop.preview
			: prop.type === "tags"
				? prop.value.join(", ")
				: String(prop.value);
	return value.trim() === "" ? null : value.trim();
}

const OPEN_FENCE = /^(?:﻿)?---[ \t]*(\r?\n)/;
const CLOSE_FENCE = /(^|\r?\n)---[ \t]*(?:\r?\n|$)/;

function yamlScalar(value: string): string {
	return /^[A-Za-z0-9][A-Za-z0-9 _./-]*$/.test(value) &&
		!/^(true|false|null|yes|no|on|off|~)$/i.test(value) &&
		!/^[0-9.+-]+$/.test(value)
		? value
		: JSON.stringify(value);
}

/**
 * The note with `key: value` set, touching only that field's value (or
 * appending one line, or creating a front-matter block). Null when the
 * front matter is not valid YAML: never rewrite what we can't parse.
 */
export function setFrontMatterField(
	markdown: string,
	key: string,
	value: string,
): string | null {
	const scalar = yamlScalar(value);
	const open = OPEN_FENCE.exec(markdown);
	if (!open) {
		if (/^(?:﻿)?---[ \t]*$/.test(markdown)) return null;
		return `---\n${key}: ${scalar}\n---\n${markdown}`;
	}
	const eol = open[1] ?? "\n";
	const rawStart = open[0].length;
	const rest = markdown.slice(rawStart);
	const close = CLOSE_FENCE.exec(rest);
	if (!close || close.index === undefined) return null;
	const raw = rest.slice(0, close.index);
	if (parseMarkdownFrontMatter(markdown).type !== "valid" && raw.trim() !== "")
		return null;

	const doc = parseDocument(raw, { keepSourceTokens: true, uniqueKeys: true });
	if (doc.errors.length > 0) return null;
	let nextRaw: string;
	if (raw.trim() === "") {
		nextRaw = `${key}: ${scalar}`;
	} else {
		if (!isMap(doc.contents)) return null;
		const pair = doc.contents.items.find(
			(p) =>
				isScalar(p.key) &&
				String((p.key as Scalar).value).toLowerCase() === key.toLowerCase(),
		);
		if (!pair) {
			nextRaw = `${raw}${eol}${key}: ${scalar}`;
		} else if (
			(pair.value === null || isScalar(pair.value)) &&
			isScalar(pair.key) &&
			pair.key.range
		) {
			const range = (pair.value as Scalar | null)?.range;
			if (range && range[1] > range[0]) {
				nextRaw = `${raw.slice(0, range[0])}${scalar}${raw.slice(range[1])}`;
			} else {
				// `review:` with no value: insert right after the key's colon.
				const colon = raw.indexOf(":", pair.key.range[1]);
				if (colon < 0) return null;
				nextRaw = `${raw.slice(0, colon + 1)} ${scalar}${raw.slice(colon + 1).replace(/^[ \t]+/, "")}`;
			}
		} else {
			// A list/map value: rewrite through the YAML model (rare for review).
			pair.value = doc.createNode(value) as never;
			nextRaw = doc.toString().replace(/\n$/, "");
		}
	}
	// An empty block's closing fence matched without its leading newline.
	if (close[1] === "") nextRaw += eol;
	return `${markdown.slice(0, rawStart)}${nextRaw}${rest.slice(close.index)}`;
}

export type ReapplyResult =
	| { kind: "apply"; text: string }
	| { kind: "already" }
	| { kind: "conflict"; theirValue: string | null };

/**
 * After a write conflict: the note changed on the server. If the field
 * still has the value our change was based on, re-apply our single-field
 * change on top of their version; if they already set our value, nothing
 * to do; otherwise someone else changed the field too — a real conflict,
 * shown to the person with their value.
 */
export function reapplyFieldChange(input: {
	theirs: string;
	key: string;
	baseValue: string | null;
	ourValue: string;
}): ReapplyResult {
	const theirValue = readFieldValue(input.theirs, input.key);
	if (theirValue === input.ourValue) return { kind: "already" };
	if (theirValue !== input.baseValue) return { kind: "conflict", theirValue };
	const text = setFrontMatterField(input.theirs, input.key, input.ourValue);
	return text === null
		? { kind: "conflict", theirValue }
		: { kind: "apply", text };
}
