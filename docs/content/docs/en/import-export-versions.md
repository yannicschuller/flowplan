---
keywords: import, csv, markdown, front matter, zip, version history, restore
---

# Import, content archive and versions

Content comes in as Markdown, CSV or an archive and goes out again as Markdown, PDF or a complete archive. The version history brings back earlier states.

**More on this topic:** [Export](/export) · [Printing and PDF](/print-and-pdf)

## Import

{since=0.14.1} Every import starts with **Import** (**Settings → Import & export → Import …**, “Import” in the quick search or in **Getting started**): an assistant in five steps – **Source** (drop a file and Flowplan recognises it, straight to the preview), **File** or **Connect** (Notion, BookStack: token, **Test connection**), **What & where** (what was found, with notes, and the **Target space**), the import's **Options** and **Import** with progress, result and **Open**. Anki packages and Slack exports continue in their own flow.

{{screenshot:import-wizard-desktop}}

- **Markdown, text or HTML**: **Markdown, text or HTML files**. Headings, lists, tasks, tables, code and formulas become blocks; Mermaid code (also from HTML) becomes a code block that shows the diagram – the code is one click away ([preview](/en/math-and-code#formulas-diagrams-and-code)). This applies to all imports and pasted Markdown. Image titles and `Table:`/`Listing:` lines become [captions](/en/formatting#captions), in HTML `<figure>`/`<figcaption>` and `<caption>`. The AFFiNE import keeps captions of images and code blocks.
- **Notion, AppFlowy or Markdown export (ZIP)** accepts a ZIP with Markdown and CSV files. Markdown becomes pages, CSV databases, days of a Flowplan journal (`…/2026/10/2026-10-27.md` below the journal) days of that journal again, Excalidraw and draw.io files [whiteboards](/whiteboard-diagrams#import-excalidraw-and-draw-io), folders sub-pages; linked images and files are uploaded, and Notion record pages are matched to their records. A [Markdown export from Flowplan](/export) brings back page tree and databases, not comments and earlier versions. Relations become text, number formats (euro) are lost, whiteboards and dashboards become documents. Up to 100 MB, by default 10,000 pages (`FLOWPLAN_IMPORT_MAX_DOCS`) and 100,000 records per table; single files in the ZIP as large as the largest upload (at least 10 MB); ZIPs inside it (such as Notion's “Export-…-Part-1.zip”) are unpacked too.
- **Jira or Trello**: **Jira or Trello** – see [Projects, tickets and sprints](/projects-and-tickets#import-from-jira-and-trello).
- {since=0.10.0} **Anki**: a deck (`.apkg`) or the collection (`.colpkg`) becomes flashcard databases – see [Import and export flashcards](/flashcards-import#import-from-anki).
- **CSV**: in a database, choose **Import → CSV, Excel, Numbers or Markdown** and pick a CSV file; the rows become records. A CSV exported from Flowplan comes back as it was: text that looks like a formula (`=…`, `+…`, `@…`) gets an apostrophe on export, which the import removes; a tag with a comma (“Night, Weekend”) stays one tag if it is among the column's options. People, related records, files and sprints are linked again by their unique name (people also by e-mail address); with two records called “Meeting”, the cell stays empty. Columns missing from the file are left alone.
- {since=0.12.4} **Excel and Numbers**: in a database, choose **Import → CSV, Excel, Numbers or Markdown** and pick an `.xlsx` or Apple Numbers (`.numbers`) file. With several sheets, Flowplan asks which one. Then as with CSV; for formulas, the saved result counts. Up to 100,000 rows and 200 columns from files up to 20 MB. A new database from it: **As database** in the [spreadsheet preview](/file-previews#spreadsheets) or straight away when [uploading through New page](/media-and-files#upload-files-as-pages-of-their-own).
- {since=0.12.4} **Matching the columns**: if not every column of a CSV or Excel file matches a property, Flowplan first shows where each column goes: the property of the same name (letter case and spaces aside), a new property of the type its values suggest (number, date, checkbox, URL, otherwise text), or **Skip** – you can point any column elsewhere. Without a column named like the title, the first column without a matching property fills it. New properties only for people who may change the properties (not in an embedded view or a dashboard). When every column matches, as with a CSV exported from Flowplan, an import into an empty database runs without asking; when it has records, you can also [update them by a key column](/sizing#repeating-large-imports). {since=0.15.0}
- {since=0.14.3} **Ticket numbers**: a column can go into the database's [ticket number](/projects-and-tickets#ticket-numbers) (or a new one); values like `PRJ-17` become the records' numbers, previewed first, the old values kept in “Column (old)”. Numbers records already have count as duplicates.
- {since=0.14.3} **Record content**: a column can go into the **Record content** (“Content” by itself); Markdown is converted, otherwise each line becomes a paragraph.
- {since=0.16.0} **Relations by a property**: **Link by** under a relation column finds records by a property of the related database, like a key column; e-mail addresses ignore letter case. Values matching no record or several stay empty; the preview lists them.
  - **Reading values:** empty number cells stay empty (not 0). Numbers may use a decimal comma and thousands separators ("1,5", "1.234,56"), checkboxes may read Yes/No, x or ✓, dates `05.11.2026`. {since=0.17.1} Flowplan reads "1,234" and "03/04/2026" by the whole column; an unclear date stays text. Single-column files, short rows and trailing commas work; only a broken quote makes a file unreadable.
  - **If a value does not fit** a number, date or checkbox property (such as "2026-02-30"), Flowplan names its row (the header is 1), property and value before importing: **Import without these values** leaves them out, **Cancel** changes nothing. {since=0.17.1}
  - **New options:** values that a select or multi-select property does not have as options yet are added as new options; a different letter case uses the existing option. At most 100 new options per import. A notice names them.
- {since=0.14.1} **Large files**: CSV, Excel and Numbers files with up to 100,000 rows (CSV up to 50 MB, also in a ZIP) go in steps of 5,000, with progress and **Cancel**. If a step fails, the notice names what came in and which rows failed. No **Undo**: the state before is in the [version history](#version-history).
- **Markdown with frontmatter into a database** (such as notes from Obsidian): in the database, choose **Import → CSV, Excel, Numbers or Markdown** and pick one or more `.md` files or a ZIP – see below.
- {since=0.13.3} **Files as records**: in a database, **Import → Files (one record each)** turns each picked file (PDF, picture …) into a record – see [Drop files onto a database](/databases#drop-files-onto-a-database).
- **Content archive** (see below).

{since=0.17.1} Photos and videos lose their location, as when [uploading](/media-and-files#images-files-and-embeds).

Each account runs or queues at most two exports and imports at a time (API tokens too); another one is refused with HTTP 429. {since=0.11.5}

### Frontmatter: records as Markdown files

Notes from Obsidian, Logseq, Jekyll or Hugo carry their properties as YAML frontmatter at the top of the file:

```markdown
---
para: Resource
area: House
tags: [heating, maintenance]
created: 2026-03-14
---
# Heating – maintenance
…
```

**Import into a database:** every file becomes a record. The title comes from `title:`, otherwise from the first `#` heading or the file name; the rest of the text becomes the record's document, linked images and files from the ZIP are uploaded, and links between the imported files become links to the new records. Keys are matched to properties of the same name (case does not matter):

- select and multi-select take the values and add unknown ones as new options (so `tags:` lands in **Tags**);
- relations find the linked record by its title (also as `[[Title]]`), people by name or e-mail;
- dates are read as ISO dates, `true`/`false` as checkboxes, numbers as numbers;
- `aliases:` (a list or one text, separated by commas) and `alias:` together fill the property of type [Aliases](/properties-and-formulas#aliases), whatever its name; if there is none, **Create missing properties** adds one. A database without an aliases property but with a property named "aliases" gets the values there, as before;
- computed properties (formulas, rollups, timestamps) are not overwritten.

When importing records (Markdown, CSV) into a [multi-select with the workspace's tags](/database-properties#multi-select-with-the-workspace-tags), the values stay names; missing tags are created if you may create tags (members with edit rights) – otherwise such values are left out.

Before the import, a preview shows which properties match and which are missing. **Create missing properties** adds them with a fitting type: list → multi-select, ISO date → date, `true`/`false` → checkbox, number → number, address → URL, a few recurring values → select, otherwise text. Up to 5,000 files and 100 MB per import.

**Export:** in the ZIP export, every record under `records/` starts with `title:` and its properties: select as text, multi-select and relations (titles of the linked records) as lists, dates as ISO dates. Aliases go under Obsidian's key `aliases:` as a list, so they survive a trip to Obsidian and back. Computed values and the record's id sit below `flowplan:`, skipped on import. Imported into the same database again, such a record can **update instead of adding** (offered in the preview): the record with that id gets the file's properties and text, its previous state stays as a version.

**Pages:** a page's [aliases](/page-tags#aliases), [tags and properties](/page-tags#tags-and-properties) are written by the Markdown export (single page, space export, scheduled export and Git export) as frontmatter at the top of the file – the way Obsidian reads them:

```markdown
---
tags:
  - Customer
  - Offer
Status: Sent
Budget: 12500
Due: 2026-12-01
Owner: Emil Example
---
# Offer Müller Ltd
```

People appear by name, multi-selects as a list, checkboxes as `true`/`false`; the automatic properties (created at …) are left out. Pages without aliases, tags and values keep no frontmatter.

When importing Markdown files, Markdown ZIPs and Obsidian vaults under **Settings → Import & export**, `aliases:`/`alias:` becomes the new page's aliases and `tags:` (or `tag:`, as a list or “a, b”) its tags; missing tags are created. Further keys fill the workspace's property of that name; unknown keys become new properties only for workspace **owners**, typed by the value (`true` → checkbox, number, `2026-12-01` → date, list → multi-select, URL, email, otherwise text). Keys of publishing tools (`cssclass`, `publish`, `permalink`, `layout`, `slug`, `draft` …) never become properties. Frontmatter taken over fully leaves the text. The Git export reads aliases, tags and values of changed pages back from the repository.

**Where to export:** in a database's toolbar, **Export** opens a menu with **CSV (current view)**, **Markdown with files (.zip)**, **Markdown (.md)** and **As Word (.docx)**. A record is exported from the **…** menu in its header: **Export as Markdown (.md)** (with frontmatter), **Markdown with files (.zip)**, **As Word (.docx)** (properties as a table, then the document) or **Print / PDF** with the same [print options](/print-and-pdf#print-and-pdf). **PDF (current view)**, and **Download PDF** for a record, make a [PDF file on the server](/print-and-pdf#download-a-pdf-file) {since=0.15.0}.

**CSV (current view)** writes the view's visible columns in their order (card views always with the title) and the values as the table shows them: people, related records, uploaded files and sprints by name (links stay links, a person's e-mail address if their name isn't unique); numbers, dates and checkboxes as stored. The CSV in the Markdown ZIP holds all properties.

{since=0.14.3} **Records' content as a column** adds a column “Content”: the text of each record you may see, as Markdown (up to 32,000 characters per cell).

**From Obsidian:** links in the text are read as standard Markdown links. Convert wikilinks (`[[…]]`, `![[…]]`) first – in Obsidian, *Settings → Files and links*, turn off “Use [[Wikilinks]]” and choose relative paths.
## Content archive

Under **Settings → Import & export → Export → Workspace as ZIP** you download a ZIP of your workspace. To bring it back – also into another Flowplan instance – use **Backups → Restore a Flowplan archive**: the archive is created as a copy in new private spaces.

Backing up the whole instance (with accounts and permissions) is up to the administration: **Settings → Instance → Storage & backup**. The card **Trash & retention** leads to the trash and says how long things are kept: deleted pages and spaces until someone deletes them permanently, deleted database records 30 days; how long earlier versions stay is set by the administration.

It contains: accessible pages including the trash, databases with views and records, document content, relations, templates, comments, versions, favourites and form options, plus all files with checksums. Also the settings of databases (done rule, workflow, automations, sprints, story points – never the Git token), time entries, the records' [history](/crm#history-on-a-record) and the status history behind burndown charts, the settings and trackers of journals with each day's values and place, handwriting on PDFs and your [home page](/first-steps#customize-your-home-page) (only if the importing person has none yet).

The workspace's tags and properties (unused ones too) and every page's tags and values come along as well. Importing creates missing tags, and missing properties only if you own the target workspace; existing ones with the same name are reused.

The workspace's [appearance](/workspace-appearance#appearance) with its fonts and its [automatic links](/workspace-appearance#automatic-links) come along too (the JSON export holds both, without the font files): on restore only an owner of the target workspace takes them over – link rules in addition to the existing ones (an existing rule with the same pattern stays, at most 50), the appearance only where Flowplan's own look still applies. Whatever fails the settings' checks (an invalid rule, not a font file, over 5 MB, more than 20 fonts, storage quota full) is left out and counted in the message without stopping the import.

The archive only holds what you may see yourself: other people's private records with their comments and files are left out, as are journals behind a PIN you have not unlocked right now. Versions of a database are included only for owners, because they contain every record. When not all versions of a large database fit, the newest come along – the current records always do.

- Importing creates new IDs; internal links and relations are rewritten – embedded whiteboards, synced blocks, metrics, drawing blocks and records on whiteboard cards too.
- If the archive comes from someone else, their assignments and mentions become yours; tasks in documents show under **My tasks** right away.
- Older archives import as before; older servers skip what they do not know.
- Imported spaces and templates are private, shares and forms are not active.
- A failed import is rolled back completely.
- {since=0.18.0} While an archive is restored you see the progress of the upload and of reading it; as long as nothing is written yet, **Cancel** stops it without creating anything. You may leave the page: the result then comes as a message. Archives above 64 MB go up in parts.
- Limits: 2 GB ZIP, 20,000 files, 50,000 pages, 200,000 records per database and 64 MB for pages, records, comments and versions without the files (the file `flowplan.json` in the archive) – depending on the content, enough for around 100,000 records. The same limit applies to export, import and restore; database versions only go along as long as they fit.

Accounts, sessions and sign-in are not part of it – operations back them up every day with the whole instance.

## Version history

{{screenshot:version-history-desktop}}

**Page actions → Version history**:

- Documents save automatically at most every five minutes, databases before the first change after ten quiet minutes.
- **Save current version** creates a state at any time; manually saved versions are kept permanently.
- **Changes** compares a version with the current state or with any other version (**Compare with**): added and removed text, for databases new, changed and removed records and properties.
- **The comparison in detail**: it walks pages and record documents block by block – headings, paragraphs, list items, table cells, quotes and code stay recognisable – and marks the words changed inside a block: additions green, deletions red and struck through, unchanged blocks dimmed. A summary counts words added and removed ("+120 words · −35 words"); the arrows (also keys) jump between changes. Versions over 60,000 words in total or differing in too many places can only be restored.
- **Bring back single paragraphs**: compared with the current state, every removed or changed paragraph has a **Restore** button. The paragraph returns to its old place with its formatting; the rest stays.
- **Restore** sets the page back to that state. The [authors view](/reading-and-presenting#show-authors) then starts over; the restored text appears as "earlier". Flowplan asks first and saves the current state as a version; another device's unsent text is merged in or kept as a version **Unsent changes from …**. {since=0.13.4} On whiteboards it is always kept as a version. {since=0.17.1}
- **Databases** come back with properties, options and records – and with the settings that name options: done rule, workflow, automations and the issue sync's status mapping, as they were then. So restoring the version from before an [option rename](/properties-and-formulas#rename-and-merge-options) doesn't leave the done rule on the new name. An automation that comes back changed then acts for the person who restored it. Older and imported versions leave the settings as they are.

Automatic versions are thinned out to one per day after seven days and deleted after 180 days (adjustable under **Settings → Instance → Limits & retention**).
