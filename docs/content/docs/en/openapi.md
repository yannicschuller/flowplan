---
keywords: openapi, sdk, typescript, python, client, swagger
---

# OpenAPI and SDKs

Every instance describes its own API as an [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0) document:

- `GET /api/openapi.json` – the document. Its `servers` entry carries the instance's address (`APP_URL`).
- `/api/docs` – the same description for reading: every path by section, parameters, requests, answers and schemas.

Both are only available to signed-in people and with an API token (`Authorization: Bearer fp_…`, any scope); without signing in `/api/openapi.json` answers `401` and `/api/docs` asks to sign in. Instances that want to show the description publicly set `FLOWPLAN_PUBLIC_API_DOCS=true`; visitors then only see the major version (`0.x`) under `info.version`, signed-in people the exact one.

```sh
curl -H "Authorization: Bearer fp_…" https://flowplan.example.com/api/openapi.json > openapi.json
```

It lists every endpoint an API token may call: workspace and pages, search, files, imports and exports, webhooks, the MCP server and `POST /api/command` with a schema for each commonly used action (`page.create`, `row.create`, `row.update`, `webhook.delete` …) plus the list of all other actions. Each endpoint names its error codes (400, 401, 403, 404, 409, 413, 429) and the rate limits; calendar subscriptions and CalDAV are noted as external accesses with their own link.

