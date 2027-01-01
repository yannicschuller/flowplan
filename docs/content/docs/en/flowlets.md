---
keywords: flowlet, custom block, extension, sdk, developer, bindings
---

# Flowlets

Flowlets are your own blocks whose code Flowplan hosts itself: a task list bound to a database, a voting board, a small dashboard. You upload a Flowlet as a ZIP, insert it with `/Flowlet`, bind it to a database – and it reads and changes records, always only with the rights of the person reading.

{since=0.16.0} Flowlets are the next version of [block extensions](/plugins): those keep working unchanged on their own address, Flowlets need no server of their own.

Instead of uploading a ZIP you can also write a Flowlet in the [Flowlet editor](/flowlet-editor), with a live preview, versions and AI.

## Upload a Flowlet {since=0.16.0}

::: steps

1. Under **Settings → Block extensions → Flowlets** choose **Upload ZIP**. Allowed are the workspace's owners and members of a group with the permission **Create Flowlets** (**Settings → Groups & permissions →** a group → **Group permissions**).
2. Flowplan checks the ZIP and shows the Flowlet as a card: its blocks, what it asks for, its network access and its versions.
3. **Upload a new version** adds a version. Versions never change and are named by the SHA-256 of their files; **Activate** switches which one loads, **Delete** removes an inactive one.

:::

**Active** switches a Flowlet off: its blocks then only show their text and its files are no longer served. The trash icon removes it with all its versions.

