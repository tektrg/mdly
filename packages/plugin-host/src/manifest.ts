/**
 * `plugin.json` parsing for the theindie plugin spec v1
 * (`IndieLibKit/spec/plugins/manifest.schema.json`). Hand-written rather than
 * schema-driven so the package has no runtime dependency; the shared fixtures
 * (`manifest.fixtures.test.ts`) keep it from drifting from the schema.
 */
import { createHash } from "node:crypto";
import { BARE_ICON_NAME, ICON_PATH } from "./iconRules";

export type RunSpec = string | string[];

export interface HookSpec {
	run?: RunSpec;
	post?: string;
	timeoutSec?: number;
	view?: string | string[];
	every?: string;
}

export interface ColumnSpec {
	key: string;
	title: string;
	type?: string;
}

export interface ActionSpec {
	id: string;
	title: string;
	run: RunSpec;
	timeoutSec?: number;
	selection?: "one" | "many";
	confirm?: string;
	destructive?: boolean;
}

export interface ListSpec {
	run: RunSpec;
	timeoutSec?: number;
	columns: ColumnSpec[];
	actions?: ActionSpec[];
}

export type IconStyle = "template" | "color";

export interface SidebarSpec {
	id: string;
	title: string;
	/** Symbol name, or `./file.svg|png` inside the plugin folder. */
	icon?: string;
	iconDark?: string;
	iconStyle?: IconStyle;
	list: ListSpec;
	open?: ListSpec;
	/** Raw, uncleaned: hosts read it through `resolveScreenView()` (tolerant; the spec test is strict). */
	view?: unknown;
}

export interface ToolSpec {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	run: RunSpec;
}

export interface PluginManifest {
	id: string;
	version: 1;
	name?: string;
	description?: string;
	icon?: string;
	iconDark?: string;
	iconStyle?: IconStyle;
	hooks?: Record<string, HookSpec>;
	permissions?: string[];
	fields?: Array<Record<string, unknown>>;
	settings?: { schema: Record<string, unknown> };
	contributes?: { sidebar?: SidebarSpec[]; tools?: ToolSpec[] };
}

export type ParseResult =
	| { ok: true; manifest: PluginManifest; sha256: string }
	| { ok: false; error: string; sha256?: string };

/** sha256 of the exact file bytes, lowercase hex: the key a person's consent is bound to. */
export function manifestHash(bytes: Uint8Array | string): string {
	return createHash("sha256").update(bytes).digest("hex");
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const HOOK_NAME = /^[a-z]+(\.[a-z][a-z_]*)+$/;
const PERMISSION =
	/^files\.(read|annotate|trash|replace|frontmatter|move|restore|trash_folders)$/;
const FIELD_KEY = /^[A-Za-z0-9_.-]{1,64}$/;
const COLUMN_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const COLUMN_TYPE = /^(text|number|bytes|date|badge|link|links)$/;
const ENTRY_ID = /^[a-z][a-z0-9-]{0,63}$/;
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const ICON_STYLE = /^(template|color)$/;
const EVERY = /^(hourly|daily|weekly)$/;
const SELECTION = /^(one|many)$/;
const FIELD_TYPES = ["text", "date", "datetime", "select"];
const FIELD_SOURCES = ["db", "frontmatter"];
export const MAX_TOOLS_PER_PLUGIN = 32;

type Json = Record<string, unknown>;

class Invalid extends Error {}

const fail = (path: string, why: string): never => {
	throw new Invalid(`${path}: ${why}`);
};

const isObject = (v: unknown): v is Json =>
	typeof v === "object" && v !== null && !Array.isArray(v);

function obj(v: unknown, path: string): Json {
	return isObject(v) ? v : fail(path, "must be an object");
}

function noExtra(v: Json, allowed: string[], path: string) {
	for (const key of Object.keys(v)) {
		if (!allowed.includes(key)) fail(path, `unknown key "${key}"`);
	}
}

function str(v: unknown, path: string, min = 0): string {
	if (typeof v !== "string") return fail(path, "must be a string");
	if (v.length < min) fail(path, "must not be empty");
	return v;
}

function matching(v: unknown, re: RegExp, path: string): string {
	const s = str(v, path);
	if (!re.test(s)) fail(path, `"${s}" is not allowed`);
	return s;
}

function iconRef(v: unknown, path: string): string {
	const s = str(v, path, 1);
	if (!(s.startsWith("./") ? ICON_PATH.test(s) : BARE_ICON_NAME.test(s))) {
		fail(path, `"${s}" is not a symbol name or a ./file.svg|png path`);
	}
	return s;
}

function iconFields(v: Json, path: string) {
	if ("icon" in v) iconRef(v.icon, `${path}.icon`);
	if ("iconDark" in v) iconRef(v.iconDark, `${path}.iconDark`);
	if ("iconStyle" in v) matching(v.iconStyle, ICON_STYLE, `${path}.iconStyle`);
}

function runSpec(v: unknown, path: string): RunSpec {
	if (typeof v === "string") {
		if (v.length === 0) fail(path, "must not be empty");
		return v;
	}
	if (!Array.isArray(v) || v.length === 0) {
		return fail(path, "must be a command string or a non-empty argv array");
	}
	for (const [i, part] of v.entries()) str(part, `${path}[${i}]`, 1);
	return v as string[];
}

function timeout(v: unknown, path: string): number {
	if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 300) {
		fail(path, "must be an integer from 1 to 300");
	}
	return v as number;
}

