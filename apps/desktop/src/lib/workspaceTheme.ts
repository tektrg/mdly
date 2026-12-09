/**
 * Workspace theme (`<workspace>/.hubble/theme.json`) — the one pure owner of
 * its format: parse, validate, normalize, contrast-fix, and turn into CSS.
 * Shared by the main process (file watcher, `set_theme`/`get_theme` MCP
 * tools) and the renderer (applies the CSS). No I/O, no DOM.
 *
 * Keys are Indie design-token names (`surface.canvas`, `text.primary`, ...),
 * never app internals; `themeToCss` is the only place that maps them onto the
 * app's CSS variables (`packages/ui/src/theme.css`, ADR 0009 contract).
 *
 * The file is untrusted (agents write it). Every value that reaches CSS is
 * re-formatted from parsed numbers or picked from a fixed list, so no input
 * text is ever copied into the stylesheet.
 */

export const THEME_FILE_VERSION = 1;
export const THEME_DIR_NAME = ".hubble";
export const THEME_FILE_NAME = "theme.json";
/** Larger files are ignored whole (a theme is a few hundred bytes). */
export const MAX_THEME_FILE_BYTES = 64 * 1024;

export const THEME_MODES = ["light", "dark"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export const THEME_COLOR_KEYS = [
	"accent",
	"surface.canvas",
	"surface.sidebar",
	"surface.raised",
	"surface.sunken",
	"text.primary",
	"text.muted",
	"border.default",
] as const;
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];

/** Font choices: name → CSS stack. Only these names are accepted. */
export const THEME_FONTS: Record<string, string> = {
	Inter:
		'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
	Fraunces: 'Fraunces, Georgia, "Times New Roman", serif',
	"Instrument Serif": '"Instrument Serif", Georgia, serif',
	Lilex: "Lilex, ui-monospace, SFMono-Regular, Menlo, monospace",
	"Geist Mono": '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
	Georgia: 'Georgia, "Times New Roman", serif',
	system: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
	"system-serif": 'ui-serif, "New York", Georgia, serif',
	"system-rounded": "ui-rounded, ui-sans-serif, system-ui, sans-serif",
	"system-mono": "ui-monospace, SFMono-Regular, Menlo, monospace",
};
export const THEME_FONT_KEYS = [
	"font.body",
	"font.heading",
	"font.code",
] as const;
export type ThemeFontKey = (typeof THEME_FONT_KEYS)[number];

export const SPACE_SCALE_RANGE = { min: 0.75, max: 1.5 } as const;
export const RADIUS_RANGE = { min: 0, max: 24 } as const;

export interface Oklch {
	l: number;
	c: number;
	h: number;
}

export interface NormalizedTheme {
	light: Partial<Record<ThemeColorKey, Oklch>>;
	dark: Partial<Record<ThemeColorKey, Oklch>>;
	fonts: Partial<Record<ThemeFontKey, string>>;
	spaceScale?: number;
	radius?: number;
}

export interface ThemeAdjustment {
	key: string;
	from: string;
	to: string;
	reason: string;
}
export interface ThemeRejection {
	key: string;
	reason: string;
}
export interface ThemeReport {
	theme: NormalizedTheme;
	/** Keys whose value is in effect (after any adjustment). */
	applied: string[];
	adjusted: ThemeAdjustment[];
	/** Invalid values (default kept) and unknown keys (ignored). */
	rejected: ThemeRejection[];
	/** True when the theme changes nothing (no file, empty, or all rejected). */
	isEmpty: boolean;
}

