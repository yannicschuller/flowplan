---
keywords: Word, Excel, PowerPoint, OpenDocument, docx, xlsx, pptx, odt, ods, odp, edit office files, Collabora Online, OnlyOffice, Euro-Office, WOPI, office server, edit together, new file, PDF, CSV, presenter view, transition, invoice, minutes
---

# Editing office files

You edit Word, Excel and PowerPoint files right in Flowplan, several people at once too. Flowplan has editors of its own for text documents, spreadsheets and presentations. The files stay ordinary `.docx`, `.xlsx` and `.pptx` files that other programs open as well.

If the administrators run an office server (Collabora Online, OnlyOffice or its fork Euro-Office), that opens the files instead. [Setting up an office server](/office-server) explains how.

## Editing a file {since=0.17.0}

**Edit** opens the file: Flowplan's editor appears next to the sidebar, an office server in a new tab. You find it

- in [folders](/folders) in the file's menu (**⋯**, right-click or long press),
- at the top of the preview,
- below a file's card in a document,
- next to a file in a files property.

Others can open the same file at the same time; you see each other by name. Whoever may only read the page sees the file in the editor but changes nothing. When two people write in the same cell or the same text of a slide at once, one of the two texts stays; whoever's text was replaced sees a note and can copy it. {since=0.17.1}

### New files

- **In a folder**, **New office file** creates a text document, spreadsheet or presentation and opens it.
- **New page → Office** asks for a name and a space. The file goes into the folder **Office** of that space, which is created if it isn't there yet.

At **Start with**, **Blank** is the default. Or the file starts with a structure:

| Kind | To choose from |
| --- | --- |
| Text document | **Letter**, **Meeting minutes**, **Price quote** |
| Spreadsheet | **Budget**, **Timesheet**, **Invoice** (with working formulas) |
| Presentation | **Pitch**, **Status report** |

Replace what is in [brackets]. Which details and which tax rate belong on your invoice is for you to check. If an office server creates new files as OpenDocument, they are always blank.

### Saving and versions

