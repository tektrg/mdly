/**
 * Plugin icons (spec: `IndieLibKit/spec/plugins` README, "Icons").
 *
 * A manifest `icon` is a bare symbol name or a `./relative/file.svg|png`
 * inside the plugin folder. This module turns the reference into something a
 * renderer can show without trusting the plugin:
 *
 * - the path must stay inside the plugin folder after `realpath` (no `..`,
 *   no absolute path, no symlink escape), be `.svg` or `.png`, and be small;
 * - SVG is untrusted: a file that could run script or reach out is REFUSED
 *   (never "cleaned"), and the survivor is only ever handed over as a `data:`
 *   URL for an `<img>` / CSS mask, never inlined into a page;
 * - every failure resolves to `null` (the host shows its generic icon): no
 *   throw, no broken image.
 *
 * The icon file is NOT part of the manifest hash (like the scripts).
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { InstalledPlugin } from "./discover";
import { BARE_ICON_NAME, ICON_PATH } from "./iconRules";
import type { IconStyle, SidebarSpec } from "./manifest";

export const MAX_SVG_ICON_BYTES = 64 * 1024;
export const MAX_PNG_ICON_BYTES = 256 * 1024;

export type ResolvedIcon =
	| { kind: "symbol"; name: string }
	| {
			kind: "image";
			mime: "image/svg+xml" | "image/png";
			dataUrl: string;
			/** Tint with the theme's text colour (monochrome artwork); else show as drawn. */
			template: boolean;
	  };

/** Light and dark variants; equal when the plugin ships one icon. */
export interface PluginIconPair {
	light: ResolvedIcon;
	dark: ResolvedIcon;
}

export const isIconPath = (ref: string) => ref.startsWith("./");

const PNG_SIGNATURE = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

/**
 * Why an SVG is refused, or `null` when it may be shown. Deliberately a
 * deny-list over the raw text (comments included): a false refusal costs a
 * generic icon, a miss costs trust. Defence in depth only: an `<img>` /
 * mask from a `data:` URL already runs no script and loads nothing.
 */
