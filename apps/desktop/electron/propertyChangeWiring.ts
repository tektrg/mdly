/**
 * Main-process half of the review flow: after a human write of a note, diff
 * the front matter and tell the agent about changes to notify-flagged fields
 * (`fieldSettings.ts`). Human writes are: the renderer's save, a
 * board/calendar compare-and-swap write, and a teammate's change pulled by
 * cloud sync that the server attributed to a signed-in person (mdly Mobile
 * review). Agent tools on this Mac write files directly, never through these
 * paths, and their pushes never come back as pulls, so they never notify.
 * Never throws: a failure here must not fail the save.
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
	FIELD_SETTINGS_RELATIVE_PATH,
	type FieldSettings,
	notifyFieldChanges,
	type PropertyChange,
	parseFieldSettings,
} from "../src/documentTable/properties/fieldSettings";
import {
	emitPropertyChanges,
	type HookTarget,
	type PropertyChangeOrigin,
	type SendEditsOptions,
} from "./agentHookWiring";
import { extractHeadProperties } from "./frontMatterProperties";

/** `<workspace>/.hubble/schema.json` over the built-in defaults (missing/bad file → defaults). */
export async function readFieldSettingsFile(
	workspaceRoot: string,
): Promise<string | null> {
	try {
		return await fs.readFile(
			path.join(workspaceRoot, FIELD_SETTINGS_RELATIVE_PATH),
			"utf8",
		);
	} catch {
		return null;
	}
}

function propertiesOf(text: string) {
	const result = extractHeadProperties(text, Number.POSITIVE_INFINITY);
	if (result.kind === "invalid") return null;
	return result.kind === "properties" ? result.properties : {};
}

/**
 * Notify-flagged changes between two versions of a note. Unparseable front
 * matter on either side (e.g. mid-edit YAML) reports nothing rather than a
 * spurious "removed".
 */
export function propertyChangesBetween(
	before: string | null,
	after: string,
	settings: FieldSettings,
): PropertyChange[] {
	const previous = before === null ? {} : propertiesOf(before);
	const next = propertiesOf(after);
	if (!previous || !next) return [];
	return notifyFieldChanges(previous, next, settings);
}

export const isMarkdownPath = (filePath: string) =>
	/\.(md|markdown|mdx)$/i.test(filePath);

export async function notifyPropertyChanges(input: {
	before: string | null;
	after: string;
	workspaceRoot: string | null;
	origin: PropertyChangeOrigin;
	target: () => HookTarget;
	options?: SendEditsOptions;
	/** Set for a teammate's change pulled by cloud sync (see `notifyPulledPropertyChanges`). */
	person?: { id: string; name: string };
}): Promise<PropertyChange[]> {
	try {
		if (input.origin !== "human") return [];
		const settings = parseFieldSettings(
			input.workspaceRoot
				? await readFieldSettingsFile(input.workspaceRoot)
				: null,
		);
		const changes = propertyChangesBetween(input.before, input.after, settings);
		if (changes.length === 0) return [];
		await emitPropertyChanges(input.target(), changes, input.origin, {
			...input.options,
			person: input.person,
		});
		return changes;
	} catch (error) {
		console.error("[agent-hook] property.changed", error);
		return [];
	}
}
