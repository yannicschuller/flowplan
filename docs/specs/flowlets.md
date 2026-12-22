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
  bytes in path order – `modules/flowlets/flowlet-bundle.ts bundleHash`). The bytes are
  the uploaded ZIP, stored once per hash as the upload `flowlet-<hash>`
  (`modules/platform/storage.ts`, so backups, S3 and cluster mode carry them). Files are
  served from an in-memory LRU of unpacked versions (64 MB).
- `plugins.active_version` picks the version that loads; only that one is
  served. `plugins.blocked` is the administrators' kill switch.
- `plugin_consents(plugin_id, hash, grants, approved_by, approved_at)`: the
  approved grants per version, workspace-wide.
- `groups.rights`: group permissions, for now `flowlets.create`.
- Schema 213 (`modules/platform/db.ts migrateFlowlets`).

Any producer of a bundle – the settings' ZIP upload today; later the CLI,
the in-app editor and the AI – ends in `uploadFlowlet(user, { workspaceId,
flowletId?, zip })`, which validates, stores and records a version. The
CLI can call `POST /api/flowlets` with a write API token.

## Manifest v2 and protocol 2

`flowplan-plugin.json` with `"manifestVersion": 2` (`modules/flowlets/flowlet-manifest.ts`):
`blocks` (with the `dataSources` they use), `dataSources` (typed properties),
`grants`, `size`, `settings`. Protocol `flowplan-plugin/2`
(`modules/flowlets/flowlet-protocol.ts`) next to v1, with the SDK served at
`/ext/sdk/1/flowlet.js` + `flowlet.css` (`modules/flowlets/flowlet-sdk.ts`). Breaking SDK
changes get `/ext/sdk/2/`.

## Security

- Serving (`app/ext/[...path]/route.ts`, `modules/flowlets/flowlets.ts flowletFileResponse`):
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
(`modules/shared/home-layout-schema.ts`, `modules/home/ui/widgets.tsx`). Its config
holds `pluginId`, `blockType`, `label`, `bindings` (JSON text like a
block's `data-plugin-bindings`, checked with `bindingsSchema`) and `data` (the state, JSON text of at
most 4,000 bytes because it lives in the 24 KB layout). The layout keeps a
widget whose Flowlet is gone; the widget shows a placeholder then.

- Same frame, same bridge: `mountFlowlet` with `workspaceId` instead of
  `pageId`. No new message type, no CSP change.
- Which Flowlets: `GET /api/plugins?home=<workspace>` (`pluginsForHome`),
  the same rule as for a page (enabled, not blocked, Flowlets and the
  marketplace module on), members only, bundles only.
- The host is the workspace (`requireHost` in `modules/flowlets/flowlets.ts`): records,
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
- View bindings apply the view's filter, not its sort.
- Not on published pages or share links (bindings are stripped there).
- Hosted (app.flowplan.org): all plans, `FLOWLETS_NETWORK=off`.

## Later phases (epic #1318)

- AI creation and the in-app editor: produce a ZIP (or a file map) and call
  `uploadFlowlet`; preview by activating a draft version for the author only
  (a `draft` flag on `plugin_versions`).
- CLI + local preview: `POST /api/flowlets` with a token; a dev mode that
  serves a local folder under the same CSP.
- Views and workflow triggers: new block kinds (`form factor` in the
  manifest), workflow node "Flowlet action" calling a declared handler.
- Public pages and snapshots: a `records.snapshot` grant rendering a static
  copy on publish; frames on the public host under `/ext/`.
- Versions and templates: version notes, rollback UI, Flowlets in page
  templates (bindings re-mapped on apply).
- MCP: expose a Flowlet's declared actions as tools.
- Marketplace: signed bundles (Ed25519 over the bundle hash), review in
  flowplan-marketplace, install = upload of the signed ZIP.