function arr(v: unknown, path: string): unknown[] {
	return Array.isArray(v) ? v : fail(path, "must be an array");
}

function hook(v: unknown, path: string): HookSpec {
	const h = obj(v, path);
	noExtra(h, ["run", "post", "timeoutSec", "view", "every"], path);
	const hasRun = "run" in h;
	const hasPost = "post" in h;
	if (hasRun === hasPost) fail(path, 'needs exactly one of "run" or "post"');
	if (hasRun) runSpec(h.run, `${path}.run`);
	if (hasPost) matching(h.post, /^https?:\/\//, `${path}.post`);
	if ("timeoutSec" in h) timeout(h.timeoutSec, `${path}.timeoutSec`);
	if ("view" in h) {
		if (typeof h.view === "string") str(h.view, `${path}.view`, 1);
		else {
			const views = arr(h.view, `${path}.view`);
			if (views.length === 0) fail(`${path}.view`, "must not be empty");
			for (const [i, x] of views.entries()) str(x, `${path}.view[${i}]`, 1);
		}
	}
	if ("every" in h) matching(h.every, EVERY, `${path}.every`);
	return h as HookSpec;
}

function column(v: unknown, path: string): ColumnSpec {
	const c = obj(v, path);
	noExtra(c, ["key", "title", "type"], path);
	matching(c.key, COLUMN_KEY, `${path}.key`);
	str(c.title, `${path}.title`, 1);
	if ("type" in c) matching(c.type, COLUMN_TYPE, `${path}.type`);
	return c as unknown as ColumnSpec;
}

function action(v: unknown, path: string): ActionSpec {
	const a = obj(v, path);
	noExtra(
		a,
		["id", "title", "run", "timeoutSec", "selection", "confirm", "destructive"],
		path,
	);
	matching(a.id, ENTRY_ID, `${path}.id`);
	str(a.title, `${path}.title`, 1);
	runSpec(a.run, `${path}.run`);
	if ("timeoutSec" in a) timeout(a.timeoutSec, `${path}.timeoutSec`);
	if ("selection" in a) matching(a.selection, SELECTION, `${path}.selection`);
	if ("confirm" in a) str(a.confirm, `${path}.confirm`, 1);
	if ("destructive" in a && typeof a.destructive !== "boolean") {
		fail(`${path}.destructive`, "must be a boolean");
	}
	return a as unknown as ActionSpec;
}

function list(v: unknown, path: string): ListSpec {
	const l = obj(v, path);
	noExtra(l, ["run", "timeoutSec", "columns", "actions"], path);
	runSpec(l.run, `${path}.run`);
	if ("timeoutSec" in l) timeout(l.timeoutSec, `${path}.timeoutSec`);
	const columns = arr(l.columns, `${path}.columns`);
	if (columns.length === 0)
		fail(`${path}.columns`, "needs at least one column");
	for (const [i, c] of columns.entries()) column(c, `${path}.columns[${i}]`);
	if ("actions" in l) {
		for (const [i, a] of arr(l.actions, `${path}.actions`).entries()) {
			action(a, `${path}.actions[${i}]`);
		}
	}
	return l as unknown as ListSpec;
}

function sidebarItem(v: unknown, path: string): SidebarSpec {
	const s = obj(v, path);
	noExtra(
		s,
		["id", "title", "icon", "iconDark", "iconStyle", "list", "open", "view"],
		path,
	);
	matching(s.id, ENTRY_ID, `${path}.id`);
	str(s.title, `${path}.title`, 1);
	iconFields(s, path);
	if (!("list" in s)) fail(path, 'missing "list"');
	list(s.list, `${path}.list`);
	if ("open" in s) list(s.open, `${path}.open`);
	return s as unknown as SidebarSpec;
}

function tool(v: unknown, path: string): ToolSpec {
	const t = obj(v, path);
	noExtra(t, ["name", "description", "inputSchema", "run"], path);
	matching(t.name, TOOL_NAME, `${path}.name`);
	str(t.description, `${path}.description`, 1);
	obj(t.inputSchema, `${path}.inputSchema`);
	runSpec(t.run, `${path}.run`);
	return t as unknown as ToolSpec;
}

function field(v: unknown, path: string) {
	const f = obj(v, path);
	matching(f.key, FIELD_KEY, `${path}.key`);
	if (!FIELD_SOURCES.includes(f.source as string)) {
		fail(`${path}.source`, "must be db or frontmatter");
	}
	if ("title" in f) str(f.title, `${path}.title`);
	if ("type" in f && !FIELD_TYPES.includes(f.type as string)) {
		fail(`${path}.type`, "is not allowed");
	}
	if ("options" in f) {
		for (const [i, o] of arr(f.options, `${path}.options`).entries()) {
			str(o, `${path}.options[${i}]`);
		}
	}
}

function validate(root: unknown): PluginManifest {
	const m = obj(root, "manifest");
	noExtra(
		m,
		[
			"id",
			"version",
			"name",
			"description",
			"icon",
			"iconDark",
			"iconStyle",
			"hooks",
			"permissions",
			"fields",
			"settings",
			"contributes",
		],
		"manifest",
	);
	matching(m.id, ID, "id");
	if (m.version !== 1) fail("version", "must be 1");
	if (!("hooks" in m) && !("contributes" in m)) {
		fail("manifest", 'needs "hooks" or "contributes"');
	}
	if ("name" in m) str(m.name, "name", 1);
	if ("description" in m) str(m.description, "description");
	iconFields(m, "manifest");
	if ("hooks" in m) {
		const hooks = obj(m.hooks, "hooks");
		const names = Object.keys(hooks);
		if (names.length === 0) fail("hooks", "must not be empty");
		for (const name of names) {
			if (!HOOK_NAME.test(name))
				fail("hooks", `"${name}" is not a valid event name`);
			hook(hooks[name], `hooks.${name}`);
		}
	}
	if ("permissions" in m) {
		for (const [i, p] of arr(m.permissions, "permissions").entries()) {
			matching(p, PERMISSION, `permissions[${i}]`);
		}
	}
	if ("fields" in m) {
		for (const [i, f] of arr(m.fields, "fields").entries())
			field(f, `fields[${i}]`);
	}
	if ("settings" in m) {
		const s = obj(m.settings, "settings");
		noExtra(s, ["schema"], "settings");
		obj(s.schema, "settings.schema");
	}
	if ("contributes" in m) {
		const c = obj(m.contributes, "contributes");
		noExtra(c, ["sidebar", "tools"], "contributes");
		if ("sidebar" in c) {
			for (const [i, s] of arr(c.sidebar, "contributes.sidebar").entries()) {
				sidebarItem(s, `contributes.sidebar[${i}]`);
			}
		}
		if ("tools" in c) {
			const tools = arr(c.tools, "contributes.tools");
			if (tools.length > MAX_TOOLS_PER_PLUGIN) {
				fail("contributes.tools", `at most ${MAX_TOOLS_PER_PLUGIN} tools`);
			}
			for (const [i, t] of tools.entries()) tool(t, `contributes.tools[${i}]`);
		}
	}
	return m as unknown as PluginManifest;
}

/** Validates a parsed manifest object (no hash, no folder check). */
export function validateManifest(
	root: unknown,
): { ok: true; manifest: PluginManifest } | { ok: false; error: string } {
	try {
		return { ok: true, manifest: validate(root) };
	} catch (error) {
		if (error instanceof Invalid) return { ok: false, error: error.message };
		throw error;
	}
}

/**
 * Parses the exact bytes of a `plugin.json`. `folderName`, when given, must
 * equal the manifest id (the spec: a mismatch is ignored and logged).
 */
export function parseManifest(
	bytes: Uint8Array | string,
	folderName?: string,
): ParseResult {
	const sha256 = manifestHash(bytes);
	let json: unknown;
	try {
		json = JSON.parse(
			typeof bytes === "string" ? bytes : Buffer.from(bytes).toString("utf8"),
		);
	} catch {
		return { ok: false, error: "plugin.json is not valid JSON", sha256 };
	}
	const checked = validateManifest(json);
	if (!checked.ok) return { ok: false, error: checked.error, sha256 };
	if (folderName !== undefined && checked.manifest.id !== folderName) {
		return {
			ok: false,
			error: `id "${checked.manifest.id}" does not match folder "${folderName}"`,
			sha256,
		};
	}
	return { ok: true, manifest: checked.manifest, sha256 };
}
