# mdly CLI

`mdly watch` streams a document's agent events (comments, "send edits to agent",
suggestion accept/reject) as JSON lines; `mdly mcp` is a stdio MCP server that
relays to the running app. Both use only stdin/stdout, so they work over plain `ssh`.

## Bundled in the app (no node needed)

Every packaged `mdly.app` ships the CLI at `Contents/Resources/cli/`: `mdly.js`
(a self-contained bundle, built by `apps/desktop/scripts/bundle-cli.mjs`) and a
`mdly` launcher that runs it with the app's own Electron as node.

```bash
L=/Applications/mdly.app/Contents/Resources/cli/mdly

# From another Mac, watch a note on the Mac running mdly:
ssh mbp-m4 "$L" watch ~/notes/plan.md     # or --open | --workspace <folder>

# Register the app's MCP tools with Claude Code over ssh:
claude mcp add mdly -- ssh mbp-m4 /Applications/mdly.app/Contents/Resources/cli/mdly mcp
```

Optional: `ln -s "$L" /usr/local/bin/mdly` on that Mac (the launcher follows symlinks).

## Agent info (`--meta`) and the remembered agent

`mdly watch` registers a subscriber; the app shows "Send edits to agent" on every
doc it covers. mdly also **remembers** the last agent per (name, machine, scope)
in `<appData>/agent-hook/remembered/` and never expires it, so the button stays
after the watch ends ("Claude (oracle) · last seen 2h ago", grey dot).

Attach opaque pointers so a harness can find the agent later:

```bash
ssh mbp-m4 "$L" watch ~/notes/plan.md --name Claude --machine oracle \
  --meta herdrPaneId=w2:p1 --meta sshHost=oracle
```

`--meta key=value` is repeatable. `HERDR_PANE_ID`, `HERDR_TAB_ID` and
`HERDR_WORKSPACE_ID` are captured automatically as `herdrPaneId`, `herdrTabId`,
`herdrWorkspaceId` when set (an explicit `--meta` wins). Over ssh those env vars
are usually absent, so remote agents pass them with `--meta`. The MCP tool
`watch_events` takes the same thing as an optional `meta` object.

## "Send to agent" and the webhook

The button sends everything new since the last send: the doc's word changes
(recorded as one `doc.edited` event, only if there are any) plus the human's
comments and replies (`comment.added` / `comment.replied`, origin `user`) after
the per-doc "last sent" cursor (`.mdly/agent-hook/<doc>.sent.json`). Nothing new
= nothing recorded, no webhook. Before the first send, comments made before the
agent last saw the doc are not counted.

mdly never wakes an agent itself. When a send records something, the app POSTs
to a webhook if `<appData>/agent-hook/webhook.json` exists (`<appData>` =
`~/Library/Application Support/mdly`). It is read on every send; no restart.

```json
{ "url": "http://127.0.0.1:4800/mdly", "token": "optional" }
```

`token` is sent as `Authorization: Bearer <token>`. Timeout 3 s. A failure never
fails the send: the toast says "Saved ... for the agent; webhook failed: ...".
Body, version 2 (pointers only: no diff, no comment text; read the events in
`eventsFile` by `eventIds`):

```json
{
  "version": 2,
  "type": "agent.send",
  "at": "2026-11-30T10:00:00.000Z",
  "eventIds": ["6f0c...", "91ab...", "c3d4..."],
  "changes": 3,
  "comments": 2,
  "path": "/Users/me/notes/plan.md",
  "doc": "plan.md",
  "workspaceRoot": "/Users/me/notes",
  "eventsFile": "/Users/me/notes/.mdly/agent-hook/plan-1a2b3c4d5e6f7a8b.events.jsonl",
  "watching": false,
  "agent": {
    "id": "a1b2c3", "name": "Claude", "machine": "oracle",
    "scope": { "kind": "file", "path": "/Users/me/notes/plan.md" },
    "host": "mbp-m4", "pid": 4242,
    "startedAt": "...", "heartbeatAt": "...",
    "meta": { "herdrPaneId": "w2:p1", "sshHost": "oracle" }
  }
}
```

- `eventIds`: the `doc.edited` event first (when `changes` > 0), then the new
  comment/reply events in order. `at`: time of the newest of them.
- `changes`: word-change count; `comments`: new comment/reply count.
- `watching`: a live watcher covers the doc right now. `agent`: the newest live
  watcher, else the last remembered agent covering the doc, else `null`.
- Version 1 (`type: "doc.edited"`, single `eventId`, edits only) is gone.

## Review flow: `property.changed` (no button needed)

Agent convention: a note that needs the owner's review gets front matter

```yaml
review: needs-review
agent: Claude        # who to wake; free text
```

The owner filters a saved view (board grouped by `review`; `create_view` with
`group_by: "review"`, `filters: ["agent"]`, or `"!review"` for "not set") and
moves cards, or picks a value in the note's properties dropdown. `review`
always offers `needs-review`, `changes-requested`, `approved`, `done` (empty
board columns shown).

Field settings live in `<workspace>/.hubble/schema.json` (all keys optional;
`review` is built in and applies without the file):

```json
{ "version": 1,
  "fields": { "review": { "options": ["needs-review", "changes-requested", "approved", "done"],
                          "notifyAgent": true },
              "stage":  { "options": ["draft", "final"] } } }
```

`options` are offered first, then values found in notes. `notifyAgent`
(default true for `review` only): when a **human** changes the field in the
app (board move, properties dropdown, any in-app save), mdly appends at once

```json
{ "v": 1, "type": "property.changed", "origin": "user", "doc": "plan.md",
  "field": "review", "from": "needs-review", "to": "changes-requested", "by": "human", ... }
```

to the doc's events file and POSTs the webhook (if configured) immediately:

```json
{ "version": 2, "type": "agent.property_changed", "at": "...", "eventIds": ["..."],
  "field": "review", "from": "needs-review", "to": "changes-requested", "by": "human",
  "path": "...", "doc": "...", "workspaceRoot": "...", "eventsFile": "...",
  "watching": false, "agent": { ... } }
```

`agent` is resolved like `agent.send`. Agent writes (the agent editing the file
on disk, MCP tools) never emit `property.changed`, so setting `review` yourself
does not wake you. React to `changes-requested` (read the comments, revise, set
`review: needs-review` again) and stop on `approved` / `done`.

## From source

`pnpm --filter @hubble.md/cli build`, then `node packages/cli/dist/mdly.js <command>`.
The entry runs under any file name (it compares real paths, not the name).
