---
keywords: flowlet, still picture, publish, export, print, template, copy, snapshot
---

# Still pictures of Flowlets

A [Flowlet](/flowlets) only runs in Flowplan. On published pages, in links, in exports (PDF, Word, Markdown, HTML) and in print a still picture stands in its place – or, as long as there is none, its name with the note “Only in Flowplan”.

## Take a still picture {since=0.16.0}

::: steps

1. Press **Refresh still picture** below the block. After you publish a page, Flowplan also asks by itself when its Flowlets have none yet.
2. Look at the preview: this is exactly what others see.
3. Confirm with **Use still picture**.

:::

The still picture shows what **you** see right now – including records others may not see. Everyone who opens the page published or through a link sees it, and it is part of every export. It does not change by itself: take it again when the data has changed, or remove it in the same dialog with **Remove still picture**.

People who may edit the page can take and remove one, in documents, journals and records. The button appears when the Flowlet has the permission `snapshot` and is approved. There are no still pictures in encrypted spaces.

The block's state, its data sources and its search text never leave Flowplan on published pages and links. When someone edits the page through a link, they stay in place for the members. When the Flowlet is switched off or blocked, only its name shows again.

## Copies, templates and imports {since=0.16.0}

| What | Bound database | Still picture |
| --- | --- | --- |
| Page duplicated or workspace imported | Databases copied along stay connected, other bindings are empty. | Missing until you take a new one. |
| [Template](/templates) | Only the template's own database stays connected. | Missing. |
| Copy of a published page | Empty, the block's state too. | Missing. |

The block's own state comes along in copies, templates and imports.

## Provide a still picture {since=0.16.0}

For developers: add `snapshot` to the manifest's `grants` and give the SDK a function. Flowplan calls it when someone takes a still picture; it returns the still picture, a promise or `null`.

```js
flowlet.snapshot.provide(() => ({
  parts: [
    { type: "heading", text: "Open tasks", level: 2 },
    { type: "list", items: [{ text: "Write the announcement", checked: false }] },
    { type: "bars", unit: "h", items: [{ label: "Monday", value: 3 }] },
  ],
}));
```

A still picture is made of plain parts, never HTML:

| `type` | Fields |
| --- | --- |
| `text` | `text`, `tone` (`normal`, `muted`, `strong`) |
| `heading` | `text`, `level` (1–3) |
| `list` | `items` (`text`, `checked`, `items` one level deep), `ordered` |
| `table` | `columns` (at most 20), `rows` (at most 200) of texts and numbers |
| `bars` | `items` (`label`, `value` from 0), `title`, `unit` |
| `image` | `src` as a data URI (PNG, JPEG or WebP, no SVG), `alt` |

At most 100 KB, 100 parts and 5 pictures of up to 4,096 pixels per side. Flowplan refuses unknown fields (`bad-snapshot`). A Flowlet cannot store a still picture by itself: without a request Flowplan answers `not-requested`. Without an answer for ten seconds the Flowlet counts as having none.