Uploaded images have a placeholder: the answer of `POST /api/upload` names, under `placeholder`, the size the image is shown in (`w`, `h`) and a [ThumbHash](https://evanw.github.io/thumbhash/) (`hash`, base64) – a blurred preview in about 25 bytes. `GET /api/files/placeholders?ids=…` returns the same for up to 100 files and profile pictures (`avatar:<user ID>`), but only for files you may download; anything else is left out of the answer. For older files the placeholder is computed on the first request. Files of encrypted spaces never have one – the server cannot see their content.

Files too large for one request behind a proxy's body limit (Cloudflare: 100 MB) go in parts {since=0.13.2}: `POST /api/uploads` with name, size and the target (`purpose: "upload"` with the form fields of `POST /api/upload`, or `purpose: "import"`) checks the limits before anything is sent and answers with an id and the part size (50 MB). Each part follows with `PUT /api/uploads/{id}?offset=…` as the raw body; `GET /api/uploads/{id}` says how much has arrived, to resume after a dropped connection; `POST /api/uploads/{id}/complete` answers like `POST /api/upload` (for an import: an `upload` id for `/api/import/source` or `/api/import/zip`). Unfinished uploads are removed after 6 hours, `DELETE` cancels one; at most three are open per person.

A [new version](/media-library#versions-of-a-file) of a file uses the same `POST /api/upload` with `purpose=version` and `fileId` {since=0.17.0}. With `expectedVersion` Flowplan refuses (409) when someone else has changed the file meanwhile. `GET /api/files/{fileId}/versions` lists the versions, `?fileVersion=<ID>` downloads an earlier one, and `POST /api/files/{fileId}/versions/{versionId}/restore` restores it.

The document is built from the code: where the server validates input with `zod` (properties and views of a database, the actions, export options), the same schemas are used; the rest is described from the routes in `modules/api/openapi.ts`. A test keeps them together – every route under `app/api`, every action of `command()` and the SDKs.

## Clients

Two thin, dependency-free clients are generated from the document, in the source under [`sdk/`](https://github.com/yannicschuller/flowplan/tree/main/sdk):

- **TypeScript** (`sdk/typescript/flowplan.ts`): one file, ESM, built on `fetch`, with types for every answer and action. Copy the file into your project and you are done:

```ts
import { FlowplanClient } from "./flowplan.js";
const client = new FlowplanClient({ baseUrl: "https://flowplan.example.com", token: "fp_…" });
const { workspace, pages } = await client.bootstrap();
const { id } = await client.command({ action: "row.create", pageId: "<database ID>", cells: { title: "From the SDK" } });
```

- **Python** (`sdk/python/flowplan_client.py`): standard library only (`urllib`), Python 3.11 or newer, `TypedDict`s for the answers:

```python
from flowplan_client import FlowplanClient
client = FlowplanClient("https://flowplan.example.com", token="fp_…")
shell = client.bootstrap()
created = client.command({"action": "row.create", "pageId": "<database ID>", "cells": {"title": "From the SDK"}})
```

Methods are named after the document's `operationId` (`getPage` / `get_page`, `search`, `uploadFile` / `upload_file`, `markdownExport` / `markdown_export` …). Answers outside 2xx raise `FlowplanError` with the status, the server's message and, for 429, the time to wait. Each SDK comes with a README and an example script.

Both clients send an [`Idempotency-Key`](/api-and-webhooks#idempotency-key-retries-without-doubles) with every change on their own and retry by themselves – GET requests and changes after a network error, `429`, `502`, `503`, `504` or `409` while the first attempt still runs, twice by default (`retries`, `0` turns it off). Changes are retried with the same key and so applied once. To repeat an action later, pass your own key: `idempotencyKey` (TypeScript, in the options of a call) or `idempotency_key=` (Python).

If you build Flowplan yourself, `npm run sdk` regenerates the clients; the test `tests/openapi.test.ts` fails when the committed files no longer match the document.

## Tags and properties via the API

- `GET /api/tags?workspace=<id>` – the workspace's tags (`id`, `name`, `color`, `position`, `pages`, `records`: number of readable database records with the tag) and properties (`id`, `name`, `type`, `options`). `GET /api/tags/<tagId>?workspace=<id>` also returns the readable pages (`pages`) and records (`records`: `page_id`, `row_id`, `title`, `database`, `space_id`, `updated_at`, `tags`) with that tag.
- `GET /api/pages/<id>` contains `properties`: `tags` (tag IDs), `values` (by property ID) and `info` (created/changed at/by).
- `POST /api/command` with `page.properties`: `{ "action": "page.properties", "pageId": "…", "addTags": ["Customer"], "values": { "Status": "Open", "Budget": 1200 } }`. Tags and properties go by ID or name; `tags` replaces all tags, `addTags`/`removeTags` change them, `null` removes a value.
- `POST /api/command` with `page.collapseProperties`: `{ "action": "page.collapseProperties", "pageId": "…", "collapsed": true }` collapses the bar with tags and properties for you (`false` expands, `null` back to the default). Applies only to you, on all devices; read access to the page is enough.
- `pages.tag` adds or removes tags on up to 500 pages at once.
- Owners (for a space's tags and properties also that space's owners): `tag.save`, `tag.delete`, `tag.merge`, `tag.reorder`, `property.save`, `property.delete`, `property.reorder`. New tags (`tag.save` without `tagId`) with `spaceId` may also be created by members who may write in that space; without `spaceId` (or `null`) a new tag or property applies to the whole workspace (owners only).
- Scopes ([more](/page-tags#scope-workspace-or-space)): tags and properties in `GET /api/tags` carry `spaceId` (`null`: the whole workspace); `GET /api/tags/<id>?sameName=1` adds same-named tags of other spaces. `tag.scope`/`property.scope` (`{ workspaceId, tagId | propertyId, spaceId, resolve?: "block" | "copy" | "remove", mergeSameName? }`, owners only) change the scope, `meta.usage` (`{ workspaceId, kind, id, spaceId }`) shows the use outside the target first.
- Moving: `page.moveCheck` (like `page.move`) lists the tags and properties of the current space the destination lacks (`foreign`, with `sameName` and `candidates`). `page.move` and `pages.bulk` take the choice as `meta`: `{ "tags": { "<id>": { "action": "map", "to": "<id>" } }, "properties": { "<id>": { "action": "copy" } } }` or short `"auto"` (map to the same-named ones, else copy), `"copy"`, `"remove"`. Without a choice, `page.move` answers 409 instead of dropping values.
- Templates: `template.save` without `spaceId` belongs to the page's space, with `spaceId: null` to the whole workspace (owners; a space's tags: 409 or `spaceMeta: "remove"`). `template.dependencies` (`{ workspaceId, templateId, spaceId }`) lists what a template of another space brings (keys `tag:<name>`, `property:<name>`); `page.create`, `template.apply` and `template.copy` (`{ workspaceId, templateId, spaceId, meta? }`) take the choice as `meta`, `template.update` changes a template's scope with `spaceId`. `GET /api/templates` returns `space_id` and `space_name`.
- Text properties (except the title) hold inline Markdown – in `row.create`, `row.update`, `rows.bulk`, `rows.import`, when reading and in webhooks: `**bold**`, `_italic_`, `~~strikethrough~~`, `` `code` ``, `[label](https://…)` (http, https, mailto only), `\n` for a line break. Send plain text escaped: a backslash before `` \ * _ ~ ` [ ] ``. See [Formatted text](/database-properties#formatted-text).
- Database properties with the tags as options: in `database.update` a `multiselect` property with `"tagOptions": true` (the server sets its `options`). Cells hold tag names; a new name in `row.create`, `row.update` or `rows.bulk` creates the tag (members with edit rights, 403 otherwise); `rows.import` leaves out names that may not become tags. MCP lists such properties in `query_database` with `tagOptions: true`.
- In `GET /api/search`, `#tag`, `-#tag`, `name:value`, `OR`, `NOT`, parentheses, `created_by:`, `created:`, `type:`, `in:` and `title:` act as filters (parameter `tz`: the time zone for `today` and similar) (see [Search](/search-and-notifications#filter-by-tags-and-properties)). MCP clients get tags and values with `read_page` as frontmatter.

## Checking record values {since=0.16.1}

With an API token, `row.create` and `rows.import` refuse invalid values and unknown properties with `400`, as `row.update`, `rows.bulk` and the [MCP tools](/mcp-tools) do; before, `row.create` stored them. The message names the property, e.g. `Amount: …` or `Unknown property: foo`, and nothing is created. Refused are for example text in numbers, 31 February, an option that does not exist (`rows.import` adds it) and computed properties.

Equivalent spellings keep working: `"12.5"` for a number, a single name for a multi-select, `null` or `""` for empty. The keys in `cells` are property IDs.

## Record versions

`row.update` carries the `version` of the record you read. If the record changed since, the server answers `409` – unless you also send `base`: the values of the changed properties as you read them. Then the change applies as long as nobody else changed those properties meanwhile, and only a real conflict (someone changed the same property) gets the `409`. Answers to `row.update` and the other changes of a record (`row.move`, `row.schedule` …) include its new `rowVersion`; send that with the next change.

## Collections via the API

- `GET /api/collections?workspace=<id>` – your collections and those shared with the workspace, in your order: `id`, `name`, `icon`, `query`, `shared`, `mine`, `canEdit`, `ownerName`.
- `GET /api/collections/<id>?tz=Europe/Berlin&offset=0&limit=500` – runs a collection. It returns `collection`, `items` (`pageId`, `rowId`, `type`, `title`, `icon`, `spaceId`, `database`, `tags`, `createdAt`, `updatedAt`, `createdBy`, `creatorName`; most recently changed first, `limit` matches per page, default 500, at most 5000), `total`, `offset`, `nextOffset` (the `offset` of the next page, `null` on the last one), `truncated` (more pages follow) {since=0.9.6} and `encryptedLeftOut`. Matches always follow the permissions of the token's person.
- `GET /api/collections/preview?workspace=<id>&q=<query>` – the first 50 matches of a query that is not saved, and its canonical form (`query`).
- `POST /api/command`:
  - `collection.create` `{ workspaceId, name, query, icon?, shared? }`
  - `collection.update` `{ collectionId, name?, query?, icon?, shared? }`
  - `collection.delete` / `collection.restore` `{ collectionId }`
  - `collection.duplicate` `{ collectionId, name? }`
  - `collection.reorder` `{ workspaceId, order: [ids] }`
  The query is stored in its canonical form and returned as `query`. `search.save` and `search.delete` still work and create or delete collections.
- MCP: `list_collections`, `run_collection` (read), `save_collection`, `delete_collection` (write).

## Spaces and the sidebar via the API

> [!NOTE]
> Through the API the command `space.reorder` (`{ workspaceId, order: [spaceIds] }`) sets the order of the spaces you see in the sidebar; only workspace owners may do this. The answer lists the visible spaces in their new order.

> [!NOTE]
> Through the API, the command `sidebar.state` (`{ workspaceId, changes: { "<key>": true|false } }`) saves changes; the keys are `p:<page>` (expanded), `s:<space>` (collapsed), `g:favorites`, `g:collections` and `jo:`/`jc:` for journal folders. The bootstrap returns the state as `sidebar`.

## The page tree via the API {since=0.15.1}

For large workspaces the page tree can be read one level at a time instead of all at once with the bootstrap. Every answer follows your permissions, as the sidebar does.

- `GET /api/navigation?workspace=<id>&parent=<key>&sort=tree&limit=50` – one level of the tree. `parent` is `space:<spaceId>` (the top of a space), a page ID or `row:<databaseId>:<rowId>` (the pages below a record). The answer has `items` (each with `key`, `kind`, `title`, `icon`, `parentKey`, `childCount`; pages also with `id`, `spaceId`, `updatedAt`, `createdBy`, `journalDate`), `total` and `nextCursor`. Pass an entry's `key` as `parent` for its children, and `nextCursor` as `cursor` for the next page with the same `workspace`, `parent` and `sort`.
  - A database lists the records that have pages below them first (`kind: "record"`, by title), then its pages. Journal days are listed as stored, each below its journal; the sidebar groups them itself.
  - Pages in the trash, archived pages and template drafts are not in the tree. A page whose parent is not in it, or whose parent you may not read, is listed at the top of its space.
  - `sort`: `tree` (the sidebar's order), `title` or `updated` (newest first). Records always come first. Encrypted titles sort by their placeholder.
  - An empty level answers `items: []`. A parent you may not see (absent, unreadable, in another workspace, in the trash or archived) always answers the same 404.
  - The next page goes on exactly after the entries already listed while they stay as they were. Once one of them moved or went (trash, access taken away), or another came in between them (e.g. renamed so it sorts there), the cursor is stale: the answer is 409 with `code: "stale_cursor"`; read the level again from its first page. Changes further down do not matter.
- `GET /api/navigation/ancestors?page=<id>` – the page as a tree entry (`page`), its `spaceId` and the entries above it from the top of the space down (`ancestors`, records included).
- `GET /api/navigation/section?workspace=<id>&name=recents|favorites` – your last visited pages you may still read (`seenAt`), or your favourite pages in the tree's order, archived ones included (`parentKey: null`). 50 at a time (`limit` up to 100); pass `nextCursor` as `cursor` for the next page. A stale cursor is answered with 409 `stale_cursor` as for a level: for favourites when one already listed went or another came in between, for recent pages when a page was visited since the first page was read.
- `GET /api/link-targets?ids=…&include=summary` also returns the `title`, `spaceId` and `parentKey` of each page in your page list; records and pages behind a journal PIN stay as without `include`.
