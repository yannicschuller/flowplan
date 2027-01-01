# Flowlets – design note (#1318)

Flowlets are the next version of block extensions ("Block-Erweiterungen"):
custom blocks whose code Flowplan hosts itself, bindable to databases, with
the reader's rights. Inspired by Notion's custom blocks; the name is
Flowplan's own. This note covers the MVP (first PR) and how the later
phases of the epic fit in.

## Model

- A Flowlet is a row of `plugins` with `kind = 'bundle'` (v1 extensions keep
  `kind = 'url'` and work unchanged). It shares listing, the "Active"
  switch, removal and the editor's node (`pluginBlock`) with them.
- `plugin_versions(plugin_id, hash, manifest, files, size, …)`: one row per
  uploaded bundle, immutable, named by SHA-256 over the files (path, length,
  bytes in path order – `lib/flowlet-bundle.ts bundleHash`). The bytes are
  the uploaded ZIP, stored once per hash as the upload `flowlet-<hash>`
  (`lib/storage.ts`, so backups, S3 and cluster mode carry them). Files are
  served from an in-memory LRU of unpacked versions (64 MB).
- `plugins.active_version` picks the version that loads; only that one is
  served. `plugins.blocked` is the administrators' kill switch.
- `plugin_consents(plugin_id, hash, grants, approved_by, approved_at)`: the
  approved grants per version, workspace-wide.
- `groups.rights`: group permissions, for now `flowlets.create`.
- Schema 213 (`lib/db.ts migrateFlowlets`).

Any producer of a bundle – the settings' ZIP upload today; later the CLI,
the in-app editor and the AI – ends in `uploadFlowlet(user, { workspaceId,
flowletId?, zip })`, which validates, stores and records a version. The
CLI can call `POST /api/flowlets` with a write API token.

## Manifest v2 and protocol 2

`flowplan-plugin.json` with `"manifestVersion": 2` (`lib/flowlet-manifest.ts`):
`blocks` (with the `dataSources` they use), `dataSources` (typed properties),
`grants`, `size`, `settings`. Protocol `flowplan-plugin/2`
(`lib/flowlet-protocol.ts`) next to v1, with the SDK served at
`/ext/sdk/1/flowlet.js` + `flowlet.css` (`lib/flowlet-sdk.ts`). Breaking SDK
changes get `/ext/sdk/2/`.

## Security

- Serving (`app/ext/[...path]/route.ts`, `lib/flowlets.ts flowletFileResponse`):
  `sandbox allow-scripts` in the response's CSP (opaque origin even when the
  URL is opened directly), `default-src 'none'`, scripts/styles/fonts only
  from `<origin>/ext/<id>/<hash>/` and `<origin>/ext/sdk/1/` (no inline, no
  eval), images also `data:`/`blob:`, `connect-src` = approved network
  grants ∩ the administrators' list (or `'none'`), `form-action 'none'`,
  `base-uri 'none'`, `frame-ancestors 'self'` (or the app's origins when
  served from `FLOWPLAN_EXTENSION_ORIGIN`). `Access-Control-Allow-Origin: *`
  because the sandboxed document fetches scripts and fonts cross-origin;
  the files are code without credentials.
- Only into a frame: a request whose `Sec-Fetch-Dest` is `document`,
  `embed` or `object` gets 404, so a Flowlet cannot pose as a page of the
  instance (a fake sign-in) at its address.
- The bundle files need no session (the sandboxed frame's subresource
  requests carry no cookies anyway): anyone who knows
  `/ext/<uuid>/<sha256>/…` can fetch the code of an enabled Flowlet's active
  version. Code is not data; records only come through the authenticated
  records API.
