---
keywords: notebook, handwriting, apple pencil, stylus, goodnotes, paper
---

# Notebooks and handwriting

A **notebook** is a page of sheets to write on – with the Apple Pencil, another tablet pen, a mouse or a finger, like a paper notebook. The sheets sit one below the other and you scroll through them. Each sheet has its paper (lined, grid, dotted, Cornell, music staff …) or a page of a PDF as its background. There is also **handwriting in documents**: a drawing block in the middle of the text.

![A notebook: the sheet overview with two sheets on the left, a sheet of lined paper with handwritten lecture notes, a boxed formula, highlights and a sketch on the right](/screenshots/notebook.webp "A notebook: lined paper with pen and highlighter; a rectangle has snapped around the formula.")

## Creating a notebook

**New page** → **Notebook** (or **New notebook** in the command palette). A new notebook starts with one sheet of lined A4 paper.

**From a PDF:** in the same dialog, choose a file under **Open a PDF as the notebook**. Every page of the PDF becomes a sheet with that page as its background – lecture slides, worksheets or forms are then written on as if printed. **⋯ → Import PDF …** adds more PDF pages to an existing notebook, after the current sheet. Up to 500 pages per import and 1000 sheets per notebook.

**From GoodNotes and other note apps:** export the notebooks as PDF and import them under **Settings → Import & export → Import** with the source **GoodNotes** – several at once or as a ZIP, every PDF becomes a notebook. Step by step: [Moving from GoodNotes](/migrate-notes#from-goodnotes).

## Paper

| Template | Looks like |
| --- | --- |
| Blank | no lines |
| Lined (college) | lines 7.1 mm apart (college ruled) with a margin |
| Lined (wide) | lines 8.7 mm apart (wide ruled) with a margin |
| Grid (5 mm) | squared paper |
| Dotted | dots every 5 mm |
| Cornell notes | title band, cue column on the left, summary at the bottom |
| Music staff | 12 staves (8 in landscape) |

Plus **A4** or **Letter**, **portrait** or **landscape**, and **light** or **dark**. On dark paper, black ink shows light and the highlighter glows.

{since=0.13.0} More sizes: **A5**, **B5**, **Square**, **Widescreen 16:9** (like a presentation, in landscape) and **Custom size** with width and height in millimetres (about 25 to 1000 mm). Paper also comes in **Cream**, **Grey**, **Light blue** and **Light green**; the lines match the colour. The PDF export keeps size and colour. Older app versions show a sheet in a new size or colour with the notebook's paper (or light A4).

The lines icon in the toolbar (or **⋮ → More → Change paper …** on a sheet) opens the choice. **Apply to**:

- **This sheet** – only the current sheet gets its own paper;
- **Notebook default** – for all sheets without their own paper and for new sheets;
- **All sheets** – sets the default and removes every sheet's own paper.

Sheets from a PDF keep their PDF page and its size.

## Writing

Whoever may edit the page writes right away – there is no "Annotate" step as in the PDF viewer. At the top is the toolbar: **Pen** (with pressure), **Highlighter**, **Eraser** (whole strokes or partial), **Lasso** (move, resize, recolour, copy, duplicate, delete), **Text** and **Laser pointer**, three favourite pens, colours, widths and the pen settings. They work as when [annotating PDFs](/media-and-files#annotate-pdfs): only the pen writes once you have used it, fingers scroll and zoom, a resting hand leaves no marks; holding still at the end of a stroke straightens it into a line, rectangle, ellipse …

Everything is saved as you write (on the right of the toolbar: *Saved*). Every change of a sheet is a version. When two people write on the same sheet at the same time, both keep their strokes; a notice says that someone wrote along. What others write appears after a few seconds.

Readers of the page see all sheets, zoom and export, but no tools.

Besides the preset widths, the slider button sets any line width, with a preview. The **+** after the colours opens a custom colour (colour field, hue, hex value); your recent custom colours are remembered on the device. For **Text** you choose the size (8–96 pt) and the font there: Default, Instrument Sans, Instrument Serif, JetBrains Mono, Caveat or Patrick Hand. In the PDF export Caveat and Patrick Hand come out as Helvetica, Instrument Serif as Times and JetBrains Mono as Courier.

With 'Insert PDF …' (in the plus menu or under 'More actions') you add a PDF to an existing notebook – before the first sheet, after any sheet or at the end; in the sheet overview, a sheet's menu offers 'Insert PDF before/after …' under 'More'. Each PDF page becomes a sheet of its own with the page as background that you write on as usual (at most 500 pages per PDF, 1000 sheets per notebook). Two fingers zoom smoothly at the spot between them and move the sheets; on a trackpad, pinch or use Ctrl + scroll, and the Apple Pencil keeps writing undisturbed.

**PDF as an attachment** {since=0.11.0}: in the **Insert PDF** dialog you choose **As sheets** (as before) or **As an attachment**. An attachment stays a whole PDF and does not become a sheet: it sits in the **Attachments** strip above the sheets and opens with a tap in the [side panel](/media-and-files#pdf-in-the-side-panel) beside your sheets – to read, annotate and take regions from, which land on the sheet as a picture with a link to the PDF page. The **×** on an attachment takes it off the strip; the file stays on the page.

Every tool in detail

**Links and contents of the PDF** {since=0.13.0}: links in an imported PDF keep working on its sheets. A link to another page of the PDF jumps to the sheet made from that page; a link to a website or an email address asks first (**Open link: example.com?**). So that links don't get in the way of writing, they react only when no writing tool is in hand – with the **Lasso** or the **Laser pointer**, and always for readers of the notebook; with any other tool a tap works on the sheet as usual. If the PDF has a table of contents, it becomes the notebook's contents when you insert the PDF: its chapters appear in the **Contents** tab of the sheet overview, on the sheets of their pages and among your own chapters in sheet order. – keyboard shortcuts, favourite pens, shapes and ruler, lasso, handwriting to text, pictures and stickers, audio – is under [Notebook tools](/notebook-tools).

## Sheet overview

**Overview, contents and presenting.** "All sheets and contents" opens every sheet as a grid. Tap a sheet's bookmark and filter with "Bookmarks only". Search finds titles, typed text and recognised handwriting and marks the matches. To reorder, drag a sheet with the mouse, hold and drag it with a finger or the Pencil, or move it with Alt + arrow keys. Under "Select" (Shift for a range) you duplicate, move or copy several sheets to another notebook, change their paper, export them as PDF or delete them. Deleting can be undone at once and restored for 30 days from "Deleted sheets …". The "Contents" tab lists your chapters (a sheet's menu → "More" → "Mark sheet as a chapter", indent, outdent, rename) and your bookmarks; a tap jumps there. {since=0.18.0} On a keyboard, Alt + → indents a chapter and Alt + ← outdents it. "Insert link …" (under "More" as well) links to another sheet or page. "Present" shows the notebook full screen, sheet by sheet (arrow keys, Page Up/Down, swipe), with a laser pointer and a marker that fades after a few seconds. Anyone who has the notebook open, even read-only, sees "Follow" and then your sheet and pointer live. Select typed text with the lasso and 'Add to the contents as a heading' adds an entry to the contents that jumps to that spot. With several sheets selected in the overview, 'Paper …' changes the paper of all of them at once.

The sidebar icon on the left of the toolbar shows all sheets as previews; a tap jumps to the sheet. With **⋮** on a preview: **Bookmark**, **Rename …**, **New sheet after**, **Duplicate** (with everything on it), **Move up**, **Move down** and **Delete**. {since=0.18.0} Rarer entries are under **More**: mark the sheet as a chapter, insert a link or a PDF, change the paper and **To another notebook …**. You also change the order by dragging a preview or with ++⌥ ↑/↓++ on the focused preview. **+** in the toolbar adds a sheet **after the current sheet** or **at the end**, as does **Add sheet** below the last sheet.

## Exporting as PDF

**⋯ → Export as PDF** downloads the notebook as a PDF: one page per sheet in the sheet's size, paper and handwriting as vectors (sharp at any zoom), PDF sheets with their original page including its text. The Markdown export puts the notebook into the ZIP as a PDF as well and writes a short Markdown file with a link to it and the recognised text. The PDF, Word and EPUB exports show the sheets as pictures (Word: only their text). Published and shared notebooks are read-only.

## Handwriting in documents

Type `/draw` in a document (also `/zeichnen`, `/dessin`, `/handwriting` or `/sketch`): a **drawing block** across the full width appears and you draw in it right away – the toolbar with the block's **paper** (**Blank**, **Lined**, **Grid**) and **Done** is already there. {since=0.9.8} The new block comes fully into view with its toolbar – also at the end of a long page and as the on-screen keyboard closes; if it's taller than the visible area, its top edge goes to the top. {since=0.11.1} With the first new drawing block on a device, a short tip at the top of the block shows for a few seconds where you change the height after **Done**; tap it to hide it at once. {since=0.10.0} Drag the bottom edge to change the **height** (or use the arrow keys on the handle); while you draw, the handle is hidden so a resting hand can't move it. {since=0.10.0}

**Resting your hand** {since=0.9.8}: when you open the block with a pen or a finger, the rest of the app is protected from touches until **Done** – a resting hand or a stray pen stroke next to the block doesn't scroll, tap anything or move the cursor. To finish, use **Done** on the block or <kbd>Esc</kbd>; when the block's toolbar is scrolled out of view, a separate **Done** button appears at the top (or bottom) of the screen. If the block scrolls out of sight entirely – say when you scroll far with two fingers – touches scroll the page again so you can swipe back to it; drawing goes on until **Done**. {since=0.11.0} On the block itself too: when you draw with a pen, your resting palm is ignored – it doesn't draw or scroll the page while the pen is down or was just used, nor when you then slide it on to the next line without lifting it. {since=0.11.1} While you draw, no touch on the block scrolls the page – not a single finger, not even with the pen away, and not on the toolbar or the block's edge either; so the page stays put even when the tablet doesn't recognise your hand as one. Two fingers on the block scroll the page; without a pen you draw with one finger. {since=0.14.1} An e-ink tablet's stylus draws too when the tablet reports it as a finger or a mouse; if it reports it as a finger only as it touches down, **Draw with the pen only** stays off so that it keeps drawing. Resting your hand while drawing with a finger (or such a stylus) keeps the stroke going instead of scrolling the page. {since=0.14.1} While you draw there's no cursor in the text, so what you write with the Apple Pencil stays handwriting and isn't turned into text by Scribble. A hovering Pencil shows a dot where it would draw and highlights the button under it. Opened with the mouse, there is no protection; a click next to the block ends drawing as before.

**Drawing again** {since=0.10.0}: you open an existing drawing block only with **Draw** at its top right – with a pen, a finger and the mouse alike, so editing is always intentional. On the surface of a closed block the Pencil behaves like a finger: it scrolls the document and taps, but doesn't draw. A new drawing block still starts in drawing mode right away.

**Block menu** {since=0.10.0}: next to **Draw**, **…** opens the block's actions: **Move up** and **Move down** move it by one block, **Duplicate** puts an independent copy with the same drawing below it, **Reset height** restores the default height, and **Delete** removes it (Undo brings it back). This way you reach these actions on an iPad too, where the handle to the left of the block is hard to hit with the pen in your hand. On locked or read-only pages there is neither **Draw** nor **…**.

![A drawing block on grid paper in a document: three sketched app screens with arrows and a red note, the toolbar above it](/screenshots/draw-block.webp "A drawing block in the middle of a document, with Grid paper and the toolbar.")

The handwriting belongs to the block and is saved as you draw. For working together this means: when several people draw in the same block at once, their strokes are merged instead of overwritten; the text around it you edit together as always. Copied or duplicated blocks (also into another document) take their drawing along and are independent afterwards. Permissions, locking and the trash work as for the document; on published pages, in share links and in exports the block shows as a picture.

**In records** {since=0.13.0}: a database record's document takes a drawing block with `/draw` too. The drawing belongs to the record – its permissions apply, [permissions per record](/databases#permissions-per-record) included; a duplicated record gets its own copy, and the drawing goes to the trash with the record. Search finds the record by typed and recognised text. This is how you write [flashcards by hand](/flashcards-card-types#handwriting-and-scratchpad).

## Recognising handwriting (iPhone and iPad)

In the Flowplan app for iPhone and iPad the device itself recognises what you write – the strokes do not leave the device for this:

- **Search:** shortly after saving, the handwriting of a sheet, a drawing block or a PDF page is recognised and its text saved along. Search then also finds notebooks, documents and PDFs by what is handwritten.
- **Convert to text:** select handwriting with the **lasso** and choose **Convert to text** (the *Aa* icon) in the selection's bar. In a notebook and on PDFs, typed text replaces the strokes in their place; in a drawing block the text becomes a paragraph below the block. Undo brings the strokes back.

**Android** {since=0.16.0}: the Flowplan app for Android recognises handwriting on the device as well, with Google's ML Kit. The app downloads the recognition model for your phone's language (about 20 MB) once, the first time; only the model comes to the device, your strokes go nowhere. Until it is there, nothing is recognised.

In the browser and the desktop app there is no recognition; **Convert to text** does not appear there. Text typed on sheets, in drawing blocks and on PDFs is searchable everywhere.

## Limits

- [Encrypted spaces](/encrypted-spaces) have no notebooks and no drawing blocks.
- Locked pages show the handwriting; it can be changed after unlocking.
- A notebook's page versions only hold its appearance; each sheet has its own versions of the handwriting.
- Drawing blocks exist in documents, journal days and {since=0.13.0} the documents of database records – at most 500 per document or record.