/** App defaults (mirror of `packages/ui/src/theme.css`), used for contrast checks when a theme sets only one side of a pair. */
const DEFAULTS: Record<ThemeMode, Record<ThemeColorKey, Oklch>> = {
	light: {
		accent: { l: 0.65, c: 0.103, h: 89.7 },
		"surface.canvas": { l: 0.982, c: 0.003, h: 106.4 },
		"surface.sidebar": { l: 0.967, c: 0.003, h: 106.4 },
		"surface.raised": { l: 1, c: 0, h: 0 },
		"surface.sunken": { l: 0.967, c: 0.003, h: 106.4 },
		"text.primary": { l: 0.145, c: 0, h: 0 },
		"text.muted": { l: 0.57, c: 0.006, h: 106.6 },
		"border.default": { l: 0.924, c: 0.007, h: 106.5 },
	},
	dark: {
		accent: { l: 0.794, c: 0.089, h: 87.8 },
		"surface.canvas": { l: 0.221, c: 0.004, h: 106.7 },
		"surface.sidebar": { l: 0.181, c: 0.004, h: 106.8 },
		"surface.raised": { l: 0.225, c: 0.006, h: 106.8 },
		"surface.sunken": { l: 0.181, c: 0.004, h: 106.8 },
		"text.primary": { l: 0.967, c: 0.003, h: 106.4 },
		"text.muted": { l: 0.632, c: 0.009, h: 106.6 },
		"border.default": { l: 0.255, c: 0.006, h: 106.8 },
	},
};

/** WCAG AA: body text 4.5:1; muted (meta/UI) text and the accent 3:1. */
const CONTRAST_RULES: { key: ThemeColorKey; min: number; label: string }[] = [
	{ key: "text.primary", min: 4.5, label: "body text" },
	{ key: "text.muted", min: 3, label: "secondary text" },
	{ key: "accent", min: 3, label: "accent (UI)" },
];

// --- colour maths (OKLab, Björn Ottosson) ---------------------------------

