---
keywords: move, import, Notion, AppFlowy, AFFiNE, Anytype, Obsidian, Evernote, Confluence, BookStack, switch, migration, Notion API, import report, Slack, Teams, Zoom
---

# Moving to Flowplan

Flowplan is an open-source alternative to Notion, Confluence and AppFlowy under the AGPL-3.0. This is how you bring over pages, databases, images and files from the tool you use now.

**More on this topic:** [Terms when moving](/migrate-glossary) · [From AFFiNE and Anytype](/migrate-affine) · [From Confluence, BookStack, Evernote, Google Docs and Word](/migrate-office) · [From Obsidian and GoodNotes](/migrate-notes)

## How to move {since=0.9.7}

Three ways lead over:

- **In the introduction:** right after creating your account, the [introduction](/settings#the-introduction) asks **Where are you coming from?** – Notion, AFFiNE, Anytype {since=0.14.2}, Obsidian, Evernote, Confluence, Google Docs / Word, BookStack {since=0.10.0} or **Start fresh**. It shows where the tool keeps its export, imports the file into your first space and explains below what familiar things are called in Flowplan ([Terms when moving](/migrate-glossary)).
- **At any time** with **Import** (**Settings → Import & export → Import …** or the quick search): an assistant with source, file or connection, preview, target and options; drop a file in and Flowplan recognises the source. {since=0.14.1}
- **Notion and BookStack without an export:** straight through the Notion API with an integration token ([Through the Notion API](#through-the-notion-api)) or through the BookStack API with an API token ([From BookStack](/migrate-office#from-bookstack)). {since=0.10.0}

| From | What you need | Guide |
| --- | --- | --- |
| Notion | ZIP export (HTML is best) or an integration token | [From Notion](#from-notion) |
| AFFiNE | the workspace's `.affine` file or a snapshot ZIP | [From AFFiNE](/migrate-affine#from-affine) |
| Anytype | Any-Block export (JSON) {since=0.14.2} | [From Anytype](/migrate-affine#from-anytype) |
| Obsidian | the vault's folder as a ZIP | [From Obsidian](/migrate-notes#from-obsidian-and-other-markdown-folders) |
| Evernote | an `.enex` file or a ZIP with several | [From Evernote](/migrate-office#from-evernote) |
| Confluence | the space export's ZIP | [From Confluence](/migrate-office#from-confluence) |
| Google Docs, Word | Takeout ZIP, `.docx` or HTML file | [From Google Docs](/migrate-office#from-google-docs), [From Word](/migrate-office#from-microsoft-word) |
| BookStack | the instance's address and an API token {since=0.10.0} | [From BookStack](/migrate-office#from-bookstack) |
| AppFlowy | Markdown and CSV as a ZIP | [From AppFlowy](#from-appflowy) |
| GoodNotes | the notebooks' export | [From GoodNotes](/migrate-notes#from-goodnotes) |

What an import could not carry over, or only approximately, is listed afterwards in the [import report](#import-report) at the top of the target space.

## Confluence, Evernote, Google Docs and Obsidian

In **Import** choose the source **AFFiNE, Anytype, Confluence, Evernote, Google Docs, GoodNotes, Microsoft Word or Obsidian** – or drop the file in right away and Flowplan recognises it. Under **Options** you choose a page tree or a **new database**. {since=0.14.1}

1. Flowplan uploads the file (with a progress bar) and shows a **preview**: how many pages, folders, files (with their size) and tags will be imported, and what will not work – such as encrypted text, unsupported macros or images missing from the export.
2. **Import** creates everything in one step. If something fails, nothing is left half imported.

For all sources:

- End-to-end encrypted spaces cannot be targets (the server sees no plaintext there).
- You need write access to the target space; the workspace's storage quota and your personal limit are checked first (the preview already warns).
- Limits per import: by default 10,000 pages (documents, folders, databases, whiteboards and collections each count as a page; as a database: 10,000 records) and 20,000 files, 5,000 records per table, per file in the ZIP as much as the largest upload, at least 10 MB (PDFs and ZIPs inside the ZIP, such as Notion's “Export-…-Part-1.zip”, up to 100 MB – within the import's limits). The operator sets pages and files with `FLOWPLAN_IMPORT_MAX_DOCS` and `FLOWPLAN_IMPORT_MAX_FILES` ([Configuration](/configuration#operations)). When a file brings more pages, the preview shows how many, names the limit and the variable, and **Import** stays disabled; files above the limit are left out (the preview counts them). Other ZIP exports and single files may be up to 100 MB. The **AFFiNE workspace file (`.affine`)**, **Obsidian and Confluence ZIPs** and **Notion, AppFlowy and Markdown ZIPs** {since=0.12.3} may be as large as the **largest upload** (Settings → Instance → [Limits & retention](/administration#limits-retention), per person), but at least 100 MB; `FLOWPLAN_IMPORT_MAX_MB` sets the limit for the whole instance ([Configuration](/configuration#operations)). Your limit shows by the file buttons; a larger file is refused before uploading, saying what helps (splitting the export, leaving out large attachments, a higher limit). {since=0.13.1}
- **Large Obsidian, Confluence, Notion and Markdown ZIPs** are read where they lie after the upload – also the part ZIPs inside a large Notion export: notes and pages at once, pictures, PDFs, videos and other attachments only when they are saved – so memory stays low even for a vault of several GB. Unpacked, the content may be at most 2 GB (or twice the ZIP file, if that is more), notes and other text at most 512 MB together; the per-file limits and the zip-bomb protection apply as for every ZIP. {since=0.12.3}
- **Preview and import run in the background.** The page shows progress. A proxy timeout (such as a 504) does not cancel the import. Other settings stay usable. {since=0.13.1} If you close the window, the import goes on and a message gives the result. {since=0.18.0} One import runs per person. A second shows how far the first is and can cancel it while it only reads. {since=0.17.0} Large imports show which page Flowplan is at (“Preparing page 812 of 2000”). {since=0.12.1} Importing Notion, AppFlowy and Markdown ZIPs shows its progress too and can be cancelled while it only reads. {since=0.18.0} Flowplan saves in short steps, so the server stays responsive; if an import fails halfway, its saved pages are removed. {since=0.12.3}
- Without enough memory for a very large workspace, Flowplan refuses the import and names what it needs. Give it more with `NODE_OPTIONS=--max-old-space-size=<MB>` (e.g. `4096`) in the container, or export the workspace in several parts.
- The file is uploaded only once: the preview keeps it on the server for **Import**. Cancelling deletes it, otherwise it goes after six hours.
- The content is cleaned like when pasting: scripts, forms and embedded foreign pages are dropped. File names are cleaned; files a browser could run (HTML, SVG) are only stored for download.
- Links between imported pages point to the new pages. Images and attachments on several pages are uploaded once.
- **As a new database**, every note becomes a record with the properties *Tags*, *Created*, *Updated*, *Folder* (the folder path) and – where present – *Source*. As pages, tags become the [page's tags](/page-tags#tags-and-properties); missing ones are created in the workspace.

**Properties from Obsidian:** as pages, the further keys in the notes' frontmatter become the page's properties. Flowplan takes their type from Obsidian (`.obsidian/types.json` in the vault): **List** becomes a multi-select, **Number**, **Checkbox** and **Date** stay what they are (**Date & time** as a date with time), **Text** stays text. For keys without an entry there, Flowplan looks at the values of all notes: a list on any note makes a multi-select; a few short values that repeat – at most 12 different ones, each in at least two notes, such as `status: open` – make a select. The options are every value of the vault, exactly as written, in the order they first appear. Values with `[[links]]`, values over 60 characters, sentences and values that differ only in upper and lower case stay text. A property the workspace already has keeps its type. {since=0.12.1}

## From Notion

::: steps

1. In Notion: **Settings → Export** (for the whole workspace) or **Export** in a page's **…** menu. Choose the format **HTML** (recommended) or **Markdown & CSV** and turn on **Include subpages**. Only the HTML export keeps toggles, toggle headings and colours.
2. In Flowplan: open **Import** and drop the ZIP – Flowplan recognises Notion's export and shows what comes in. Check the target space, **Import now**. {since=0.14.1}
3. Done – the import runs in one step. If it fails, nothing is left half imported.

:::

What it turns into:

- Every HTML or Markdown file becomes a page, every folder named like a page holds its sub-pages. The IDs Notion appends to file and folder names are dropped.
- From the HTML export: toggles become [toggles](/documents#toggles), toggle headings become toggle headings of the same level. Text and background colours, tasks, nested lists, tables, formulas and image captions are kept.
- Every CSV file becomes a database. When both versions are there, Flowplan takes `Name_all.csv` (all records) instead of the current view.
- Properties get their type. From the HTML export, Flowplan reads it from the tables' icons and the rows of the record pages: select and status, multi-select with Notion's colours, date with time and ranges, number with its format, checkbox, URL, e-mail, phone, person (when every name is a member of the workspace); created and last edited time become the record's timestamps. Without HTML, Flowplan recognises numbers, checkboxes, dates (also in Notion's formats such as "September 24, 2026" or "24 septembre 2026"), selects, multi-selects, links, e-mails and relations from the values. {since=0.9.7}
- **Relations** point to the imported records – through the record pages' paths, Notion addresses or titles, also between databases of the same export. The export holds formulas and rollups only as values: they come as text and are listed in the [import report](#import-report). {since=0.9.7}
- Record pages are matched to their records as their document, equal titles by Notion's ID or the properties. Links to them open the record. A page without a matching record stays a page below the database and is listed in the [import report](#import-report). {since=0.17.0} Pages below a record in Notion (the folder named like the record) become its [sub-pages](/databases#sub-pages-of-a-record).
- Images and files the pages refer to are uploaded.
- Callouts become [callouts](/formatting#callouts) and keep their emoji as their symbol.
- Linked database views are plain tables in Notion's export; their rows link to the records.
- Links to headings (`Page.md#heading`) lead to the heading; `notion.so` links to pages of the export lead to the imported page (Notion's Markdown has no block ids, so links to single paragraphs lead to the page).
- Large exports that Notion splits into several ZIP files inside the ZIP are recognised.

Limits per import: the import limit (the largest upload, at least 100 MB, see [above](#confluence-evernote-google-docs-and-obsidian)) {since=0.12.3}, by default 10,000 pages (`FLOWPLAN_IMPORT_MAX_DOCS`) and 5,000 records per table. Export larger workspaces in parts, for instance page by page.

### Through the Notion API {since=0.9.7}

Instead of an export file, Flowplan can also fetch pages and databases straight from Notion – with the token of an internal integration you create in Notion.

::: steps

1. In Notion, open **notion.so/profile/integrations** and create an **internal** integration for your workspace with **New integration**.
2. Give it the capability **Read content**; with **Read user information**, Flowplan can match person properties to your workspace's members. Copy the secret under **Configuration** – it starts with `ntn_`.
3. In Notion, share the pages and databases with the integration: on the page, **…** at the top right → **Connections** → choose the integration. Sub-pages are included.
4. In Flowplan: open **Import**, choose **Notion (API)** as the source, paste the token into the **Integration token** field and choose **Test connection**. {since=0.14.1}
5. **What & where** lists the top-level shared pages and databases, all ticked. Untick what should stay behind, choose the target space, then **Import now**. If the integration sees nothing, Flowplan tells you to share the pages via **Connections** first.

:::

> [!WARNING]
> The token reads everything shared with the integration. Paste it only into the **Integration token** field in Flowplan – nowhere else, not into chats, issues or e-mails either. Flowplan uses it for this import only and neither stores nor logs it. If you no longer need the integration afterwards, delete it in Notion.

The import runs in the background like a file import and fetches everything below the chosen pages: paragraphs, headings (toggle headings too), lists, to-dos, toggles, quotes, callouts, code, equations, dividers, tables, images and files, sub-pages and databases inside pages, synced blocks with the original's content, columns side by side with their widths (at most three in a row), page links and mentions as links to the imported pages, text styles and colours, emoji icons and covers. Bookmarks and embeds become links. Files Notion hosts itself are downloaded during the import (up to the limit for the largest file); files from elsewhere stay links. Databases keep their properties' types, options and colours; relations to databases imported along, rollups with calculations Flowplan knows, and formulas Flowplan can read become their counterparts, the rest text – listed in the [import report](#import-report). Notion allows at most three requests a second, so large workspaces take a while.

If Notion does not answer or reports an error, Flowplan retries, for large databases in smaller batches. The import skips only what Notion still does not deliver. The [import report](#import-report) lists each such item under **Skipped** with its title and the reason (such as "HTTP 400 · validation_error"). Then check that the page is shared with the integration (**… → Connections**) and import it again, or use the ZIP export. The import only stops if Notion refuses the token, delivers none of the chosen pages, or does not answer several times in a row. {since=0.12.0}

{since=0.17.1} If the import stops, say because the server restarts, click **Import** again to continue. What was read stays on the server until the import finishes or is cancelled, at most 24 hours. Later changes in Notion are missing then.

## From AppFlowy

::: steps

1. In AppFlowy, export pages as **Markdown** and databases as **CSV**.
2. Put the files into one folder – sub-folders become sub-pages – and make a ZIP of it.
3. Drop the ZIP into **Import** in Flowplan.

:::

Markdown becomes pages, CSV becomes databases; linked images and files come along.

## From Slack, Teams or Zoom {since=0.14.0}

[Chat](/chat) takes over a Slack workspace from its export – channels, threads, reactions and files ([Importing from Slack](/chat#importing-from-slack)). There is no import from Microsoft Teams. Instead of a separate video tool, [calls](/calls) run right on the page, in the channel or in the direct message, [scheduled meetings](/scheduled-meetings) send invitations with an agenda and a minutes page, and guests without an account join through a link. Large rounds, webinars and recordings need a [media server](/media-server) on the instance.

## Import report {since=0.9.7}

What an import could not carry over, or only approximately, Flowplan collects on a page **Import report: …** with 📋 at the top of the target space, such as "Import report: Notion". It is grouped by kind, with the count: **Blocks not carried over**, **Synced blocks (content copied)**, **Embeds and bookmarks kept as links**, **Formulas** and **Rollups without counterpart (values as text)**, **Properties with an approximated type**, **Relations that could not be resolved** and **Files too large, missing or not downloaded** – each item with a link to the page or record concerned. Under **Settings → Import & export** the result names the count with a link to it ("12 notes in the import report"). With nothing to report, no page is created.

The report is written by the Notion import (export and API), the Markdown ZIP import and the imports from AFFiNE, Obsidian, Evernote and BookStack {since=0.10.0} – in the introduction too. It is an ordinary page: work through it and delete it when you are done.

## After the move

- **Check links:** links between imported pages point to the new pages; links to pages outside the export still point to the old tool.
- **Links to blocks and headings are kept.** If a link in the source points to a particular place of another (or the same) page, it points to the same block in Flowplan after the import: a click opens the page and jumps there (see [Links to blocks](/links-and-mentions#links-to-blocks)). If the place cannot be found (for example because the export does not contain it), the link leads to the page.
- **Creation dates are kept:** {since=0.12.3} If the source has a creation date (Obsidian frontmatter, Notion, Evernote, AFFiNE, BookStack), the page gets it, so views sorted by creation date show it in its old place. The modified date is the time of the import.
- **Set up views:** an import creates one table per database. Add board, calendar, gallery or timeline afterwards – see [Views](/views).
- **Sharing:** permissions are not carried over. Invite members or share single pages – see [Sharing](/sharing).
- **Your data stays portable:** Flowplan exports again at any time as Markdown with frontmatter, CSV and ZIP, scheduled and pushed to Git if you like – see [Import, export and versions](/import-export-versions).

## Why move?

- **Completely open source:** all of the source code is on [GitHub](https://github.com/yannicschuller/flowplan) under the AGPL-3.0 – with no closed enterprise edition and no features behind a licence.
- **Your data, your server:** hosted on flowplan.org in Germany or as one Docker container on your own server – see [Installation](/installation).
- **No tracking.**