- `FLOWPLAN_EXTENSION_ORIGIN`: an origin of its own for `/ext/` (added to
  the app's `frame-src`); the proxy answers nothing else there and strips
  cookies.
- The frame: `<iframe sandbox="allow-scripts">`, never `allow-same-origin`;
  messages checked for source (`event.source` is the frame, origin `"null"`),
  shape (zod), nonce, rate (60/s), grants and bound sources
  (`flowletPermissionError`).
- Records (`flowletRecords`): approved grant of the active version, bound
  database in the Flowlet's workspace, the reader can read the host page and
  the database (journal PIN, E2EE refused), mapped properties only, visible
  fields only (a mapped hidden field counts as unmapped), visible rows only
  (`visibleRows`); writes go through the `row.update` / `row.create`
  commands with all their checks (field write rules, row access, viewers,
  rules, workflows, live signal). No delete operation exists.
- Approval: needed before the frame loads; a later version whose grants are
  covered by the latest approval is approved automatically (optional grants
  only when chosen before); wider grants wait. Approving needs edit rights
  on the host page.
- Uploading: owners, or editors in a group with `flowlets.create` (never
  viewers, guests, read tokens or the demo). Managing versions: owners, or
  the creator while they keep the right.

## Start page widgets (#1496)

A Flowlet's block is also a widget kind `flowlet` of the start page
(`lib/home-layout-schema.ts`, `components/home/widgets.tsx`). Its config
holds `pluginId`, `blockType`, `label`, `bindings` (JSON text like a
block's `data-plugin-bindings`, checked with `bindingsSchema`) and `data` (the state, JSON text of at
most 4,000 bytes because it lives in the 24 KB layout). The layout keeps a
widget whose Flowlet is gone; the widget shows a placeholder then.

- Same frame, same bridge: `mountFlowlet` with `workspaceId` instead of
  `pageId`. No new message type, no CSP change.
- Which Flowlets: `GET /api/plugins?home=<workspace>` (`pluginsForHome`),
  the same rule as for a page (enabled, not blocked, Flowlets and the
  marketplace module on), members only, bundles only.
- The host is the workspace (`requireHost` in `lib/flowlets.ts`): records,
  bindings and context take `workspaceId` instead of `pageId` (exactly one).
  Reading needs membership; approving needs the editor role (never
  viewers, guests, read tokens, the demo). A page in a document only needs
  read rights on that page, so the scope of the records is the same: the
  reader's own rights on the bound database. `context` on the start page
  never has a page, even with `page.read`; `user.self` as on a page.
- The client treats viewers, guests and the editing mode as read-only
  (no state, record writes or bindings).
- State and bindings are saved with `home.config` (inline keys `data`,
  `bindings`). A workspace default layout (`home.default`) clears `data`.

## MVP limits and trade-offs

- Bindings are stored in the block (`data-plugin-bindings`) and sent by the
  host with each request. The server does not check that the binding is in
  the document: it only ever returns what the reader could read anyway.
- Subscriptions re-run the query on the workspace's live signal
  (`flowplan:workspace-changed`) for the bound database; no server push of
  record deltas yet.
- Updates use the record's current version with `base` = the stored values
  of the patched properties (last writer wins per property).
- View bindings apply the view's filter and sort.
- Not on published pages or share links: state, bindings and text are stripped
  there; a still picture stands in (part D).
- Hosted (app.flowplan.org): all plans, `FLOWLETS_NETWORK=off`.

## Phases for 0.16.0 (contract)

Built in parallel; this section is the contract between the parts. The
rules of the MVP stay: a Flowlet acts with the rights of the person in front
of it, never more; nothing can delete a record; every new power is a grant
somebody approved; encrypted spaces stay out.

**An older version ignoring `plugin_versions.draft_by` would list a draft as a
version, not load it: only `plugins.active_version` loads.**

### Versions, editor, AI (part A)

- `plugin_versions.draft_by` = the author's id: a working copy
  (`lib/flowlet-drafts.ts`). Only that person may load, preview, change,
  publish or delete it; it is never `active_version`, never approved for
  others and never in lists of others. At most one draft per person and
  Flowlet; saving replaces it and names the one it replaces, so another tab
  or the AI is never overwritten blindly (409). A draft does not count to the
  50 versions. Not with API tokens, not in the demo, not for a blocked
  Flowlet.
- A draft's `hash` is a random name, not the SHA-256 of its files: `(plugin_id,
  hash)` is the key, and a draft may equal a version or somebody else's draft.
  Publishing therefore stores a new row under the real SHA-256, with `note`
  and the draft's `source`, may activate it, and deletes the draft.
  `versionOf` finds published versions only, so nothing written for versions
  ever meets a draft.
- A Flowlet begun in the editor is a `plugins` row without `active_version`:
  it exists for its author alone, does not count to the workspace's 50 and is
  gone when its draft is discarded. At most 5 per person and workspace.
- A draft's files: `/ext/draft/<token>/<flowlet>/<draft>/…` (the frame has no
  cookies). The token is `<end>.<signature over author, Flowlet, draft, end>`,
  five minutes, fetched by the author's session for each run. On every request
  the author's right, the account, the module and the block are checked again.
  `no-store`, `no-referrer`, never as a document, never the network.
- A block may pin a version (`data-plugin-version`): it loads that one while
  it exists and either asks for nothing or has an approval **of its own** –
  one carried over is not enough, so nobody can start a version by pinning it
  that was never activated and approved. Else the active one with a notice.
  Home widgets follow the active version.
  Its records, context, events and still picture go by the pinned version too.
- The editor (settings, and "Edit" at a block for its managers): file list,
  code, manifest, live preview in the usual sandbox with sample records made
  from the manifest's data sources in the browser (`lib/flowlet-samples.ts`).
  A database the author binds there is read with the author's rights and
  never written. The preview answers a fixed list of messages; every other
  one, also of later protocol parts, is refused and never reaches the server.
- AI (`lib/ai/flowlet-builder.ts`, AI feature `flowlets`): produces changed
  files, which become the draft with `source = 'ai'` (kept through later edits
  by hand). The model gets the description, the names and types of the
  properties of a database the person picks (those they may see and the AI may
  read), the SDK's reference and the current files; never records or options.
  Its answer is checked like an upload, all `network:` grants are taken out,
  also those the draft had before, and the version number is kept. Nothing is
  published or approved without the person seeing code and permissions.

### Actions, events, CLI (part B)

- `actions` in the manifest are data, not code: create or update one record
  of a bound source. Run by the server as a person: the workflow step
  "Flowlet action" (`action.flowlet.run`, as the workflow's runner) and the
  MCP tools `list_flowlet_actions` / `run_flowlet_action` (as the token's
  person, write tokens only). The binding is chosen in the step, or named in
  the tool call. Both call `runFlowletAction` (`lib/flowlet-actions.ts`),
  which goes the way of `flowletRecords`, pinned to the version the action
  was read from. Guests are refused: the step and the tools have no page
  shared with them as their host.
- `events` + grant `workflow.trigger`: message `event.emit { event, values }`
  (`flowlet.emit`, `POST /api/flowlets/events`), checked against the
  manifest, not in read-only frames. 10 per minute and block in the page; the
  server knows no block and counts 10 per minute, person, Flowlet and page
  (or start page). Only where the person may edit; never guests, the demo or
  encrypted spaces. The answer never says whether a workflow listens.
- An event starts the workflows with the trigger "Flowlet event"
  (`trigger.flowlet.event`) of that Flowlet and event in the page's
  workspace, limited by the trigger's scope (workspace, space, below a page);
  an event of the start page fits the whole workspace only. The runner must
  be able to read the page, as for every trigger. The values count as data
  from outside (`lib/workflows/provenance.ts`).
- Loops: what an action writes carries the run that wrote it, so the existing
  protection holds (not by its own changes, at most 5 deep). A round trip
  through a frame (action → subscription → `event.emit`) starts a new chain:
  only the limits per minute (events, runs) bound it. The docs and SKILL.md
  tell authors to report what people did, never what a subscription says.
- CLI `flowlet` in `sdk/flowlet-cli`: `init`, `dev`, `check`, `pack`,
  `publish` (`POST /api/flowlets`, API token from the environment or a
  prompt, never an argument; only to a server named in the call or the
  environment, never one a file in the folder names) and a `SKILL.md`. `dev`
  serves the folder with the same CSP and a mock host with sample records.
  No dependencies: `scripts/flowlet-cli.mjs` bundles the server's rules
  (`lib/flowlet-rules.ts`, manifest, protocol, SDK) into its `dist`;
  `tests/flowlet-cli.test.ts` checks that they match.

### Surfaces (part C)

- `blocks[].surfaces`: `page`, `home` (both the default when left out),
  `dashboard`, `database` (a view type "Flowlet"; the view's filter, sort and
  search are applied by the server, the first data source is bound to the
  view), `record` (the same view's block in every record, below the
  properties, when the view says so: `view.flowletInRecords`), `whiteboard`
  (an element with a frame). `context.surface` names it.
  It decides where a block is offered; one placed already keeps running when
  a later version drops the place.
- What a tile, a view (`view.flowlet`) and an element store: `pluginId`,
  `blockType`, `label`, `bindings`, `data` (`lib/flowlet-surfaces.ts`), the
  state at most 16 KB because every reader loads it with the page. State and
  bindings change only through `dashboard.flowlet` and `database.flowlet`
  (editors; the latter does not raise the database's version):
  `dashboard.save` and `database.update` keep what is stored.
- In a record (`record`, #2092) the host binds the first data source to the
  database without the view (its filter may leave the record out) and sends
  the record's id with each query: the answer holds that record alone, or
  none when the reader may not see it. The state is the view's; `state.set`
  and `state.patch` answer `read-only`. Not in linked databases, and nothing
  shows where the Flowlet is missing.
- A whiteboard element is `type: "embed"` without `src` and `url`, with
  `flowlet`, `flowletBindings`, `flowletData`: older clients keep it and draw
  a placeholder. Its frame gets the pointer only after "Use"; the state is
  written outside the board's undo.
- Host is always the page that holds the block (`requireHost`): the
  dashboard, the database, the board. Records stay limited to the reader.
  Not in linked databases (their views are not views of the database).
- Without an account there is no frame: share links get `{ label }` alone.
  Displays leave Flowlets out. The AI never gets a tile's state or bindings.
- Copies: bindings follow databases copied along, others are cleared, as in
  documents; the state stays. No still pictures (part D) for tiles, views and
  elements.
- Bindings to a view apply its sort as well; the Flowlet's own sort wins.
- `live.send { data }` (at most 2 KB, 10 per second) / `live.message
  { from: { id }, data }` with the grant `live`: to the other people who have
  the same block open, never stored, `id` random per frame. The block's state
  stays the stored, shared one. A room is Flowlet, page (and
  record, for a block in a record's content) and block id
  (`POST /api/flowlets/live`, `lib/flowlet-live.ts`); the server checks the
  grant and the right to read the page and the record for sender and receivers, at most
  100 frames per room. Viewers may send. Not with API tokens, in the demo, in
  encrypted spaces or on the start page (there `live.send` does nothing).

### Snapshots, templates (part D)

- The host asks the frame with `snapshot.request { id }`; the frame answers
  with the request `snapshot.set { id, snapshot }` (grant `snapshot`): a tree
  `{ parts: [...] }` of plain parts (`text`, `heading`, `list`, `table`,
  `bars`, `image` as a PNG/JPEG/WebP data URI of at most 4,096 pixels per
  side), at most 100 KB and 100 parts, 5 pictures; or `null` for none. Never
  HTML, no unknown keys (`lib/flowlet-snapshot.ts`). Refusals: `not-requested`
  without a request of the host (a frame never stores one by itself),
  `read-only`, `not-granted`, `bad-snapshot`. SDK:
  `flowlet.snapshot.provide(fn)`.
- A snapshot shows what its taker could see. It is therefore not part of the
  document but a row of `flowlet_snapshots` per page (or record) and block,
  written only by `POST /api/flowlets/snapshot`: edit rights on the page, the
  approved grant, the tree checked again on the server. No API tokens, no
  demo, no locked pages, no encrypted spaces, only documents, journals and
  records. A snapshot in pasted HTML or in a forged change to the document
  does nothing.
- It is taken only in a dialog that says who will see it and shows it first:
  with "Refresh still picture" in the block's caption, or offered after a page
  was published. The same dialog removes it.
- Published pages, share links, PDF, Markdown, HTML, print and Word show the
  stored snapshot, never the frame, while the Flowlet is switched on, not
  blocked and of the page's workspace. Without one: the name and "Only in
  Flowplan". State, bindings and search text of a block never reach a public
  page; what a guest edits through a link keeps them for the members. In a
  person's own export the search text follows the placeholder.
- Copies, templates and imports keep the block with its state; bindings follow
  databases copied along (only the database's id changes: copies keep view and
  property ids), others are cleared. Snapshots stay behind, as the copy is a
  page of its own. Record templates and duplicated records stay in their
  database's workspace and keep their bindings.

### Marketplace (part E)

- Kind `flowlet` in flowplan-marketplace: the package holds the ZIP; the scan
  reports files, grants, network domains, suspicious code; an administrator
  approves. The approved version is signed with Ed25519 over
  `flowplan-flowlet/1\n<slug>\n<version>\n<hash>\n<publisher>`: the package's
  address, its version number there (an integer), the hash of the bundle's
  files (`bundleHash`, the version's identity here too) and the author's
  handle – the publisher Flowplan shows, which would otherwise be a claim of
  an unsigned file. The private key is only in the marketplace's environment.
- The package's `template.json` carries it as `marketplace.flowlet`
  `{hash, key, signature}`: `key` is the first 16 hex digits of the SHA-256 of
  the public key (SPKI DER), `signature` is base64. The signed values come from
  `marketplace.slug`, `marketplace.version` and `author.handle`. Name, author
  name and address in `template.json` are not signed: Flowplan shows the
  manifest's name, the handle and the address made from the slug.
- The server knows the public keys (`FLOWPLAN_MARKETPLACE_KEYS` replaces the
  built-in list; SPKI DER as base64, several with commas), hashes the files
  itself, checks the signature over that hash before it stores a version with
  `source = 'marketplace'`, and keeps the files only, not the ZIP around them.
- `plugins.marketplace` keeps the slug, the publisher and the highest version
  number the Flowlet ever had: a lower one is refused (also after the higher
  one was deleted), as is another publisher. `plugin_versions.signature` keeps
  each version's own, so one uploaded by hand never shows a publisher.
- An update is offered, never installed by itself: it adds a version that a
  person activates; wider grants need an approval. Installing needs the right
  to create Flowlets, an update the right to manage that one.
- Official Flowlets: plain files in `official-flowlets/<id>/`, with what they
  share in `_shared/`. `npm run marketplace-official -- <seed folder> --only
  flowlet` packs them; the marketplace signs them when it starts.
- Blocking a marketplace Flowlet blocks its slug on the whole instance and
  refuses later installs, also after it was removed. A package withdrawn in the
  marketplace is no longer handed out; what is installed stays (the server
  only looks for newer versions, lib/flowlet-updates.ts), so the block is what
  stops it.
- Without a key configured, nothing can be signed or installed from there:
  closed, not open.