The editor saves by itself. Everything that happens in one session becomes **one** [version](/media-library#versions-of-a-file) of the file, even when several people write. A session starts when the first person opens the file for editing and ends when the last one closes it. The file as it was before stays under **Versions …**. The version's number counts every save, so it can skip some.

Files, their versions and changes not yet written to the file count towards the [storage](/media-library) of the account and the workspace.

If someone uploads a new version meanwhile, it isn't lost: Flowplan's editor says that there is a new version. What you have written so far becomes a version of its own under **Versions …**, and you can download it. Collabora Online asks which content should count. OnlyOffice can't ask; there the content from the editor counts, and the uploaded file is under **Versions …**. If your instance keeps no earlier versions at all, it is gone in this case.

## Flowplan's own editors (beta) {since=0.17.0}

The editors are new. They do the usual things, not everything Word, Excel and PowerPoint can do. What they don't show stays in the file. If saving would lose something, a note above the file says so before your first change.

At the top you see whether everything is saved and who else is in the file. **Saved** means it is in the file. If you close the tab before that, the browser asks first. If you close it anyway, the changes get into the file as soon as someone opens it for editing in the editor again.

### Downloading

**Download** at the top right opens a menu. **Word**, **Excel** or **PowerPoint** downloads the file itself. The other formats are made in the browser from what is open right now, even if it isn't saved yet.

- **PDF** opens the print dialog, where you choose "Save as PDF". The text stays selectable. Spreadsheets are fitted to the page width, very wide ones are spread over several pages, and frozen rows repeat on every page. Hidden sheets and slides are left out, and so are pictures in spreadsheets.
- **Text document**: **Markdown**, **Web page (HTML)** and **Plain text** keep headings, lists, tables and footnotes, Markdown and the web page the pictures too. Tracked changes count as accepted. Comments, headers and footers are left out.
- **Spreadsheet**: **CSV, this sheet only** holds the open sheet, in English with commas and decimal points. **OpenDocument** holds all sheets with formulas, colours and borders; if something is missing, a notice says so.
- **Presentation**: **Pictures of the slides** makes a PNG of every slide, in a ZIP file if there are several.

### Text documents

Pages as on paper, with paragraph styles, fonts, lists, tables, pictures, links, headers and footers. **Find in the document** replaces, too.

- **Insert → Table of contents** collects the headings of levels 1 to 3 and puts them before the paragraph with the caret. A click jumps to the place. After changes, choose **Insert → Update table of contents**. In the file it is a real Word table of contents.
- **Insert → Footnote** puts a footnote at the caret. Its text is at the foot of the page; click it there to change it.
- **Page setup** sets paper size, portrait or landscape, margins and page numbers, for the whole document or only the current section.
- **Outline** shows all headings beside the pages, to jump with.
- **Comments**: select text and choose **Comment on the selection**. All comments and their replies are on the right.
- **Track changes** marks what you write and delete. Others accept or reject it under **Comments and changes**, or later in Word.
- **Undo** takes back only your own changes.
- Links on pictures and a digital signature are lost when saving.

### Spreadsheets

Several sheets, formulas, number formats, fonts, colours, borders, merged cells, frozen rows and columns. **Functions** suggests the most common ones. You write formulas in your language, in English, German, French, Spanish or Italian, otherwise in English; in the file they are stored so that Excel understands them in any language. <kbd>Tab</kbd> goes from cell to cell, <kbd>Esc</kbd> and then <kbd>Tab</kbd> leaves the grid. A screen reader reads the chosen cell and its value. {since=0.17.2}

The **Data** menu holds:

- **Sort ascending** and **Sort descending**: whole rows are ordered by the column of the chosen cell. With **First row is a heading**, that row stays on top.
- **Conditional formatting …**: rules colour cells, for example from a value on, for duplicates, as a colour scale or data bars. Rules from Excel files are in the same list.
- **Dropdown list …**: gives cells a list, from your own values or from other cells. The arrow at the cell or **Alt+↓** opens it. **Other values** decides what happens to anything else that is typed. As in Excel, pasted values aren't checked.
- **Insert chart …**: the selected cells become a column, bar, line, area, pie, doughnut or scatter chart. You change its kind, range, title, legend and colours beside it. Drag it or use the arrow keys to move it, use the handles to resize it and press **Delete** to remove it.
- **Insert Flowplan database …**: the columns and records of a view go into the sheet from the chosen cell on, 10,000 at most. Later changes in the database don't follow, and everyone who may open the file sees the values.

**Find and replace** (**Ctrl/Cmd+F**) searches this sheet or all sheets.

- Pivot tables, comments, pictures and table filters aren't shown here. They stay in the file.
- Kinds of charts Flowplan does not draw (such as 3D or combo charts) appear as a placeholder and stay in the file.
- In very large spreadsheets (more than 100,000 cells), undoing a deleted row takes a few seconds.

### Presentations

Slides with layouts, text, shapes, pictures, tables and speaker notes. **Present** shows the slides on the full screen.

- **Present with presenter view** opens a second window with the current and the next slide, your notes and the time. Drag the window with the slides to your audience's screen and press **F** there for full screen. On a phone, **Notes** shows your notes below the slide while presenting.
- **Transition** sets how a slide appears: **Fade**, **Push in** or **Wipe**. **Apply to all slides** sets it everywhere. It is in the PowerPoint file too. If your device is set to reduce motion, it is skipped. Transitions Flowplan doesn't know stay in the file and appear here as a fade.

- You see charts on slides but can't change them here. The same goes for text in groups and in SmartArt.
- Animations don't play here. They stay in the file.
- If two people change the same table at the same time, the last change counts.

### Limits

- Only `.docx`, `.xlsx` and `.pptx`. OpenDocument, older formats and files with macros still open in the [preview](/file-previews).
- At most **40 MB** per file.
- If the connection drops for a moment, you keep writing; the changes go out as soon as it is back. To open a file you need a connection.
- While the file is open in another program, for example through the [network drive](/network-drive), you can only view it here.

### Switching them off

The administrators switch the editors off under **Settings → Instance → Extensions & domains → Editing office files → Flowplan's own editors (beta)**. Then there is only the preview. With an office server, that always opens the files.

## What doesn't work {since=0.17.0}

- **Encrypted spaces**: the server can't read the files.
- **Protected pages and journals with a PIN**: their files don't open in the editor.
- **Share links and published pages**: visitors without an account only see the preview.
- **Files from the chat**: put them in a folder first.
- **Renaming and "Save as"** in the editor: do both in Flowplan.
