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
ssh <mac-host> "$L" watch ~/notes/plan.md     # or --open | --workspace <folder>

# Register the app's MCP tools with Claude Code over ssh:
claude mcp add mdly -- ssh <mac-host> /Applications/mdly.app/Contents/Resources/cli/mdly mcp
```

Optional: `ln -s "$L" /usr/local/bin/mdly` on that Mac (the launcher follows symlinks).

## Watching a folder or a saved view

```bash
mdly watch --folder ~/notes/specs            # every doc below it, recursive
mdly watch --view "Review"                   # the docs the view's filter matches now
mdly watch --view Review --in ~/notes        # pick the workspace when two have that view
```

- Reports **edits** by people (in-app saves; teammates' changes pulled by cloud
  sync) plus comments, replies and "Send to agent". Agent writes (files you
  edit, MCP tools) are never reported, so you are not woken by your own work.
  Edits are only sent to `--folder` / `--view` watchers (`doc.changed` events);
  the other scopes stay as before.
- **Batched**: at most one line per ~5 s:
  `{"type":"scope.batch","scope":"view \"Review\"","docs":[{"path":"...","edit":2,"comment":1,"reply":0,"sent":0}],"eventIds":[...],"message":"..."}`.
  Read edits from the file, comments with the MCP tools `list_threads` / `read_thread`.
- A view's membership is evaluated by the app (its own view engine), so
  `--view` needs mdly running with that workspace open; it re-evaluates as
  docs change. Name lookup is case-insensitive; an id always works.
- A renamed/deleted folder or view prints `{"type":"scope.ended","message":...}`
  and exits.
- **Over ssh**: works like the other scopes (`ssh <mac> "$L" watch --view Review`);
  the process runs on the Mac, output comes back over stdout.

### Over MCP: `watch_scope` (woken in your herdr pane)

`watch_scope {scope: "folder"|"view", target, name?}` records you as a watcher of
the folder/view, with your herdr pane (found from the MCP connection on the Mac;
from another machine pass `meta: {herdrPaneId, sshHost}` and the app types via
`ssh <sshHost> herdr pane run`). Watches are stored per workspace
(`.mdly/agent-hook/scope-watches.json`) and survive an app restart. mdly types
one batched line per pane per ~5 s; overlapping watchers each get theirs; a
closed pane drops the watch; a renamed/deleted folder or view ends it with a
message. `{action: "list"}` and `{action: "unwatch", id}` manage them; the owner
sees and removes them in the view's right-click menu ("Watching agents").
"Send to agent" on a doc without a file-level watcher goes to the scope
watchers covering it; with none, the bar still says "No agent listening".

## Agent info (`--meta`) and the remembered agent

`mdly watch` registers a subscriber; the app shows "Send edits to agent" on every
doc it covers. mdly also **remembers** the last agent per (name, machine, scope)
in `<appData>/agent-hook/remembered/` and never expires it, so the button stays
after the watch ends ("Claude (<linux-host>) · last seen 2h ago", grey dot).

Attach opaque pointers so a harness can find the agent later:

```bash
ssh <mac-host> "$L" watch ~/notes/plan.md --name Claude --machine <linux-host> \
  --meta herdrPaneId=w2:p1 --meta sshHost=<linux-host>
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
a **theindie plugin spec event** (IndieLibKit `spec/plugins/README.md`, app
`mdly`) to `<appData>/agent-hook/webhook.json`'s URL (`<appData>` =
`~/Library/Application Support/mdly`), read on every send; no restart. Point it
at a spec HTTP event sink, e.g. Agent Bar's dashboard:

```json
{ "url": "http://127.0.0.1:4711/api/hooks/event", "token": "optional" }
```

The sink runs the enabled plugins for the event; **agent-relay** types one line
into the doc's agent (its herdr pane). `token` is sent as
`Authorization: Bearer <token>`. Timeout 3 s. A failure never fails the send:
the toast says "Saved ... for the agent; webhook failed: ...". Body (pointers
only: no diff, no comment text; read the events in `paths.events` by
`sent.eventIds`):

```json
{
  "event": "doc.sent", "v": 1, "app": "mdly",
  "eventId": "91ab...", "occurredAt": "2026-11-30T10:00:00.000Z",
  "item": { "id": "plan-1a2b3c4d5e6f7a8b", "tags": [] },
  "sent": { "changes": 3, "comments": 2, "eventIds": ["6f0c...", "91ab..."] },
  "paths": {
    "document": "/Users/me/notes/plan.md",
    "events": "/Users/me/notes/.mdly/agent-hook/plan-1a2b3c4d5e6f7a8b.events.jsonl"
  },
  "agent": { "herdrPane": "w2:p1", "host": "<linux-host>" }
}
```

- `item.id`: the doc key (the events file's stem). `eventId`: the newest event
  sent; `occurredAt`: its time.
- `sent.eventIds`: the `doc.edited` event first (when `changes` > 0), then the
  new comment/reply events in order.
- `agent` (optional): the newest live watcher of the doc, else the last
  remembered agent covering it, when its meta has `herdrPaneId` (`host` =
  its `sshHost`). Omitted otherwise; then no agent is woken.
- The old version-2 body (`type: "agent.send"`) and the dashboard's
  `/api/mdly/webhook` are gone.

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
{ "event": "item.property.changed", "v": 1, "app": "mdly", "eventId": "...", "occurredAt": "...",
  "item": { "id": "plan-1a2b3c4d5e6f7a8b", "tags": [] },
  "change": { "field": "review", "from": "needs-review", "to": "changes-requested" },
  "paths": { "document": "...", "events": "..." }, "agent": { "herdrPane": "w2:p1" } }
```

Values outside `^[A-Za-z0-9._/:-]{1,128}$` are sent as `null` (never free text);
a field name outside `^[A-Za-z0-9_-]{1,64}$` is logged but not posted.
`agent` is resolved like `doc.sent`. Agent writes (the agent editing the file
on disk, MCP tools) never emit `property.changed`, so setting `review` yourself
does not wake you. React to `changes-requested` (read the comments, revise, set
`review: needs-review` again) and stop on `approved` / `done`.

## From source

`pnpm --filter @hubble.md/cli build`, then `node packages/cli/dist/mdly.js <command>`.
The entry runs under any file name (it compares real paths, not the name).