Ready-made Flowlets by others are in the [marketplace](/marketplace#flowlets): reviewed, signed and taken over with one click. You can publish your own there too.

## Insert, approve and bind {since=0.16.0}

::: steps

1. In a page type `/Flowlet` and pick a block.
2. The block lists what the Flowlet asks for. **Allow** approves it for this version – once for the workspace. Optional permissions (such as seeing your name) only count when ticked. Viewers see a note until someone who may edit the page approves. Guests approve nothing, not even on pages they may edit. {since=0.17.1}
3. **Data sources** in the block's caption: per data source choose a database, optionally a view (its filter and sort apply) and for each property the Flowlet declares a property of the database. Properties of the same name are suggested.

:::

A later version that asks for nothing more loads without asking. One that asks for more waits for a new approval and does not load until then.

## On the home page {since=0.16.0}

A Flowlet's block also works as a [home page widget](/home-widgets#flowlets): under **Customise → Add widget** each block of the workspace's Flowlets is a tile in the group **Flowlets**. The widget runs in the same frame with the same checks as in a document, and the approval is the same one, once per version for the workspace.

What differs from a page:

- There is no page: a Flowlet with `page.read` learns no title on the home page. `user.self` shows your own name, as in a document.
- Records are read and changed with your rights only. Data sources are bound in the widget itself; the binding is part of your home page.
- Its state is stored in your home page layout, at most 4,000 bytes. A workspace default layout passes on the Flowlet and its bindings, never the state.
- Approving there and changing records or state needs edit rights in the workspace; viewers and guests only read.

Removed, switched off or blocked, the widget shows a short note instead and keeps its settings until the Flowlet is back.

## On dashboards, in databases and on whiteboards {since=0.16.0}

A Flowlet names the places each of its blocks is made for; it is offered only there. The approval, the frame and your rights are the same everywhere.

| Place | How to add it |
| --- | --- |
| [Dashboard](/dashboards) | **Edit → Add tile**, type **Flowlet**. |
| Database | **Add view → Flowlet**. The view itself is the first data source: its filter and sort, your own filters and the search apply before the Flowlet gets the records. Which property is which is set under **Data sources**. |
| Record | In the settings of a Flowlet view: **Show in every record too**. Offered when the Flowlet is made for it. {since=0.18.0} |
| [Whiteboard](/whiteboards) | **+ → Flowlet** (on phones under **More tools**). |

- **In a card** of the home page or a dashboard, the border and the title belong to the card. If your Flowlet shows a heading of its own, hide it there: `flowlet.context()` names the place as `surface` (`home`, `dashboard`). {since=0.17.0}
- **In a record** the Flowlet stands below the properties and gets this record alone, whatever the view filters. It uses the settings of the view; they are changed there. {since=0.18.0}
- **On a whiteboard** the Flowlet only shows until you press **Use** or double-click it: panning, zooming, selecting and the Pencil stay the board's. **Esc**, a click elsewhere or another tool ends it. Flowlets out of sight are unloaded after a few seconds, and at most 12 run at a time.
- **State** is at most 16 KB per tile, view or element. Changing it needs edit rights on the page; on a whiteboard it is no undo step of the board.
- **Without an account** there is no frame: visitors of a link or publication see at most the Flowlet's name; [still pictures](/flowlet-still-pictures) exist only for blocks in documents and records. [Displays](/displays) leave Flowlets out. Flowlet views do not exist in linked databases.
- An older app shows a placeholder and keeps the settings.

## What a Flowlet may do – and what not {since=0.16.0}

| Permission | Meaning |
| --- | --- |
| `records.read` | Read records of the bound databases – only the mapped properties. |
| `records.subscribe` | Hear when these records change. |
| `records.update` | Change mapped properties of records. |
| `records.create` | Create records. |
| `snapshot` | Provide a [still picture](/flowlet-still-pictures) for published pages and exports when someone asks for it. |
| `page.read` | The title of the page the block is on. |
| `workflow.trigger` | Start [workflows](/flowlet-development#events) with the events the manifest declares. |
| `user.self` | The reader's id and name – optional, only when ticked. |
| `live` | Short messages to others who have the same block open. |
| `network:https://…` | Requests to this origin (see below). |

Deleting records is not possible – there is no such permission.

Everything runs with the reader's rights: private records and properties with a read rule are never sent, properties a person may not change stay unchanged, viewers only read. The block's own state (at most 64 KB) is stored in the page and changed only by people with edit rights. A Flowlet does not run on [published pages](/publishing), in links and in exports: its [still picture](/flowlet-still-pictures) stands there.

### Security model

- The files come from `/ext/<flowlet>/<version>/…` with a policy of their own: `sandbox allow-scripts` (an anonymous origin – no cookies, no storage, no access to the page around it), served only into a frame, never as a page of its own in a tab; scripts, styles, pictures and fonts only from the version's path and the SDK's, no forms, framed only by Flowplan.
- The frame has `sandbox="allow-scripts"` and never `allow-same-origin`. Every message is checked for its sender, its shape and the nonce of the handshake; more than 60 per second are dropped.
- The server checks every record request again: the approved permissions of the active version, the bound database in the same workspace, the mapped properties and the reader's rights.
- Opening an address always asks the reader first and shows it in full.

### Network access

Off by default. A Flowlet reaches an origin only when its manifest asks for it, the approval covers it and the administrators list it under **Settings → Instance → Extensions & domains → Flowlets → Allowed network origins**. `FLOWLETS_NETWORK=off` keeps every Flowlet off the network, `FLOWLETS=off` switches Flowlets off entirely. There, administrators also **Block** a single Flowlet for the whole instance.

`FLOWPLAN_EXTENSION_ORIGIN` (e.g. `https://ext.example.org`) serves the files from an origin of their own as well; that host then answers nothing but `/ext/`. See [configuration](/configuration-integrations#integrations).

## Limits {since=0.16.0}

| What | Limit |
| --- | --- |
| ZIP | 5 MB |
| Files | 200, each at most 2 MB, 10 MB unpacked |
| File types | `html`, `js`, `mjs`, `css`, `json`, `map`, `txt`, `md`, `svg`, `png`, `jpg`, `gif`, `webp`, `avif`, `ico`, `woff`, `woff2`, `wasm` |
| Versions | 50 per Flowlet; 50 extensions and Flowlets per workspace |
| Records | 100 per page (50 by default), paged up to 10,000 |
| Block state | 64 KB (16 KB on dashboards, in database views and on whiteboards; 4,000 bytes in a home page widget) |
| Live messages | 2 KB each, 10 per second and block, 100 frames per block |

## For developers: build a Flowlet {since=0.16.0}

A complete example – a task list that reads, ticks off and creates – is in the repository under `examples/flowlet-tasks/`. Zip the folder's files and upload them. Easier is the [command line tool](/flowlet-development#the-command-line-tool), with a preview and checks.

### The manifest

`flowplan-plugin.json` at the top of the ZIP (a single folder around everything is fine):

```json
{
  "manifestVersion": 2,
  "name": "Task list",
  "version": "1.0.0",
  "entry": "index.html",
  "blocks": [{ "type": "tasks", "label": "Task list", "icon": "✅", "dataSources": ["tasks"] }],
  "dataSources": {
    "tasks": {
      "name": "Tasks",
      "properties": {
        "title": { "name": "Title", "type": "text", "required": true },
        "done": { "name": "Done", "type": "checkbox", "required": true }
      }
    }
  },
  "grants": ["records.read", "records.subscribe", "records.update", "records.create"],
  "size": { "height": 220, "maxHeight": 800 }
}
```

| Field | Rule |
| --- | --- |
| `manifestVersion` | Always `2`. |
| `name`, `version`, `description`, `size`, `settings` | As for [block extensions](/plugins#the-manifest). |
| `entry` | Path of the page in the bundle; a block may have an `entry` of its own. |
| `blocks[].dataSources` | The data sources the block uses (default: all). |
| `blocks[].surfaces` | Where the block can be used: `page`, `home` (both by default), `dashboard`, `database`, `record` (with `database`, from 0.18.0), `whiteboard`. |
| `dataSources` | Up to 5, each with `name` and 1–30 `properties` of the types `text`, `number`, `checkbox`, `select`, `multiSelect`, `date`, `url`, `person`. |
| `grants` | The permissions above; record permissions need a data source. |
| `actions`, `events` | For workflows and AI assistants: [Develop Flowlets](/flowlet-development). |

### The SDK

Include the SDK and its stylesheet, which Flowplan serves next to every Flowlet:

```html
<link rel="stylesheet" href="/ext/sdk/1/flowlet.css" />
<script src="/ext/sdk/1/flowlet.js"></script>
<script src="app.js"></script>
```

No inline scripts or styles: the policy only allows files. The stylesheet brings classes (`fp-button`, `fp-input`, `fp-card`, `fp-muted`) and Flowplan's design tokens as CSS variables (`--fp-bg`, `--fp-text`, `--fp-accent`, `--fp-border` …) that follow light and dark mode, contrast and the workspace's accent.

{since=0.18.0} **Padding:** the frame around a Flowlet has none, your stylesheet gives it: `body { padding: 12px; }`. On the home page and dashboards the card already has some, `2px` is enough there; `info.context.surface` from `flowlet.ready` names the place (`home`, `dashboard`). The template for new Flowlets and the example bring both.

| Call | What it does |
| --- | --- |
| `flowlet.ready` | Promise of the handshake: `blockType`, `readOnly`, `grants`, `settings`, `context`, `bindings` (per data source `bound` and the mapped `properties`), `data`. |
| `flowlet.on("data" \| "context", fn)` | Block state changed elsewhere; theme, contrast or locale changed. Returns a function to stop. |
| `flowlet.state.get()`, `.set(data, text)`, `.patch(ops, text)` | The block's state. `ops`: `{ op: "set" \| "delete" \| "merge", path: [...], value }`. `text` goes into search. |
| `flowlet.records.query(source, query)` | `{ records: [{ id, values }], total, cursor, colors }`. `query`: `filter` (`{ join, rules: [{ property, op, value }] }`), `sort` (`[{ property, direction }]`), `limit`, `cursor`. `colors` names, per select property, the colour of the values in the answer (`{ kind: { Feast: "purple" } }`), in CSS `var(--fp-color-purple)`. {since=0.18.0} |
| `flowlet.records.subscribe(source, query, fn)` | Like `query`, then again on every change. Returns a function to stop. |
| `flowlet.records.update(source, id, values)`, `.create(source, values)` | The changed or new record. |
| `flowlet.emit(event, values)` | Reports an [event](/flowlet-development#events) to workflows. |
| `flowlet.live.send(data)`, `.on(fn)` | With permission `live`: a short message to the others who have the same block open; `fn` gets `{ from: { id }, data }`. |
| `flowlet.context()` | Theme, locale, `surface` (the place), and with permission `page` and `user`. |
| `flowlet.snapshot.provide(fn)` | The function that provides the [still picture](/flowlet-still-pictures#provide-a-still-picture). |
| `flowlet.openPage(id)`, `.openRecord(source, id)` | Opens a page or a record. A record shows over the current page {since=0.18.0}, unless its database opens records beside or as a page. |
| `flowlet.openUrl(url)` | Opens an `http(s)` address after the reader confirms. |
| `flowlet.toast(text, "info" \| "error")` | A short message in Flowplan. |

Live messages are for what passes – cursors, "is typing", a started timer. They are never stored, and `from.id` is a random id per open frame, not a person. What must last belongs in the state or in records.

Filter operators: `eq`, `neq`, `contains`, `not_contains`, `gt`, `gte`, `lt`, `lte`, `empty`, `notempty`, `checked`, `unchecked`, `any_of`, `none_of`, `before`, `after`. Only mapped properties can be filtered and sorted. Resizing happens by itself.

Without the SDK the frame speaks `flowplan-plugin/2` directly: after `init` (with the nonce) it answers `ready`; requests are `state.get`, `state.set`, `state.patch`, `context.get`, `records.query`, `records.subscribe`, `records.unsubscribe`, `records.update`, `records.create`, `event.emit`, `snapshot.set`, `page.open`, `url.open`, `live.send` and `toast`, each with an `id`; answers are `response` messages as in protocol 1.
