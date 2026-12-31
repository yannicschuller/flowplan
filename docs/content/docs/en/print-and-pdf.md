---
keywords: print, pdf, pdf file, pdf template, typst, page break, print preset, landscape
new: page-break 2026-11-12, printing-in-the-app 2026-11-22, download-a-pdf-file 2026-12-15, pdf-templates 2026-12-15, pdfs-from-workflows-and-scripts 2026-12-15
---

# Printing and PDF

Print pages or save them as PDF – with print options, presets and page breaks where you want them.

## Print and PDF

**Page actions → Print / PDF** (or `> print` in the quick search, or ++⌘ P++ / ++Ctrl P++ with a page open) first opens a small window with the print options; **Print** (or <kbd>Enter</kbd>) then opens the browser's print dialog, where you can also **save the page as PDF**. The sidebar, toolbars, handles, comment bars, notices and buttons such as “Change cover” or “+ Tag” never appear on paper; colours are always light, blocks are not split in the middle of a page and long code lines wrap.

**Content** – what is printed:

| Option | Effect |
| --- | --- |
| **Cover image** | The cover of the page or record (in the PDF with sub-pages also the chapters' covers). |
| **Icon** | The page icon or the icon of a database record. |
| **Tags** | The page's tags. |
| **Properties** | The page's properties or a record's fields (a record's tag fields included). |
| **Page numbers** | A page number at the bottom centre. |
| **Title page**, **Table of contents** | Only in the PDF with sub-pages and the space as PDF. |

**Look**: **Paper size** (Default – the printer's, A4 for the PDF with sub-pages –, A4 or US Letter), **Title size** (Small, Normal, Large – for the page title and headings), **Body font** and **Heading font** (Default, Serif, Sans-serif or the [workspace's fonts](/workspace-appearance#appearance)) and **Links**: Default (as in Flowplan when printing a page, with the address in brackets in the PDF with sub-pages), like normal text, underlined, dashed underline or with the address in brackets.

Without changes Flowplan prints as before, only with page numbers. Flowplan remembers your last choice for you on all devices.

> Chrome and Edge (version 131 and later) put the page numbers in the footer. Firefox and Safari do not know this setting: turn on **Headers and footers** in the browser's print dialog there, and the browser prints its own page number (together with date, title and address).

### Printing in the app

In the Flowplan app for Android, iPhone and iPad, **Print** opens the system's print dialog – with Flowplan 0.11.1 and app version 1.1.3. There you choose a printer or save the page as PDF: on Android with **Save as PDF** as the printer, on iPhone and iPad with the share icon in the print dialog. It prints the same lean view as in the browser, with your print options; the **Paper size** "Default" is A4 in the app (Letter in the US, Canada and other countries that use US Letter).

> To print in the app, a page may be 25 MB at most, pictures included. If it is larger, Flowplan tells you – leave out the cover or large pictures in the print options, or print in the browser. Older versions of the app cannot print.

### Print presets

A **print preset** is a named choice of these options, such as “Internal” (everything) and “Clean for external” (no cover image, icon, tags or properties, links as text). In the print window you pick it at the top under **Print preset**; once an option changes, it says **Custom**.

- **Save as preset …** saves the current choice as your own preset. The pencil and bin buttons next to it rename or delete your own presets; you can also manage them under **Settings → Print / PDF**.
- **Workspace presets** are created by workspace owners – in the print window (**Save for → For the workspace**) or under **Settings → Workspace → Print presets**. All members and guests can pick them but not change them; in the print window they carry a **Workspace** badge. The star makes one of them the **default preset**: the print window starts with it for everyone who has not chosen yet.
- At most 30 presets per person and per workspace. The workspace's presets travel in the [content archive](/import-export-versions#content-archive) and the JSON export; on import they are added to the existing ones (presets with the same name stay as they are).
- For scripts: `profile.print` (your own choice and presets) and `workspace.printPresets` (the workspace's presets, owners only) via `/api/command`; the PDF with sub-pages takes the options as JSON in the `print` parameter (`GET /api/export/pdf?page=<id>&children=1&print={"toc":false}`).

## Download a PDF file {since=0.15.0}

**Page actions → Download PDF** makes a real PDF file on the server and downloads it – without the browser's print dialog, the same in every browser, in the desktop app and in the apps. First the same window asks for the [print options](#print-and-pdf) and presets; **Print / PDF** through the browser stays next to it.

- **A page or a record:** in the page actions under **More**, or for a record under **⋯ → Download PDF**.
- **Records of a database:** **Export → PDF (current view)** takes the view's records with its filters, sorting and search; with records selected the entry reads **PDF of the … selected records**. Every record becomes a chapter with its properties and content.
- **With sub-pages or a whole space:** **Page actions → Export … → As PDF file (.pdf)** (with **Include accessible sub-pages**), or **Space as PDF file (.pdf)** in a space's export.

The layout is that of the print view: A4 or US Letter, page numbers at the bottom centre, cover image, tags and properties as the print options say. With several pages or records a title page and a table of contents with real page numbers come first; links between the chapters jump within the PDF, and the PDF has bookmarks. Headings, lists, tasks, tables, code with highlighting, formulas, callouts, columns, footnotes, pictures, draw.io and Sankey diagrams and whiteboards come along.

- Only what you may read goes in – pages, records, properties and pictures as in the other exports. Encrypted spaces cannot be exported this way.
- Fonts: Libertinus Serif and Liberation Sans (as **Body font** and **Heading font** say), DejaVu Sans Mono for code, Noto Sans CJK for Chinese (Simplified and Traditional; Japanese kana too, kanji in Chinese forms) and Korean {since=0.17.1}, and Noto Sans Devanagari for Hindi – in the Docker image; elsewhere put the six CJK fonts into the folder `FLOWPLAN_CJK_FONT_DIR` names and the two Devanagari fonts into the one `FLOWPLAN_DEVANAGARI_FONT_DIR` names. The workspace's fonts and emoji are not among them – for those, **Print / PDF** in the browser stays. The **Icon** is not part of the PDF file.
- Mermaid diagrams appear as code; function plots, metrics, queries and embedded pages as a note; a formula that cannot be set as code.
- Limits: 200 pages, 1,000 records, 2,500 pages in the PDF and two minutes per file – beyond that Flowplan says so.
- For scripts with a read token: `GET /api/export/pdf-file?page=<id>` (plus `&children=1`, `&row=<id>` or `&view=<id>&q=<search>`) or `?space=<id>`, the print options as JSON in `print`; selected records with `POST /api/export/pdf-file` and `{"pageId": "…", "rowIds": […]}` (see [OpenAPI](/openapi)).

### PDF templates {since=0.15.0}

A **PDF template** is your own layout in [Typst](https://typst.app/docs/) for **Download PDF**: logo, header and footer, margins, page numbers, conditions, loops and tables from the data – for minutes, service reports or quotes, say. In the **Download PDF** window you pick a template or the **Standard layout** at the top under **PDF template**; a database's default template is preselected there. Templates work for a page, a record, selected records and a view's records (not for sub-pages or whole spaces).

- **A database's templates:** **Export → PDF templates …** – several per database, one of them **Default for this database**. Everyone who edits the database may change them.
- **The workspace's templates:** **Settings → Workspace → Print presets → Edit PDF templates …** – for all pages and databases; owners change them. Everyone who may read the page or database can pick any template.
- **Editor:** name, **Logo** (none, the workspace's logo or a picture from Flowplan by its address `/api/files/…`), the Typst source and, on the right, the **Preview** – with sample data from the database's properties or with a real record. Errors appear below the source with their **line and column**; a click puts the cursor there.

A new template starts with an example:

```typst
#import "/flowplan.typ": *
#show: flowplan-style
#set page(header: [#logo(height: 1cm) #h(1fr) #data.workspace.name])
#for record in data.records [
  = #record.title
  #if value(record, "Status") == "Done" [*Completed*]
  #properties(record)
  #content(record)
]
```

**The data** (`data`, from `/data.json`) is resolved at export time – with the rights of the person exporting: `data.kind` (`page`, `record` or `records`), `data.page` (title, tags, properties, content), `data.database` (title, properties), `data.records` – per record `title`, `number`, `url`, `createdAt`, `cells` (every property with `name`, `type`, `text` and `value`, formulas and rollups included), `values` (by id), `byName` (text by name), `relations` (related records with title and link), `files` (name and picture) and `content`. Also `data.workspace.name`, `data.exportedBy.name`, `data.locale` and `data.logo`. Helpers from `/flowplan.typ`: `flowplan-style` (the standard layout's look), `content(x)` (a page's or record's text as the standard layout sets it), `properties(record)`, `records-table(records, fields: (…))`, `value(record, "Name")`, `logo(…)` and `picture(path)`.

- **Only what you may read:** properties hidden from you, private records and related records of databases you cannot open are not in the data at all; pictures come along only when you may read the file.
- **Sealed off:** a template reads only `/data.json`, `/flowplan.typ` and the pictures handed in – no files of the server, no network, no Typst packages. Fonts: those of the PDF file (see above). The PDF file's limits apply; the preview has 10 seconds. Each person's PDFs are made one after the other: a second one while yours is still being made or waiting is refused. {since=0.16.0}
- For scripts: `template=<id>` with `GET /api/export/pdf-file` (or `templateId` with the `POST`), the templates through `pdfTemplate.list`, `pdfTemplate.save` and `pdfTemplate.delete` in `/api/command`, the preview through `POST /api/pdf-templates/preview` ([OpenAPI](/openapi)).

### PDFs from workflows and scripts {since=0.15.0}

The same PDF file – standard layout or a PDF template – can be made without anybody clicking. The workflow node **Generate PDF** ([Workflow nodes](/workflow-nodes#pages)): **PDF of**: **A record** (empty: the triggering one, or a placeholder of an earlier step), **A page** (an id or a placeholder, **With sub-pages** if you like), **Records of an earlier step** (a placeholder on a list, such as `{{…records}}` of **Find records**; up to 1,000 from one database, in that order) or **The records of a view** (database and view, with its filters and sorting). **Layout**: the **Standard layout** with a **Print preset** of the workspace (empty: its default) or a [PDF template](#pdf-templates) of the workspace or the database. **Store**: **In the record's Files property** (the chosen one, or the only one; **Replace** swaps its files instead of adding), **At the end of a document** (a file block; empty: the page itself) or **Pass on only** – then the file belongs to the workflow page. **File name** takes placeholders; empty, it is the title. Outputs: `file` with `id`, `name`, `url`, `link` (the full address, for an e-mail or an HTTP request) and `size`, and `pages`. The step runs as the person who last activated the workflow: only what they may read goes into the PDF, and they must be allowed to change the record, property or document; encrypted spaces and journals with a PIN are refused. A PDF template that someone else changed after the activation is not used: the step fails until the workflow is activated again, so the person it runs as approves the template's new version. A workflow does not start itself again through its own PDF, and chains of workflows stop at the cascade depth. At most 60 PDFs per workspace and hour (`FLOWPLAN_WORKFLOW_PDFS_PER_HOUR`); beyond that, and when a PDF is too large, the step fails with the reason; a busy server is tried again later. A dry run checks source and target and stores nothing.

**API:** `POST /api/pdf-files` takes the selection of `POST /api/export/pdf-file` plus `saveTo` – `{"pageId": "<database>", "rowId": "…", "fieldId": "…"}` for a record's Files property, `{"pageId": "<document>"}` for a file block at the end of a document – and answers with the new file's `id` and `url`. It needs a write token; send an `Idempotency-Key` so that a retry stores nothing twice ([OpenAPI](/openapi)). Downloading stays `GET`/`POST /api/export/pdf-file`, also with a read token.

## Page break

A **page break** (`/page break`, also `/pagebreak`) sets where a new page starts in print. In the editor it is a thin dashed line labelled “Page break”; a click selects it, <kbd>⌫</kbd> deletes it like a divider, and the `⋮⋮` handle moves it.

- **Print / PDF** of a page and the [PDF with sub-pages](/export#word-pdf-with-sub-pages-and-e-book) start a new page after it; the line itself is not printed. On screen, on published pages and in presentations it stays a line.
- **Word (.docx)** gets a real page break, **e-books** a break where the reader honours it.
- **Markdown export** writes `<div style="page-break-after: always"></div>`, which Pandoc, Typora and most Markdown-to-PDF tools understand. The **Markdown import** turns it back into a page break, as well as `\pagebreak` or `\newpage` on a line of their own. Pasted HTML from Word or Google Docs with a page break also becomes the block.
- There is no page break block in [encrypted spaces](/encrypted-spaces).

## QR codes and labels {since=0.11.4}

**Page actions → More → QR code** shows the page's link as a QR code; for a record, **⋯ → More → QR code** at the top of the record (or by right-click) {since=0.18.0}. Scanned, the code opens the page or record for everyone who is signed in and may see it – for example as a label on a box of inventory. As with [forms](/forms), you can download the code as SVG or PNG, or **Print** it on a sheet with the title and link.

**Print QR labels**: in a database under **Export → Print QR labels …**, in the selection bar, or by right-clicking several selected records. It prints the selected records, otherwise those of the current view – with its filters, in its order.

- **Sheet:** A4 3 × 8 (70 × 37 mm), A4 3 × 7 (70 × 42.3 mm), A4 2 × 7 (99.1 × 38.1 mm, like Avery L7163), US Letter 3 × 10 (2.625 × 1 in, like Avery 5160) or **Custom size …** with paper, columns, rows, label size, margins and gaps in millimetres.
- **Text:** beside or below the code, the title and up to two properties, such as a box number or a location.
- **Partly used sheet:** **Leave the first places empty** skips the labels already used.
- **Print:** the preview shows the first sheet; **Print** opens the browser's print dialog. Choose "Actual size" (100 %) there and turn headers and footers off so the labels line up exactly. At most 1000 labels at once; Flowplan remembers your choice per database in this browser.
