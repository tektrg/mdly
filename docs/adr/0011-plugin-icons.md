# ADR: Plugin icons

## Status
Accepted, 2026-12-07. Extends ADR 0010.

## Context
`contributes.sidebar[].icon` was an SF Symbol name only, which mdly cannot draw, so every plugin screen showed the generic plugin icon. A plugin should ship its own icon, and the shared spec (`IndieLibKit/spec/plugins`) should define it so File Views can follow.

## Decision
1. **Manifest**: `icon` is a bare symbol name or `./path.svg|png` inside the plugin folder; at plugin level and per sidebar entry (entry wins); optional `iconDark`; `iconStyle` `template` (tinted with the text colour) or `color` (default, as drawn), paired with the icon next to it. Bad values make the manifest invalid (fixtures `invalid/icon-*.json`).
2. **Resolution is a pure host function** (`plugin-host/src/icon.ts`) returning symbol, image (`data:` URL) or `null`. Refuses `..`, absolute paths, symlink escapes, other extensions, files over 64 KB (svg) / 256 KB (png), non-PNG bytes, and any SVG with script, `on*`, `foreignObject`, doctype/entity, `<image>` or non-fragment `href`/`url()`. Refused means generic icon, never an error. Cached per path + mtime + size.
3. **The renderer never sees a path or SVG source**: it gets a vetted `data:` URL and shows it as an `<img>` (color) or a CSS mask (template). Delivered through the existing `plugin-screens` and `plugins-list` IPC.
4. **mdly draws no symbol names**: a screen that names only a symbol yields to the plugin's image icon, else the generic one.
5. **Not hashed**: only `plugin.json` bytes are. Changing the artwork alone does not re-approve; adding or changing the icon keys does.

## Consequences
- Swapping artwork needs no consent, so the size/format/svg rules are the only guard; they are strict on purpose.
- First-party `skills` ships `icon.svg` (template); its manifest hash changed, so the install re-approves it (a test covers an enabled old manifest).
- File Views needs Swift host support (read keys, same rules, draw image) before it shows the icon; until then it ignores the keys.
