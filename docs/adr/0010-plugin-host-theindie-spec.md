# ADR: Plugin host for the theindie plugin spec

## Status
Accepted, 2026-12-06.

## Context
File Views already runs plugins from `~/.config/theindie/plugins/<id>/plugin.json`
(spec: `IndieLibKit/spec/plugins`). mdly should run the same plugins, starting
with the first-party `skills` plugin, so agents and people see the same skills
in both apps without a second implementation.

## Decision
1. **Pure host package.** `packages/plugin-host` (`@mdly/plugin-host`) has no Electron imports: manifest validation, sha256 manifest hash, shared `plugins-enabled.json`, discovery, no-shell process runner (process-group kill, 1 MB output cap, timeout), run log, tool catalog, screen parsing, first-party install. Electron main only wires it (`electron/pluginHostWiring.ts`).
2. **Consent = hash of the exact manifest bytes.** Enable stores the hash; a changed manifest is off until re-enabled. The enable file is shared with File Views: read-modify-write, atomic rename, never drop or rewrite another app's entries, refuse to overwrite an unreadable file. Consent is re-read from disk on every tool call.
3. **One tool table.** Plugin tools join `AGENT_TOOLS` as `<id>__<name>` through a tool source that is re-evaluated per request, so both adapters (loopback MCP server for `mdly mcp`, renderer WebMCP bridge) show them with no plugin code in core. Only plugins that are enabled with the current hash and hold `files.read` publish tools; built-in names always win; read-only and untrusted-content hints are set.
4. **Generic screens.** `contributes.sidebar[]` renders through one table screen (list run, declared columns, `open` drill-down, row `path` opens in the editor, `detail` card). No plugin-specific UI. Filtering and sorting run in a pure engine (`src/plugins/pluginScreenEngine.ts`) with time-sliced indexing and fixed-height virtual rows; 50k rows measured: filter about 3 ms, first text sort about 63 ms.
   Keys: Return drills down (or opens the file when the screen has no `open`); Cmd/Ctrl+Return opens the file.
5. **One home per shared plugin.** `IndieLibKit/plugins/skills` is the only copy. File Views links it in at build time; mdly stages it (`apps/desktop/scripts/stage-first-party-plugins.mjs`) into `Resources/plugins`, and installs it at launch with File Views' rules: keep settings and state, enabled on first install, re-approved on update, never re-enabled after the person turned it off.
6. **Settings > Plugins** lists plugins, requested permissions, enable/disable and last run status.

## Consequences
- A manifest edit in IndieLibKit re-approves the plugin in both apps; they must not ship different copies, or each launch would ping-pong the approval. The single home prevents that.
- Plugins run with the person's own permissions and are not sandboxed; the safeguards are consent per exact manifest, no shell, caps and timeouts.
- Plugin crash, hang or oversize output yields a failed run in the log, never a blocked app.
