---
keywords: mcp, markdown, directives, text colour, highlight colour, mention, status badge, link card, columns, embed, table of contents, synced block, query block, linked database, whiteboard, mermaid, json canvas, obsidian canvas
---

# MCP: blocks and whiteboards

How an AI assistant connected over [MCP](/mcp) writes and reads Flowplan's own blocks in Markdown, and how it builds whiteboards.

Plain Markdown covers headings, lists, tasks, tables, callouts, toggles, tabs, code and formulas. For the blocks that make Flowplan more than a plain wiki – mentions, status badges, link cards, columns, embedded pages – MCP uses a small extension in the common **directive syntax** (the one `remark-directive` and other Markdown tools know). Raw HTML still stays text. {since=0.13.3}

## Write and read blocks {since=0.13.3}

`read_page` and `get_record` write these blocks as directives, and `create_page`, `append_to_page`, `update_page`, `create_record` and `update_record` read them back. So an assistant that reads a page, changes one section and writes it back with `update_page` and `section` keeps every block – nothing turns into plain text on the way.

### Inline

| Directive | Block |
| --- | --- |
| `:mention[Ana]{user=<person ID>}` | A person [mention](/links-and-mentions#page-links-and-mentions); the person is notified |
| `:mention[Roadmap]{page=<page ID>}` | A page as a [chip](/links-and-mentions#page-links-and-mentions) – the same as a link `[Roadmap](…/#page=<ID>)` |
| `:mention[2026-12-05]{date=2026-12-05}` | The journal day of that date, like **@today** |
| `:date[2026-12-05]`, `:date[2026-12-05T14:00+01:00]{zone=Europe/Berlin}` | A [date](/links-and-mentions#dates-and-times) as a chip, with a time and its time zone {since=0.14.0} |
| `:badge[Done]{color=green}` | A status badge: `gray`, `blue`, `green`, `red`, `yellow`, `orange`, `purple`, `pink` or `teal` |
| `:value[Open]{database=<id> record=<id> property=<id>}` | A record's property, live in the text. The label is the value you see; only the reference is written {since=0.17.1} |
| `:spoiler[the answer]` | Spoiler text; Markdown inside works (`:spoiler[**bold**]`) |

### On a line of their own

| Directive | Block |
| --- | --- |
| `::linkcard[Title]{url="https://…" description="…"}` | A link card (https only) |
| `::embed[Page]{page=<ID> heading="Section"}` | A [live embed](/links-and-mentions#embedding-pages) of a page or one section |
| `![[Page#Section]]` | The same by title, as in Obsidian |
| `::file[plan.pdf]{id=<file ID>}` | An uploaded file shown in the page: PDF, video, audio, spreadsheet, Office and 3D files. `display=compact` shows the small card, `width` (25, 50, 75) sets the width {since=0.17.1}, `display=pages` shows all pages of a PDF one below the other {since=0.18.0} |
| `::toc{depth=3}` | Table of contents down to heading level 1–4 |
| `::subpages{depth=1 sort=tree}` | The sub-page list (`depth` 1–3, `sort` `tree`, `title` or `updated`) |
| `::recent{scope=space limit=10}` | Recently updated pages (`scope` `space` or `workspace`) |
| `::backlinks`, `::mentions` | [Linked from and Unlinked mentions](/ask-ai#filter-and-arrange-backlinks) of this page {since=0.18.0} |
| `::library{book=<page ID>}` | A book of the library to navigate, with `shelf=<space ID>` a shelf, without either the page's book; `view=covers` shows cards {since=0.18.0} |

Columns are a container: two to four `:::column` blocks inside `::::columns`, each closed by a line of its own colons. `width` is the share in percent (20–80):

```markdown
::::columns
:::column{width=40}
## Left
Text and lists as usual.
:::
:::column
## Right
:::
::::
```

{since=0.18.0} A column may hold columns once more, but no third level. The outer lines then need more colons than the inner ones: `::::::columns` and `:::::column` outside, `::::columns` and `:::column` inside.

Attributes are `name=value`; values with spaces go in double quotes. A label in square brackets is Markdown text (`\]` for a bracket). Only the names above are directives – other text like `10:30` or `:smile:` stays as it is, and `\::toc` writes `::toc` as text.

### Rights and safety

- **Mentions** only of active members of the workspace who may open the page – guests mention nobody but themselves, as in the editor. The label is the person's name; a label read with the page stays as it was.
- **Pages** are mentioned and embedded only when you may read them, in the same workspace. An embed shows its content to each reader with their own rights.
- **Files** are shown only when you may read them. Other embedded content such as YouTube (`::embed{url=…}`) stays when a page is written back; add new ones in the editor. {since=0.17.1}
- **Journal days**: today's entry is created if it is missing (as with **@today**); other days must exist.
- **Link cards** keep their picture only if the page already had that card with it: an assistant can't add outside pictures that load when someone opens the page (see [No remote images](/mcp#security-notes)).
- Everything then goes through the same cleaning as the editor and is saved like an edit: versions, mentions, notifications and webhooks work as usual.

The **Markdown download** keeps its readable form (`@Name`, **\[Done\]**, `![[Page#Section]]`); only MCP uses the directives.

## Text colour and highlight {since=0.14.3}

`read_page` writes coloured text and coloured [highlights](/formatting) as a bracketed span (as in Pandoc), and every tool that takes Markdown reads it back – so a read → write round trip keeps every colour, also on pages [imported from Notion](/migrate#through-the-notion-api):

| Markdown | Formatting |
| --- | --- |
| `[text]{.color-red}` | Text colour of the palette: `gray`, `brown`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink`, `red` |
| `[text]{.highlight-gray}` | Highlight colour of the palette (the same nine names) |
| `[text]{color=#1a2b3c}`, `[text]{highlight=#e2e1dd}` | Any other colour, as `#rrggbb` |
| `[text]{.color-red .highlight-gray}` | Both at once; Markdown inside works (`[**bold** and [link](…)]{.highlight-green}`) |
| `<mark>text</mark>` | Highlight without colour (yellow) |

Only these names and `#rrggbb` give a colour: anything else in the braces is dropped and the text stays without colour – no CSS gets through. `<u>`, `<sup>` and `<sub>` keep underline, superscript and subscript; other HTML stays text. Formatting Markdown can't carry (such as [suggested changes](/collaboration#suggest-changes)) is named in `update_page`'s `warning` when an update removes it. The Markdown download writes no spans.

## Synced blocks, query blocks and linked databases {since=0.14.3}

An assistant can create these three blocks as well, not only keep them. `read_page` writes each in exactly the form that can be written back, so a read → edit → write round trip leaves them as they were.

### Synced blocks

A new [synced block](/documents#synced-blocks) is a container: its content as Markdown between `:::synced` and `:::`. Flowplan creates it as in the editor – a synced page below the page that first shows it – and the page then shows it as `::synced{id=<ID>}`:

```markdown
:::synced
**Support hours:** Mon–Fri, 9–17. Urgent: :mention[Ana]{user=<person ID>}
:::
```

`::synced{id=<ID>}` shows an existing synced block on another page. Its content is a page of its own: read and change it with `read_page` and `update_page` on that ID, and the change shows everywhere. A new synced block can't hold another new one.

### Query blocks

A [query block](/query-block) takes its definition as attributes, the title as label. `mode=items` shows pages and records of a search (`query="…"`, the [search language](/search-and-notifications#filter-by-tags-and-properties)) or a saved collection (`collection=<ID>`); `mode=tasks` a [task query](/query-block#task-query):

```markdown
::query[Open offers]{mode=items query="type:record #offer" display=table columns="updated,prop:Status" sort=updated dir=desc group=tag limit=25}

::query[My week]{mode=tasks due=week assignee=me scope=space space=<space ID> group=page}
```

| Attribute | Values |
| --- | --- |
| `display` | `list`, `table`, `cards` |
| `columns` | comma-separated: `type`, `space`, `tags`, `updated`, `created`, `creator`, `prop:<Name>`; `none` for none |
| `sort`, `dir` | items: `updated`, `created`, `title`, `prop:<Name>`; tasks: `due`, `page` – `asc` or `desc` |
| `group` | items: `none`, `tag`, `space`, `type`, `updated`, `created`, `prop:<Name>`; tasks: `none`, `due`, `page`, `space`, `assignee` |
| `limit` | `10`, `25`, `50` per page |
| `status` | tasks: `open`, `done`, `all` |
| `due` | tasks: `any`, `overdue`, `today`, `week`, `dated`, `undated`, `range` with `from=`/`to=` (YYYY-MM-DD) |
| `assignee` | tasks: `me`, `any`, `none` or a person ID |
| `scope` | tasks: `workspace`, `this` (this page and its sub-pages), `space` with `space=<ID>`, `page` with `page=<ID>` |
| `priority`, `sources`, `tag` | tasks: `any`/`high`/`medium`/`low`; `all`/`documents`/`databases`; a tag name |

The values are checked against what the block's settings offer, with the same rules as the editor: a wrong one is refused with the allowed values (`display=grid` → "allowed: list, table, cards"), as is a query with a syntax error. A bare `::query` is a block not set up yet. Unchanged settings are left out when reading.

### Linked databases

`::database{source=<database ID>}` embeds a [linked database](/views#linked-databases) with a copy of the database's first view; `view=<view ID>` takes another one (`read_page` of the database lists its views). `compact=true` and `width=full` are the [block options](/blocks#linked-databases-compact-and-full-width).

`read_page` writes the block with its own ID, such as `::database[Tasks]{id=<block ID> source=<database ID> compact=true}`. Keep the `id` and the block keeps its views, filters and sorts; changing `compact` or `width` changes only those. Each `id` may appear once per page.

### Rights

- **Synced blocks** shown by ID must be ones you may read (not behind a journal PIN); a new one needs edit rights on the page, like every write.
- **Query blocks**: the collection, space or page must be one you can see, the person a member of the workspace; guests only ask for their own tasks. The results are always worked out for each reader with their own rights.
- **Linked databases** only of databases you may read, in the same workspace. Each reader sees the records their rights allow.
- A block the page already holds stays as stored when written back unchanged, even if you can't read its source. The older placeholders `::synced{keep=…}`, `::query{keep=…}` and `::database{keep=…}` still keep their block.
- Read tokens, guests without edit rights and viewers are refused like any other change.

## Whiteboards {since=0.13.3}

`create_page` with `kind: "whiteboard"` takes a first content:

- `mermaid`: a Mermaid diagram (flowchart, sequence, class, ER, state diagram, mind map) or PlantUML – laid out as editable shapes and connectors, like **Insert diagram** on the board ([Diagrams](/whiteboard-diagrams)).
- `canvas`: a JSON Canvas (an Obsidian `.canvas` file, as text or object) – text nodes become sticky notes, links link cards, groups frames, edges connectors, and files cards of the page with that title, as in the [Obsidian import](/import-export-versions).

If the diagram or canvas can't be read, no page is created.

| Tool | What it does | Token |
| --- | --- | --- |
| `read_whiteboard` | The board's elements with ID, type, position, size, text, colours, shape, connections, link cards, page cards and the frame each lies in | Read |
| `render_whiteboard` | The board, a frame or a region as a PNG image, so the assistant sees its result {since=0.17.0} | Read |
| `add_whiteboard_items` | Adds sticky notes, text, shapes, connectors, frames and link cards – or a Mermaid diagram or canvas next to the content | Write |
| `update_whiteboard_items` | Changes text, position, size, colours, shape, connections and arrows of elements by ID | Write |
| `remove_whiteboard_items` | Removes elements by ID, with the connectors attached to them | Write |

Each element of `add_whiteboard_items` has a `type` (`sticky`, `text`, `shape`, `connector`, `frame`, `linkcard`) and optionally `x`, `y`, `w`, `h` in board pixels, `text`, `color` (named or `#rrggbb`), `stroke`, `textColor`, `fontSize` and `shape` (`rectangle`, `ellipse`, `diamond` …). A connector's `from` and `to` name an element ID, the `ref` of an element of the same call or a point `{x, y}`; `arrow` is `end`, `start`, `both` or `none`. Elements without a position go next to the existing content.

### Check and refine the look {since=0.17.0}

- **See it:** `render_whiteboard` draws the whole board, one frame with `frame`, or a part with `region` (`x`, `y`, `w`, `h`); `width` limits the image width (at most 2,400 pixels). Text may wrap slightly differently than on the board; emoji and pictures from the web are left out.
- **Connectors:** `from` and `to` also take `{id, side}`; `side` is `top`, `right`, `bottom`, `left` or `auto`.
- **Order:** `order` with `front` or `back` puts an element in front of or behind the others. Frames always lie behind everything else.
- **Locking:** `locked` locks an element. An assistant changes locked elements only if it unlocks them explicitly with `locked: false`.
- **Pictures:** the type `image` shows with `file` a picture stored by `upload_file`.

Every change is saved like an edit on the board: open boards show it at once, versions are kept, mentions notify, locked elements stay as they are, and a board holds at most 5,000 elements. Locked boards, boards in [encrypted spaces](/encrypted-spaces) and read tokens are refused.
