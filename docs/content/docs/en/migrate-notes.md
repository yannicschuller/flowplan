---
keywords: Obsidian, vault, markdown, Logseq, GoodNotes, handwriting, import
---

# From Obsidian and GoodNotes

Markdown folders such as an Obsidian vault become pages or databases, handwritten notebooks from GoodNotes become Flowplan notebooks.

## From Obsidian and other Markdown folders

- **A vault as pages:** make a ZIP of the vault folder (with its `.obsidian` folder) and drop it into **Import** – Flowplan recognises the vault (by its `.obsidian` folder) and shows a preview; you can also choose the source **Obsidian** yourself, or the Notion/Markdown import, which recognises a vault as well.
  - **Folders** become pages with their notes below. A **folder note** (`Projects/Projects.md` or `Projects.md` next to the folder) becomes the folder's page itself – {since=0.12.3} also in another letter case (`Projects/projects.md`) and as `.markdown`.
  - **Wikilinks** `[[Page]]`, `[[Page|text]]`, `[[Folder/Page]]` and `[[Page#Heading]]` become links to the imported pages – resolved like Obsidian does, by path or file name. Links to notes that do not exist stay text. {since=0.12.3} When several notes or files share a name, the link leads to the closest one: the same folder first, then the one with the fewest folders in between. `[[Page.md]]` shows the page's title without `.md`, and in tables `[[Page\|text]]` with the escaped bar works too.
  - `[[Page#Heading]]`, `[[Page#^id]]`, `[[#Heading]]` and Markdown links with `#^id` become links to that heading or block; the `^id` markers at line ends leave the text and become the block's id.
  - **Embedded files** `![[image.png]]` become images; embedded notes `![[Note]]` and sections `![[Note#Heading]]` on a line of their own become [live embeds](/links-and-mentions#embedding-pages) that always show the imported page's current content {since=0.13.0}; in the middle of text and for blocks (`![[Note#^id]]`) they become links. {since=0.12.3} An embedded file missing from the vault is listed in the [import report](/migrate#import-report).
  - **Embedded PDFs, audio and video** {since=0.12.3}: `![[file.pdf]]` becomes the PDF preview, `![[memo.m4a]]` and `![[clip.mp4]]` the player – as when uploading in the editor, also for `![text](file.pdf)` and in the other imports. An embed in the middle of a sentence splits the paragraph. Other files (`![[archive.zip]]`) and files whose content does not match their extension stay file links. They count towards the import's size like any attachment.
  - **Callouts** such as `> [!note]` or `> [!warning] Title` become callouts of the matching kind. The title keeps bold, italics, code and links (`> [!tip]+ **Important:** see [[Plan]]`) {since=0.12.3}; Obsidian's `+` and `-` for folding do no harm, and a callout without a title starts right with its text.
  - **Tasks** keep their [status](/tasks-in-documents#task-status): `- [ ]` open, `- [/]` in progress, `- [x]`/`- [X]` done, `- [-]` cancelled, `- [>]` deferred. Other symbols from Obsidian themes or the Tasks plugin (`[?]`, `[!]`, `[*]`, `["]`, `[<]` …) are kept: the task counts as open, shows the symbol small in its box and is written back with the same symbol in the Markdown export and in Git. Digits such as `[1]` stay plain text.
  - **Tasks in tables** {since=0.12.3}: `[ ]`, `[x]` or `- [ ] Text` at the start of a table cell – several too, separated by `<br>` – become tasks in the cell, with the same states. Header cells, code (`` `[ ]` ``) and escaped brackets (`\[ \]`) stay text. The Markdown export and the [Git connection](/git-and-issues#git-connection) write them into the cell as `- [x] Text`, so they are tasks again on the next import.
  - **Tags** from the frontmatter (`tags:`) and in the text (`#tag`, not in code) are collected: on pages as the page's tags, in a new database in the *Tags* property – together with *Folder* for where a note came from. {since=0.12.3} Colour codes in the text such as `#ff00aa` or `#1a2b3c` (six or eight hex digits mixing letters and digits) do not become tags; `#fff` or `#cafe` stay tags, as in Obsidian. Further frontmatter keys become [properties](/import-export-versions#frontmatter-records-as-markdown-files) on pages. {since=0.12.3} In a new database they become columns, of the type the whole vault shows (select, multi-select, number, date, checkbox …). At most 80 columns and 100 options per column come along; what goes beyond is listed in the [import report](/migrate#import-report). A key named like a fixed column gets a number, such as *Name (2)*.
  - **Dates, icon and cover** {since=0.12.3} from the frontmatter become the page's instead of properties: `created` (or `date created`, `creation date`) as the creation date, `updated` (or `modified`, `date modified`, `last modified`) as the date of the last change, `icon` with an emoji as the icon and `cover`, `banner` or `image` with an image of the vault (`image.png`, `[[image.png]]` or `![](image.png)`) as the cover. A value that does not fit – a word instead of a date, an icon name instead of an emoji, a web link as the cover – stays a property.
  - **Highlights** `==text==` {since=0.12.3} become highlights, formatting inside included. **Comments** `%%…%%`, on one line or across several, are left out, as Obsidian hides them in reading view; the import report counts them per page. In code, `==` and `%%` stay as they are, and a `%%` without its counterpart stays text.
  - **What Flowplan has no counterpart for** {since=0.12.3} is listed in the [import report](/migrate#import-report): Dataview queries (` ```dataview `, ` ```dataviewjs ` and inline queries such as `` `= this.file.name` ``) arrive as code and are not run, and Obsidian Bases (`.base`) are not carried over.
  - **Canvases** (`.canvas`) become [whiteboards](/whiteboards) in the folder they sit in. {since=0.12.3} Text cards become sticky notes – headings bold, lists, bold, italic and web links stay, the rest becomes plain text. File cards with a note or another canvas of the vault become page cards, images (PNG, JPEG, GIF, WebP) come along, other files become a sticky note with their name. Link cards (`http`/`https` only) stay link cards, groups become frames with their label, connections arrows with their label, side and arrowheads. Obsidian's six colours become the matching whiteboard colours, custom colours stay. `[[Map.canvas]]` in a note leads to the whiteboard. What does not come along – an unknown or broken element, a missing file, a canvas that is not valid JSON – is listed in the [import report](/migrate#import-report); the rest arrives regardless. Importing as a database leaves canvases out.
  - **Drawings of the Excalidraw plugin** (`.excalidraw.md`, or a note with `excalidraw-plugin` in its frontmatter) become [whiteboards](/whiteboards) in their folder, compressed ones too. {since=0.13.3} Shapes, texts, arrows and freehand strokes arrive as with the Excalidraw import, embedded pictures (PNG, JPEG, GIF, WebP) from the vault. `[[Drawing.excalidraw]]` in a note leads to the whiteboard, `![[Drawing.excalidraw]]` becomes a link. A drawing that cannot be read stays a page; it and missing pictures are listed in the [import report](/migrate#import-report). The Notion/Markdown import recognises such drawings as well. Importing as a database leaves them out.
- **Notes with frontmatter into an existing database:** in a database choose **Import → CSV, Excel, Numbers or Markdown** and pick the `.md` files or a ZIP. The YAML properties become columns – see [Frontmatter](/import-export-versions#frontmatter-records-as-markdown-files).
- **Aliases:** `aliases: [PAC, Pompe à chaleur]` (or `alias:`) in the frontmatter becomes the page's [aliases](/page-tags#aliases) or the record's [Aliases](/properties-and-formulas#aliases) property. @ mentions, search and unlinked mentions then also find "Chauffage" by "PAC", and the Markdown export writes them back as `aliases:`.

### Daily notes, templates and embedded notes {since=0.12.3}

When the vault has daily notes, a templates folder or embedded notes, the import preview shows a switch for each:

- **Daily notes into the journal** (on): Flowplan reads the folder and date format from the settings of the core plugin *Daily notes* (`.obsidian/daily-notes.json`, otherwise from *Periodic Notes*); without a format, `YYYY-MM-DD` applies. Every note in the folder whose name matches the format becomes a day in the [journal](/journal) – if the day exists already, the note is appended to it. The format may contain folders (`YYYY/MM/YYYY-MM-DD`), and a note moved into a subfolder with the date as its name counts too. Understood are `YYYY`, `YY`, `M`, `MM`, `MMM`, `MMMM` (English and German month names), `D`, `DD`, `Do`, weekdays (`d` to `dddd`) and text in `[…]`. Notes that do not match, and formats with weeks or times, stay pages and are listed in the [import report](/migrate#import-report). Links to a daily note lead to its day.
- **Templates folder as templates** (on): the notes in the folder of the core plugin *Templates* (`.obsidian/templates.json`) become [saved templates](/templates#your-own-templates) instead of pages. `{{title}}`, `{{date}}` and `{{time}}` become the [placeholders](/templates#placeholders-in-page-templates) `{{Title}}`, `{{Today}}` and `{{Now}}`, filled in when a page is created. A format such as `{{date:DD.MM.YYYY}}` is dropped – the date follows your settings. Other variables and Templater commands (`<% … %>`) stay as written and are listed in the import report.
- **Insert embedded blocks as content** (off) {since=0.13.0}: whole notes (`![[Note]]`) and sections (`![[Note#Heading]]`) on a line of their own always become [live embeds](/links-and-mentions#embedding-pages) – not copies; they always show the current content. The switch is about embedded blocks (`![[Note#^id]]`): instead of a link, Flowplan inserts the block. The copy sits in a callout that links to its source with "From Note"; later changes to the source do not come along. In the middle of text embeds stay links. Also kept as links are a block that embeds itself (also through others), embeds deeper than three levels and anything beyond 200 KB of inserted content per page or 5 MB per import. The import report lists every copy and every link.

## From GoodNotes

Bring notebooks over from GoodNotes (5 and 6, on iPad, iPhone and Mac) as **PDF**. Every PDF becomes a [notebook](/notebooks) titled by its file name, every page a sheet with that page as its background – in the same size and orientation. You keep writing on it in Flowplan.

### Export from GoodNotes

**One notebook:**

::: steps

1. Open the notebook in GoodNotes.
2. Tap **Share** or **Export** at the top (depending on the version, the icon with the arrow or in the **⋯** menu) and choose **Export this notebook** – not just the current page.
3. Choose **PDF** as the format. If GoodNotes offers **Include page templates**, leave it on; otherwise ruling, grids and inserted PDF pages are missing from the background.
4. Save the PDF to **Files**, AirDrop it to your Mac, or open Flowplan in the browser and import it right away.

:::

**Several notebooks:** in GoodNotes' document overview, mark several notebooks with **Select** and export them together as PDF. Whether GoodNotes hands you single PDFs or a ZIP depends on the version – Flowplan takes both.

**All notebooks at once:** in GoodNotes' settings, turn on **Auto-Backup**, choose a cloud service (iCloud Drive, Google Drive, Dropbox or OneDrive) and set the format to **PDF**. GoodNotes then puts every notebook as a PDF into the backup folder, with your folders. Download that folder as a ZIP (Google Drive and Dropbox offer this in the browser; on a Mac, use **Compress** on the folder in Finder). The menus are named slightly differently depending on the GoodNotes version.

### Import into Flowplan

::: steps

1. Open **Import** and choose **GoodNotes** as the source.
2. Drop or choose the PDF – or several PDFs at once, or a ZIP of PDFs.
3. **What & where** shows how many notebooks and sheets will be created and what is skipped; choose the target space there.
4. **Import now** creates the notebooks, **Open** shows the first one. {since=0.14.1}

:::

{since=0.13.3} **PDFs detected automatically:** drop a PDF without choosing a source and the **Options** ask how the PDF is imported – **As a file page** (the default: a page with the PDF viewer, as when you drop the PDF into the sidebar; from a ZIP one page per PDF) or **As a notebook to write on**. With the source **GoodNotes**, notebooks are created without asking.

Good to know:

- **Several PDFs** give several notebooks. **Folders** in the ZIP (such as the backup's folders) become parent pages; notebooks are listed in natural order ("Book 2" before "Book 10").
- **Handwriting and highlights** from GoodNotes are part of the PDF and stay sharp, but in Flowplan they belong to the background: you can write over them, but you cannot move or erase the old strokes one by one.
- **Search:** the PDF's text – typed text and, when GoodNotes exports it, the recognised handwriting – is indexed as for every PDF (the first 200 pages of each PDF). New handwriting in Flowplan is [recognised](/notebooks#recognising-handwriting-iphone-and-ipad) on iPhone and iPad.
- **Limits:** up to 500 pages per PDF (the preview names further pages and leaves them out), 1000 sheets per notebook, a PDF or ZIP of up to 100 MB. Damaged or password-protected PDFs and other files in the ZIP are skipped and named in the preview.
- Notebooks are only created when importing **as pages**, not as a new database.

Flowplan cannot read **the GoodNotes format (`.goodnotes`)** and backups in that format: it is GoodNotes' own, undocumented format and changes between versions. Flowplan recognises such files and tells you what to do – export the notebook as PDF, or switch Auto-Backup to PDF. When a ZIP holds `.goodnotes` files next to PDFs, the PDFs are imported and the others are listed in the preview.

PDFs from other note apps such as Notability, Noteshelf or OneNote become notebooks the same way.