export function svgRefusal(svg: string): string | null {
	if (!/<svg[\s>]/i.test(svg)) return "not an svg";
	if (/<!doctype|<!entity|<\?xml-stylesheet/i.test(svg))
		return "doctype or entity";
	if (
		/<\s*(script|foreignObject|iframe|embed|object|audio|video|link|meta|a)[\s>/]/i.test(
			svg,
		)
	)
		return "active or linking element";
	if (/(^|[\s"'/;])on[a-z]+\s*=/i.test(svg)) return "event attribute";
	if (/javascript:/i.test(svg)) return "script url";
	if (/@import/i.test(svg)) return "css import";
	if (/attributeName\s*=\s*["']?\s*(xlink:)?href/i.test(svg))
		return "animated link";
	if (/<\s*image[\s>/]/i.test(svg)) return "embedded image";
	for (const m of svg.matchAll(/(?:xlink:)?href\s*=\s*(["'])(.*?)\1/gi)) {
		if (!m[2].trim().startsWith("#")) return "external reference";
	}
	if (/(?:^|[\s"'/;])(?:xlink:)?href\s*=\s*[^"'\s]/i.test(svg))
		return "unquoted reference";
	if (/\bsrc\s*=/i.test(svg)) return "src attribute";
	for (const m of svg.matchAll(/url\(\s*(["']?)\s*([^)"']*)/gi)) {
		if (!m[2].startsWith("#")) return "external url()";
	}
	return null;
}

interface CacheEntry {
	icon: ResolvedIcon | null;
}

/** Per path + mtime + size + style, so an edited icon shows up and an unchanged one is read once. */
const CACHE_MAX = 128;
const cache = new Map<string, CacheEntry>();

function remember(key: string, icon: ResolvedIcon | null): ResolvedIcon | null {
	if (cache.size >= CACHE_MAX) {
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) cache.delete(oldest);
	}
	cache.set(key, { icon });
	return icon;
}

export function clearIconCache(): void {
	cache.clear();
}

async function readImage(
	folder: string,
	ref: string,
	style: IconStyle | undefined,
): Promise<ResolvedIcon | null> {
	if (!ICON_PATH.test(ref)) return null;
	let realFolder: string;
	let real: string;
	try {
		realFolder = await fs.realpath(folder);
		real = await fs.realpath(path.resolve(realFolder, ref));
	} catch {
		return null; // missing, or a dangling link
	}
	if (!real.startsWith(realFolder + path.sep)) return null; // symlink escape
	const isSvg = real.toLowerCase().endsWith(".svg");
	const cap = isSvg ? MAX_SVG_ICON_BYTES : MAX_PNG_ICON_BYTES;
	let stat: Awaited<ReturnType<typeof fs.stat>>;
	try {
		stat = await fs.stat(real);
	} catch {
		return null;
	}
	if (!stat.isFile() || stat.size === 0 || stat.size > cap) return null;
	const key = `${real}|${stat.mtimeMs}|${stat.size}|${style ?? "color"}`;
	const hit = cache.get(key);
	if (hit) return hit.icon;
	let bytes: Buffer;
	try {
		bytes = await fs.readFile(real);
	} catch {
		return null;
	}
	if (bytes.length > cap) return null; // grew since stat
	if (isSvg) {
		let text: string;
		try {
			text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		} catch {
			return remember(key, null);
		}
		if (svgRefusal(text) !== null) return remember(key, null);
		return remember(key, {
			kind: "image",
			mime: "image/svg+xml",
			dataUrl: `data:image/svg+xml;base64,${bytes.toString("base64")}`,
			template: style === "template",
		});
	}
	if (
		bytes.length < PNG_SIGNATURE.length ||
		!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
	) {
		return remember(key, null);
	}
	return remember(key, {
		kind: "image",
		mime: "image/png",
		dataUrl: `data:image/png;base64,${bytes.toString("base64")}`,
		template: style === "template",
	});
}

/**
 * One icon reference to `{symbol}` | `{image}` | `null` (null = show the host's
 * generic icon). Never throws.
 */
export async function resolveIcon(
	folder: string,
	ref: string | undefined,
	style?: IconStyle,
): Promise<ResolvedIcon | null> {
	if (typeof ref !== "string" || ref.length === 0) return null;
	try {
		if (isIconPath(ref)) return await readImage(folder, ref, style);
		return BARE_ICON_NAME.test(ref) ? { kind: "symbol", name: ref } : null;
	} catch {
		return null;
	}
}

/** The three keys that travel together on a plugin and on a sidebar entry. */
export interface IconFields {
	icon?: string;
	iconDark?: string;
	iconStyle?: IconStyle;
}

/** `icon` + optional `iconDark`; the dark variant falls back to the light one. `null` when there is no usable icon. */
export async function resolveIconPair(
	folder: string,
	fields: IconFields,
): Promise<PluginIconPair | null> {
	const light = await resolveIcon(folder, fields.icon, fields.iconStyle);
	if (!light) return null;
	const dark =
		(fields.iconDark
			? await resolveIcon(folder, fields.iconDark, fields.iconStyle)
			: null) ?? light;
	return { light, dark };
}

/**
 * A screen's own icon wins over the plugin's. One host-side refinement: this
 * host draws no symbol names (it shows the generic icon for them), so a
 * screen that only names a symbol yields to the plugin's image icon rather
 * than hiding it behind the generic icon.
 */
export async function resolveScreenIcon(
	plugin: InstalledPlugin,
	screen: SidebarSpec,
): Promise<PluginIconPair | null> {
	const own = await resolveIconPair(plugin.folder, screen);
	if (own?.light.kind === "image") return own;
	const inherited = plugin.manifest
		? await resolveIconPair(plugin.folder, plugin.manifest)
		: null;
	if (inherited?.light.kind === "image") return inherited;
	return own ?? inherited;
}

export function resolvePluginIcon(
	plugin: InstalledPlugin,
): Promise<PluginIconPair | null> {
	return plugin.manifest
		? resolveIconPair(plugin.folder, plugin.manifest)
		: Promise.resolve(null);
}
