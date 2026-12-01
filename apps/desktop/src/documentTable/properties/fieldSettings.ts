/**
 * Field settings: the first, minimal slice of the durable schema planned as
 * phase 4 (`.hubble/schema.json`, see `propertyFields.ts`). Types stay
 * inferred; a setting only adds what inference cannot know:
 *
 * - `options`: fixed values offered first (properties dropdown, filter menu,
 *   board columns — shown even when no card uses them). Values seen on disk
 *   still merge in after them.
 * - `notifyAgent`: a human change to the field appends a `property.changed`
 *   agent-hook event and calls the webhook.
 *
 * File shape (`<workspace>/.hubble/schema.json`, every key optional):
 *
 *   { "version": 1,
 *     "fields": { "review": { "options": ["needs-review", "approved"],
 *                             "notifyAgent": true } } }
 *
 * `review` is built in (the agent review flow): it applies without a file,
 * and a file entry for it overrides the built-in one. `notifyAgent` defaults
 * to true for `review`, false for any other field.
 *
 * Pure: shared by the renderer (options) and the main process (notify).
 */
// Only table-core + desktopApi types, never ./propertyFields (not even as a
// type): the main process imports this file, and propertyFields pulls in the
// renderer's stores.
import {
	type FieldDefinition,
	propertyFieldId,
	type ViewFieldId,
} from "@tektrg/table-core";
import type { ScannedFrontMatterProperty } from "../../desktopApi/types";

type PropertyFieldId = ViewFieldId;
/** Structural `PropertyField` (propertyFields.ts). */
type SettingsField = FieldDefinition & {
	id: PropertyFieldId;
	documentCount: number;
};

export const FIELD_SETTINGS_RELATIVE_PATH = ".hubble/schema.json";

export type FieldSetting = {
	/** Front-matter key as the settings spell it (the field's label when no doc has it). */
	key: string;
	options: string[];
	notifyAgent: boolean;
	/** True when it comes from the workspace file (not only the built-in default). */
	declared: boolean;
};

/** Keyed by property field id (`prop:<lowercased key>`). */
export type FieldSettings = ReadonlyMap<PropertyFieldId, FieldSetting>;

export const REVIEW_FIELD_KEY = "review";
export const REVIEW_OPTIONS = [
	"needs-review",
	"changes-requested",
	"approved",
	"done",
] as const;

/** Keys whose `notifyAgent` defaults to true. */
const NOTIFY_BY_DEFAULT = new Set([propertyFieldId(REVIEW_FIELD_KEY)]);

export const DEFAULT_FIELD_SETTINGS: FieldSettings = new Map([
	[
		propertyFieldId(REVIEW_FIELD_KEY),
		{
			key: REVIEW_FIELD_KEY,
			options: [...REVIEW_OPTIONS],
			notifyAgent: true,
			declared: false,
		},
	],
]);

const MAX_OPTIONS = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeOptions(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const options: string[] = [];
	for (const entry of value) {
		const option =
			typeof entry === "string"
				? entry.trim()
				: typeof entry === "number" || typeof entry === "boolean"
					? String(entry)
					: "";
		if (option === "" || seen.has(option.toLowerCase())) continue;
		seen.add(option.toLowerCase());
		options.push(option);
		if (options.length >= MAX_OPTIONS) break;
	}
	return options;
}

/**
 * The parsed file over the built-in defaults. `text` null (no file) or
 * malformed JSON → the defaults; malformed entries are skipped, never fatal.
 */
export function parseFieldSettings(text: string | null): FieldSettings {
	const settings = new Map(DEFAULT_FIELD_SETTINGS);
	if (text === null) return settings;
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return settings;
	}
	if (!isRecord(parsed) || !isRecord(parsed.fields)) return settings;
	for (const [rawKey, entry] of Object.entries(parsed.fields)) {
		const key = rawKey.trim();
		if (key === "" || key === "__proto__" || !isRecord(entry)) continue;
		const id = propertyFieldId(key);
		settings.set(id, {
			key,
			options: sanitizeOptions(entry.options),
			notifyAgent:
				typeof entry.notifyAgent === "boolean"
					? entry.notifyAgent
					: NOTIFY_BY_DEFAULT.has(id),
			declared: true,
		});
	}
	return settings;
}

/**
 * Inferred fields with the settings' options merged in (settings' options
 * first, in their order, then inferred values not already listed). A field
 * with options reads as a select unless inference found something more
 * specific than text. A field declared in the file but used by no document
 * is added (so a board can group by it before the first card exists); a
 * built-in default never adds a field on its own.
 */
export function applyFieldSettings<F extends SettingsField>(
	fields: readonly F[],
	settings: FieldSettings,
): (F | SettingsField)[] {
	const seen = new Set<PropertyFieldId>();
	const merged: (F | SettingsField)[] = fields.map((field) => {
		seen.add(field.id);
		const setting = settings.get(field.id);
		if (!setting || setting.options.length === 0) return field;
		if (
			field.type !== "text" &&
			field.type !== "select" &&
			field.type !== "multiSelect"
		) {
			return field;
		}
		const lower = new Set(
			setting.options.map((option) => option.toLowerCase()),
		);
		const options = [
			...setting.options,
			...(field.options ?? []).filter(
				(option) => !lower.has(option.toLowerCase()),
			),
		];
		return {
			...field,
			type: field.type === "multiSelect" ? "multiSelect" : "select",
			options,
		};
	});
	for (const [id, setting] of settings) {
		if (seen.has(id) || !setting.declared || setting.options.length === 0)
			continue;
		merged.push({
			id,
			label: setting.key,
			type: "select",
			options: [...setting.options],
			documentCount: 0,
		});
	}
	return merged;
}

/** Options for a front-matter key in the properties panel; undefined = free text. */
export function optionsForKey(
	settings: FieldSettings,
	key: string,
): readonly string[] | undefined {
	const options = settings.get(propertyFieldId(key))?.options;
	return options && options.length > 0 ? options : undefined;
}

export type PropertyChange = {
	/** Front-matter key as written in the note (after the change when present). */
	field: string;
	from: string | null;
	to: string | null;
};

type Properties = Readonly<Record<string, ScannedFrontMatterProperty>>;

function displayValue(property: ScannedFrontMatterProperty | undefined) {
	if (!property) return null;
	const text =
		property.type === "tags"
			? property.value
					.map((tag) => tag.trim())
					.filter(Boolean)
					.join(", ")
			: String(property.value).trim();
	return text === "" ? null : text;
}

function byFieldId(properties: Properties) {
	const map = new Map<
		PropertyFieldId,
		{ key: string; property: ScannedFrontMatterProperty }
	>();
	for (const [key, property] of Object.entries(properties)) {
		const id = propertyFieldId(key);
		if (!map.has(id)) map.set(id, { key, property });
	}
	return map;
}

/**
 * The notify-flagged fields whose value differs between two versions of a
 * note's front matter (set, changed or removed). Empty when nothing a
 * setting flags changed — the common case for an ordinary save.
 */
export function notifyFieldChanges(
	before: Properties,
	after: Properties,
	settings: FieldSettings,
): PropertyChange[] {
	const beforeById = byFieldId(before);
	const afterById = byFieldId(after);
	const changes: PropertyChange[] = [];
	for (const [id, setting] of settings) {
		if (!setting.notifyAgent) continue;
		const previous = beforeById.get(id);
		const next = afterById.get(id);
		const from = displayValue(previous?.property);
		const to = displayValue(next?.property);
		if (from === to) continue;
		changes.push({
			field: next?.key ?? previous?.key ?? setting.key,
			from,
			to,
		});
	}
	return changes;
}