function srgbToLinear(v: number) {
	return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function rgbToOklch(r: number, g: number, b: number): Oklch {
	const lr = srgbToLinear(r);
	const lg = srgbToLinear(g);
	const lb = srgbToLinear(b);
	const l = Math.cbrt(
		0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb,
	);
	const m = Math.cbrt(
		0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb,
	);
	const s = Math.cbrt(
		0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb,
	);
	const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
	const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	const c = Math.sqrt(A * A + B * B);
	const h = c < 1e-4 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
	return { l: L, c, h };
}

/** OKLCH → linear sRGB, clamped to gamut. */
function oklchToLinearRgb({ l: L, c, h }: Oklch): [number, number, number] {
	const rad = (h * Math.PI) / 180;
	const A = c * Math.cos(rad);
	const B = c * Math.sin(rad);
	const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
	const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
	const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
	const clamp = (v: number) => Math.min(1, Math.max(0, v));
	return [
		clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
	];
}

export function relativeLuminance(color: Oklch): number {
	const [r, g, b] = oklchToLinearRgb(color);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: Oklch, b: Oklch): number {
	const la = relativeLuminance(a);
	const lb = relativeLuminance(b);
	return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const round = (v: number, digits: number) => {
	const f = 10 ** digits;
	return Math.round(v * f) / f;
};

export function formatOklch({ l, c, h }: Oklch): string {
	return `oklch(${round(l, 3)} ${round(c, 3)} ${round(h, 1)})`;
}

const NUM = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)`;
const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB_RE = new RegExp(
	String.raw`^rgb\(\s*(${NUM})\s*[,\s]\s*(${NUM})\s*[,\s]\s*(${NUM})\s*\)$`,
	"i",
);
const OKLCH_RE = new RegExp(
	String.raw`^oklch\(\s*(${NUM})(%?)\s+(${NUM})\s+(${NUM})(?:deg)?\s*\)$`,
	"i",
);

/** Parses `#rgb`, `#rrggbb`, `rgb(r g b)` / `rgb(r, g, b)` (0–255) or `oklch(L C H)` (L 0–1 or %). Alpha is not accepted. */
export function parseColor(value: unknown): Oklch | null {
	if (typeof value !== "string" || value.length > 64) return null;
	const text = value.trim();
	const hex = HEX_RE.exec(text);
	if (hex) {
		let digits = hex[1] as string;
		if (digits.length === 3) digits = [...digits].map((d) => d + d).join("");
		const n = Number.parseInt(digits, 16);
		return rgbToOklch(
			((n >> 16) & 255) / 255,
			((n >> 8) & 255) / 255,
			(n & 255) / 255,
		);
	}
	const rgb = RGB_RE.exec(text);
	if (rgb) {
		const parts = [rgb[1], rgb[2], rgb[3]].map(Number);
		if (parts.some((p) => !Number.isFinite(p) || p < 0 || p > 255)) return null;
		const [r, g, b] = parts as [number, number, number];
		return rgbToOklch(r / 255, g / 255, b / 255);
	}
	const ok = OKLCH_RE.exec(text);
	if (ok) {
		let l = Number(ok[1]);
		if (ok[2] === "%") l /= 100;
		const c = Number(ok[3]);
		const h = Number(ok[4]);
		if (![l, c, h].every(Number.isFinite)) return null;
		if (l < 0 || l > 1 || c < 0 || c > 0.5) return null;
		return { l, c, h: ((h % 360) + 360) % 360 };
	}
	return null;
}

/** Moves `text` lightness away from `background` (toward black or white) until `min` contrast holds. Returns null when already passing. */
function fixContrast(
	text: Oklch,
	background: Oklch,
	min: number,
): Oklch | null {
	if (contrastRatio(text, background) >= min) return null;
	const bgLum = relativeLuminance(background);
	// Go the direction that can reach more contrast.
	const darker = (bgLum + 0.05) / 0.05 >= 1.05 / (bgLum + 0.05);
	let candidate = text;
	for (let step = 0; step < 200; step++) {
		const l = darker ? candidate.l - 0.005 : candidate.l + 0.005;
		candidate = { ...candidate, l: Math.min(1, Math.max(0, l)) };
		if (contrastRatio(candidate, background) >= min) return candidate;
		if (candidate.l === 0 || candidate.l === 1) break;
	}
	// Chroma can cap luminance; drop it as a last resort.
	return { l: darker ? 0 : 1, c: 0, h: 0 };
}

// --- validation ------------------------------------------------------------

/** `Object.hasOwn` without needing the es2022 lib (desktop tsconfig targets older). */
const hasOwnKey = (object: object, key: string) =>
	Object.keys(object).includes(key);

const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/** Untrusted key text in reports: short, printable. */
function safeKey(key: string): string {
	const cleaned = key.replace(/[^\x20-\x7e]/g, "?");
	return cleaned.length > 60 ? `${cleaned.slice(0, 60)}…` : cleaned;
}

export function emptyTheme(): NormalizedTheme {
	return { light: {}, dark: {}, fonts: {} };
}

/** Validates a parsed theme object. Never throws; every bad value falls back to the default and is reported. */
export function normalizeTheme(input: unknown): ThemeReport {
	const theme = emptyTheme();
	const applied: string[] = [];
	const adjusted: ThemeAdjustment[] = [];
	const rejected: ThemeRejection[] = [];
	const finish = (): ThemeReport => ({
		theme,
		applied,
		adjusted,
		rejected,
		isEmpty: applied.length === 0,
	});

	if (input === null || input === undefined) return finish();
	if (!isRecord(input)) {
		rejected.push({ key: "(file)", reason: "theme must be a JSON object" });
		return finish();
	}
	const version = input.version;
	if (version !== undefined && version !== THEME_FILE_VERSION) {
		rejected.push({
			key: "version",
			reason: `unsupported version (expected ${THEME_FILE_VERSION}); theme ignored`,
		});
		return finish();
	}

	for (const [key, value] of Object.entries(input)) {
		if (key === "version") continue;
		if (key === "light" || key === "dark") {
			if (!isRecord(value)) {
				rejected.push({ key, reason: "must be an object of colours" });
				continue;
			}
			for (const [colorKey, colorValue] of Object.entries(value)) {
				const fullKey = `${key}.${safeKey(colorKey)}`;
				if (!(THEME_COLOR_KEYS as readonly string[]).includes(colorKey)) {
					rejected.push({ key: fullKey, reason: "unknown key, ignored" });
					continue;
				}
				const parsed = parseColor(colorValue);
				if (!parsed) {
					rejected.push({
						key: fullKey,
						reason:
							"not a colour (use #rrggbb, rgb(r g b) or oklch(L C H)); default kept",
					});
					continue;
				}
				theme[key][colorKey as ThemeColorKey] = parsed;
				applied.push(fullKey);
			}
			continue;
		}
		if ((THEME_FONT_KEYS as readonly string[]).includes(key)) {
			if (typeof value === "string" && hasOwnKey(THEME_FONTS, value)) {
				theme.fonts[key as ThemeFontKey] = value;
				applied.push(key);
			} else {
				rejected.push({
					key,
					reason: `unknown font; use one of: ${Object.keys(THEME_FONTS).join(", ")}; default kept`,
				});
			}
			continue;
		}
		if (key === "space.scale") {
			if (
				typeof value === "number" &&
				Number.isFinite(value) &&
				value >= SPACE_SCALE_RANGE.min &&
				value <= SPACE_SCALE_RANGE.max
			) {
				theme.spaceScale = round(value, 3);
				applied.push(key);
			} else {
				rejected.push({
					key,
					reason: `must be a number ${SPACE_SCALE_RANGE.min}–${SPACE_SCALE_RANGE.max}; default kept`,
				});
			}
			continue;
		}
		if (key === "radius.md") {
			if (
				typeof value === "number" &&
				Number.isFinite(value) &&
				value >= RADIUS_RANGE.min &&
				value <= RADIUS_RANGE.max
			) {
				theme.radius = round(value, 1);
				applied.push(key);
			} else {
				rejected.push({
					key,
					reason: `must be a number of px ${RADIUS_RANGE.min}–${RADIUS_RANGE.max}; default kept`,
				});
			}
			continue;
		}
		rejected.push({ key: safeKey(key), reason: "unknown key, ignored" });
	}

	// Contrast: only pairs the theme touches; the text side is what moves.
	for (const mode of THEME_MODES) {
		const colors = theme[mode];
		const background =
			colors["surface.canvas"] ?? DEFAULTS[mode]["surface.canvas"];
		for (const rule of CONTRAST_RULES) {
			if (!colors[rule.key] && !colors["surface.canvas"]) continue;
			const text = colors[rule.key] ?? DEFAULTS[mode][rule.key];
			const fixed = fixContrast(text, background, rule.min);
			if (!fixed) continue;
			const key = `${mode}.${rule.key}`;
			colors[rule.key] = fixed;
			if (!applied.includes(key)) applied.push(key);
			adjusted.push({
				key,
				from: formatOklch(text),
				to: formatOklch(fixed),
				reason: `${rule.label} had ${round(contrastRatio(text, background), 2)}:1 against ${mode} surface.canvas; WCAG AA needs ${rule.min}:1, lightness changed to pass`,
			});
		}
	}
	return finish();
}

export type ParseThemeResult = ThemeReport & { parseError?: string };

/** Raw file text → report. A missing file is `null`. Oversized or broken JSON → empty theme + a rejection. */
export function parseThemeText(text: string | null): ParseThemeResult {
	if (text === null) return normalizeTheme(null);
	if (text.length > MAX_THEME_FILE_BYTES) {
		const report = normalizeTheme(null);
		const parseError = `theme file is larger than ${MAX_THEME_FILE_BYTES} bytes; ignored`;
		report.rejected.push({ key: "(file)", reason: parseError });
		return { ...report, parseError };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		const report = normalizeTheme(null);
		const parseError = "theme file is not valid JSON; defaults in use";
		report.rejected.push({ key: "(file)", reason: parseError });
		return { ...report, parseError };
	}
	return normalizeTheme(parsed);
}

/**
 * Merges a `set_theme` patch onto the current file object and keeps only
 * entries the validator accepts (so the written file never carries junk).
 * A `null` value deletes that key.
 */
export function mergeThemePatch(
	current: unknown,
	patch: Record<string, unknown>,
): Record<string, unknown> {
	const base = isRecord(current) ? current : {};
	const merged: Record<string, unknown> = {};
	for (const mode of THEME_MODES) {
		const colors: Record<string, unknown> = {
			...(isRecord(base[mode]) ? base[mode] : {}),
			...(isRecord(patch[mode]) ? patch[mode] : {}),
		};
		const kept: Record<string, string> = {};
		for (const key of THEME_COLOR_KEYS) {
			const parsed = parseColor(colors[key]);
			if (parsed) kept[key] = String(colors[key]).trim();
		}
		if (Object.keys(kept).length > 0) merged[mode] = kept;
	}
	for (const key of [...THEME_FONT_KEYS, "space.scale", "radius.md"]) {
		const value = hasOwnKey(patch, key) ? patch[key] : base[key];
		if (value === null || value === undefined) continue;
		if (normalizeTheme({ [key]: value }).applied.includes(key))
			merged[key] = value;
	}
	return { version: THEME_FILE_VERSION, ...merged };
}

// --- CSS -------------------------------------------------------------------

/** Indie token → app CSS variables it drives (ADR 0009 names). */
const COLOR_VARS: Record<ThemeColorKey, string[]> = {
	accent: ["--brand", "--ring"],
	"surface.canvas": ["--background", "--card"],
	"surface.sidebar": ["--sidebar"],
	"surface.raised": ["--popover"],
	"surface.sunken": ["--muted", "--secondary"],
	"text.primary": ["--foreground"],
	"text.muted": ["--muted-foreground", "--syntax-muted", "--syntax-comment"],
	"border.default": ["--border", "--input"],
};
const FONT_VARS: Record<ThemeFontKey, string[]> = {
	"font.body": ["--editor-font-family"],
	"font.heading": ["--font-display"],
	"font.code": ["--font-mono"],
};
const SPACE_STEPS: [string, number][] = [
	["0_5", 2],
	["1", 4],
	["1_5", 6],
	["2", 8],
	["2_5", 10],
	["3", 12],
	["4", 16],
	["5", 20],
	["6", 24],
	["8", 32],
];

/**
 * The stylesheet for a normalized theme ("" when empty). Selectors are
 * doubled `:root` so they beat theme.css's `:root[data-contrast]` and
 * `.dark` rules regardless of order.
 */
export function themeToCss(theme: NormalizedTheme): string {
	const shared: string[] = [];
	for (const key of THEME_FONT_KEYS) {
		const name = theme.fonts[key];
		const stack = name ? THEME_FONTS[name] : undefined;
		if (stack) for (const v of FONT_VARS[key]) shared.push(`${v}: ${stack};`);
	}
	if (theme.spaceScale !== undefined) {
		const k = theme.spaceScale;
		shared.push(`--spacing: ${round(0.25 * k, 4)}rem;`);
		for (const [name, px] of SPACE_STEPS)
			shared.push(`--space-${name}: ${round(px * k, 2)}px;`);
	}
	if (theme.radius !== undefined) {
		const r = theme.radius;
		shared.push(
			`--radius: ${r}px;`,
			`--radius-popover: ${round(r * 1.5, 1)}px;`,
			`--radius-row: ${round(r * 0.75, 1)}px;`,
			`--radius-inner: ${round(r * 0.5, 1)}px;`,
		);
	}
	const modeBlock = (mode: ThemeMode) => {
		const lines: string[] = [];
		for (const key of THEME_COLOR_KEYS) {
			const color = theme[mode][key];
			if (color)
				for (const v of COLOR_VARS[key])
					lines.push(`${v}: ${formatOklch(color)};`);
		}
		return lines;
	};
	const blocks: string[] = [];
	if (shared.length) blocks.push(`:root:root {\n\t${shared.join("\n\t")}\n}`);
	const light = modeBlock("light");
	if (light.length)
		blocks.push(`:root:root:not(.dark) {\n\t${light.join("\n\t")}\n}`);
	const dark = modeBlock("dark");
	if (dark.length) blocks.push(`:root:root.dark {\n\t${dark.join("\n\t")}\n}`);
	return blocks.join("\n");
}

/** Plain-text summary for tool results and Settings. */
export function describeThemeReport(report: ThemeReport): string {
	const lines: string[] = [];
	lines.push(
		report.isEmpty
			? "No workspace theme in effect (app defaults)."
			: `Applied: ${report.applied.join(", ")}`,
	);
	for (const a of report.adjusted)
		lines.push(`Adjusted ${a.key}: ${a.from} -> ${a.to} (${a.reason})`);
	for (const r of report.rejected) lines.push(`Rejected ${r.key}: ${r.reason}`);
	return lines.join("\n");
}
