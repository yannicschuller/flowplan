---
keywords: image, file, attachment, upload, pdf, embed, youtube, google drive, google docs, google maps, my maps, nextcloud, map, media, voice note, transcription, 3d, cad, stl, step, obj, gltf, 3mf, iges, dxf, dwg, drawing, layer, measure
---

# Images, files and voice notes

Images, files, PDFs and embeds in documents – upload, annotate, delete again – and voice notes that Flowplan can transcribe.

## Images, files and embeds

- **Pasting from the clipboard** (++⌘ V++) or dragging in uploads images and files. Images can be resized at their edges.
- **Image toolbar**: point at an image (on a phone: tap it) and a small bar appears at its top right: **Comment**, **Caption**, **Replace image** (place, width, caption and alignment stay), **Crop**, **Rotate**, **Download**, [**Expand image**](/en/file-previews#expand-images-and-diagrams) and **…** with alignment (left, centre, right), **Mark up image**, **Copy image**, **Copy link to block** and **Delete**.
- **Photos are scaled down before uploading**: at most 2560 px on the longer side, stored as WebP. The camera rotation is kept, metadata such as the location is removed. {since=0.17.1} Imports, TIFF, DNG, MP4 and MOV lose it too, except a track recorded along the way (drone). GIFs, SVGs and already small files stay unchanged. Attachments in file properties and forms are stored as they are.
- **While a file uploads**, a placeholder with its name, progress (percent and MB) and **×** to cancel shows where it will land, one line per file; keep writing meanwhile, the file still lands there. {since=0.12.0} If you leave the page or close the tab before it has arrived, Flowplan asks first. {since=0.18.0}
- **PDFs** span the document's full width: name and size, then the current page with **3 of 12** to page through. {since=0.14.0} **Display** in the block menu switches between **Compact** (the small card), **Full width** and **All pages**, which stacks the first 10 pages; **Show all … pages** brings the rest. {since=0.18.0} A click on the page opens the PDF viewer with zoom and **Download**. Two fingers zoom and move the pages; on a trackpad use the pinch gesture or Ctrl + scroll. The buttons and <kbd>⌘</kbd> <kbd>+</kbd>/<kbd>−</kbd> change the zoom in steps of 25 %. <kbd>Esc</kbd> closes the viewer. The same goes for PDFs in the media library, file properties and on published pages. In editable text, <kbd>⌘</kbd>-click a link to a PDF to open the viewer. In the viewer you can write on the PDF – see [Annotate PDFs](#annotate-pdfs).
- **Mark up images**: double-click an image (or the pen in the toolbar while the image is selected, or **… → Mark up image** in the image toolbar) to open it for editing – with **pen**, **highlighter**, **arrow**, **rectangle**, **circle** and **text**, seven colours and three line widths, undo with ++⌘ Z++. **Save** creates a new image; the original and the markings stay with it, so you can change or remove them later. Two fingers zoom and pan (up to 8×), on a computer ⌘/Ctrl + wheel; **Fit** shows the whole image again. {since=0.11.0}
- **Change markings**: with **Select** (or **Text** on a text), click or tap a marking – also after saving. Drag it or its left handle to move it; the corner handle resizes text and shapes, ✕ deletes. ++Tab++ goes from marking to marking, arrow keys move (++⇧++: bigger steps), ++Delete++ removes, ++Esc++ deselects. Double-click or double-tap a text to edit it; its colour and size stay. Each move or resize is one step for ++⌘ Z++. With **Draw with the pen only**, a tap selects and the handles follow a finger too. {since=0.13.2}
- **Crop and rotate images**: **Crop** in the image bar shows the whole picture with a frame. Drag the frame or its handles (bigger on a phone), or focus a handle and move it with the arrow keys (++⇧++ for bigger steps) – the new size is announced. Choose **Free**, **1:1**, **4:3**, **16:9** or **Original**; ++Enter++ or **Done** applies, ++Esc++ cancels. **Rotate** turns the picture 90° left or right or flips it horizontally or vertically. The file stays unchanged: the crop is a setting of the image, so undo and editing together include it, and **Reset** brings back the whole picture. Exports (PDF, Word, EPUB, Markdown), print and published pages show the cropped picture. Photos from phones always appear upright. A page's cover is cropped and turned the same way under **Change cover**. {since=0.13.0}
- **Media** in the sidebar collects all uploads of the workspace for reuse.
- {since=0.12.4} In **Media** every file has a menu (right-click, long-press on touch screens): the same as in a [folder](/folders), under **More** **Open page “…”** and, for spreadsheets, **As database** (see [Spreadsheets](/file-previews#spreadsheets)). {since=0.18.0}

Use files from **Media** in other places without copying them, and merge duplicates: see [Media library](/media-library). {since=0.13.4}

### Upload files as pages of their own {since=0.12.1}

A file uploaded straight into a space instead of a page becomes a document of its own, titled with the file name and showing the file's usual preview; write below it as on any page.

- **Drag and drop:** drag files onto a space in the sidebar (they land at its top level) or onto a page (they become its sub-pages); a dashed outline shows where. Moving pages in the page tree works as before.
- **Upload file …** is in the **New page** window (through **+** on a space or a page) and in the **…** menu of a space. You can choose several files at once.
- {since=0.12.4} **With the kind Database:** if you choose **Database** in **New page** first and then **Upload file …**, a `.csv`, `.xlsx` or `.numbers` file becomes a new [database](/databases) in the same place instead of a page, and opens right away. The first row names the properties, Flowplan picks their types from the values (number, date, checkbox, URL, otherwise text), the first column becomes the title and the file name the name. If the workbook has several sheets, you pick one; the database is then called “File – Sheet”. The file itself is not stored. Other files still become pages of their own.
- **In Media**, **Upload …** asks for the space and, if you like, the page they go below.
- **Several files** upload one after the other. A window at the bottom left shows each with its progress and **×** to cancel; the arrow opens its page once it exists. A refused file (too large, storage full) shows the reason there; the others carry on.

The usual upload limits and permissions apply, and a connection to the server is needed. In [encrypted spaces](/encrypted-spaces), drop files into a page instead. From the apps for iPhone, iPad and Android: [Share from other apps](/mobile-capture#share-from-other-apps).

### Deleting media

In **Media**, select files with their checkbox and choose **Move to trash** (or the file's trash icon) – no confirmation, as it can be undone. Whoever may edit the file's page may delete it; viewers and guests can't.

- **Not used**: files no page, record, whiteboard or comment of the workspace contains any more carry this badge; the **Not used** filter shows them, **Delete all unused** trashes them after a confirmation. Older versions don't count as a use and may still show them.
- Removing an image from a document doesn't delete the file – it then just counts as not used.
- Old cover images of a page that are no longer used can also be removed right in **Change cover**, see [Page actions](/pages-and-spaces#page-actions). {since=0.11.0}
- In the trash a file can't be opened anywhere, not even through shares and publications; pages showing it have a **File missing** placeholder. Restoring brings it back unchanged.
- It is deleted for good (also in the `uploads` folder and [object storage](/storage-and-backups) such as S3) only when the trash is emptied, with **Delete permanently** or when the retention period ends, see [Trash](/pages-and-spaces#trash); until then it counts towards storage.
- **Embed** (`/embed`) takes an address: YouTube, Vimeo, Loom, Spotify, Figma and CodePen appear as players with an adjustable width, Google Drive, Docs and Maps as a [card to load](#google-embeds), [Nextcloud shares](#nextcloud-embeds) too, other sites as a link card with title and preview image.
- Links to pages and mentions of people show a preview on hover.
- The administrators set the maximum file size (10 MB by default).

### Google embeds {since=0.14.3}

Files from **Google Drive** and **Google Docs, Sheets, Slides and Forms** first show a card with **Load from Google** and **Open in Google**. Only the click loads the preview, which sends data to Google. **Always load Google embeds** (on the card or under **Settings → Appearance & language**) skips the card on all your devices; published pages, exports and print never load on their own.

The file must be shared with **Anyone with the link**, or the reader is signed in to Google with access. Administrators switch off **Allow Google embeds** under **Settings → Instance → Extensions & domains**; existing ones then show as links.

**Google Maps** and **My Maps** work the same way: paste the code from **Share → Embed a map** or its address, or your map's link from My Maps. {since=0.15.0}

### Nextcloud embeds {since=0.16.0}

Public share links of the Nextcloud servers listed under **Settings → Instance → Extensions & domains → Nextcloud servers** become a card when pasted alone into an empty line or added with `/embed`. Only **Load from Nextcloud** makes Flowplan fetch the file (up to 50 MB) and show it in its own viewers: PDF, image, Office preview or text. Link one file, also inside a shared folder. A share's password is asked on the card, sent once and never stored. **Always load Nextcloud embeds** works like Google's; published pages load only on a click.

### Annotate PDFs

If you may edit the page a PDF belongs to, the PDF viewer shows **Annotate** (not in [encrypted spaces](/encrypted-spaces) and on locked pages). A toolbar appears below it: **Pen** (with the Apple Pencil or another tablet pen, the line width follows the pressure), **Highlighter** (translucent, stays under the text and the ink), **Eraser** (**Whole strokes** or **Partial** – then only what is under the eraser goes), **Lasso**, **Text** and **Laser pointer** (points at something without staying). Plus colours, three widths, undo and redo (++⌘ Z++, ++⇧ ⌘ Z++).

![A research paper in the PDF viewer while annotating: highlighted sentences, a circled number in a table and handwritten notes](/screenshots/pdf-annotate.webp "A PDF annotated with highlighter and pen – saved as a version.")

- **Favourite pens**: the three pens next to the tools remember colour and width; changing them while one is chosen changes the favourite. They apply on this device.
- **Shapes**: hold the pen still for a moment at the end of a stroke – a drawn line becomes straight, a rectangle, circle, triangle or diamond becomes the clean shape. Switch this off in the **Pen settings** (gear).
- **Lasso**: draw around strokes and text to move them, resize them with the handle at the bottom right, recolour, copy (++⌘ C++, paste with ++⌘ V++ – also on another page), duplicate or delete them.
- **Text** is placed with a tap on the page; a tap on existing text changes it. Drag the handle on its left to move the text box; the bottom right corner changes the text size (also with ++Tab++ and the arrow keys) – as in [notebooks](/notebook-tools#tools-favourite-pens-and-eraser). {since=0.13.1} On the iPad, Scribble writes into it with the pen.
- **Draw with the pen only**: once you have written with the pen on a device, only the pen writes – fingers scroll and zoom, a resting hand leaves no marks. PDFs, whiteboards and images share the setting; switch it off in the **Pen settings**, then a finger writes too, and two fingers scroll and zoom.
- **Apple Pencil**: the eraser end of a pen erases. In the iPad app, double-tap or squeeze switches to the eraser and back – as set in the iPad settings, or in the **Pen settings** always to the eraser, the last tool or nothing.

Annotations belong to the PDF's page, not the screen: they stay in place at any zoom and apply to everyone who opens the PDF; readers cannot change them. The PDF itself stays unchanged. **Done** (or ++⌘ S++) saves; every save is a version you can load again from the clock icon. If someone else saved the annotations in the meantime, your version wins and a notice says who; theirs is kept as a version. Search finds text you write on a PDF – in the app for iPhone and iPad also the handwriting itself, and **Convert to text** turns selected handwriting into typed text (see [Recognising handwriting](/notebooks#recognising-handwriting-iphone-and-ipad)).

To write in a PDF page by page and add sheets, open it as a [notebook](/notebooks#creating-a-notebook): every PDF page becomes a sheet.

**Download** still downloads the original. **Download with annotations** (next to it once there are annotations; also in the side panel {since=0.18.0}) creates a new PDF with the annotations on top as sharp vector graphics. Protected (encrypted) PDFs can only be downloaded without annotations; text appears in Helvetica, characters outside the Western European character set as “?”.

### PDF in the side panel {since=0.11.0}

A PDF can stay open beside the page while you write: right-click (long-press on a touch screen) a PDF card in a document, a PDF in **Media** or a link to a PDF, then **Open in side panel**. **Media** and files among the search results also have their own icon for it. The PDF docks to the right of the page; the document or notebook on the left narrows and stays fully usable. Page and zoom stay put; drag the panel's left edge to change its width, the device remembers it. On a phone it opens as a sheet you swipe down to close. <kbd>Esc</kbd> or **×** closes it, another PDF replaces it.

If you may edit the PDF's page, you write on it right away: these are the same annotations as in the PDF viewer – they belong to the PDF, everyone with access sees them, and they are saved as you write (every save is a version). Readers only see them; encrypted spaces and locked pages have no annotating. **Annotate** switches the pen off and on.

**Taking a region:** with **Region** you draw around part of a page (or drag across it for a rectangle). **Insert** puts it as a picture into the document or notebook you worked in last; you can also drag the region there. The picture is sharp and uploaded like any image. Below it, “Name.pdf, p. 3” opens the PDF in the side panel at exactly that page.

### Links and contents in PDFs {since=0.13.0}

Links in a PDF work in the PDF viewer and in the side panel – handy for digital planners and textbooks. A link to another place in the PDF jumps to that page. A link to a website or an email address first asks **Open link: example.com?**; **Open** opens it in a new tab, **Cancel** stays. Only web (http, https) and email links are offered; scripts, links to files on your device and others are ignored. While you annotate, the pen has the page and links take no taps, also with **Annotate** or **Region** in the side panel.

If the PDF has a table of contents (outline), **Contents** (the list icon in the viewer's bar, the **Contents** button in the side panel) shows it, nested as in the PDF; a tap jumps to the chapter, and the chapter of the page you are on is highlighted.

### File previews

3D and CAD files, 2D drawings, HTML files, spreadsheets, presentations and text documents open in a preview of their own – see [File previews](/file-previews).

## Voice notes and meetings

`/voice` opens the recorder: tap the microphone, speak, **Stop recording** – up to **two hours**, enough for a meeting. You can listen to the recording or discard it; **Insert** puts it into the page as audio (within the instance's upload limit). If speech recognition is set up, the spoken words follow below as text; otherwise the dialog only offers the audio.

- **Until the text is there**, a line below the recording says so, with **×** to cancel. Keep writing meanwhile: the text lands there, your caret stays where it is. It also arrives if the connection drops in between. {since=0.18.0}
- **Long recordings** go to the server in parts; it puts them together and sends them to speech recognition. `WHISPER_MAX_MB` limits the size (default 200).
- **Transcript with timestamps:** if speech recognition returns segments with times (OpenAI-compatible `verbose_json`, e.g. faster-whisper-server, speaches or whisper.cpp), a collapsible **Transcript · duration** block appears with one paragraph per passage and its timestamp (`00:04`, `1:02:05`).
- **Speakers:** only when the service itself separates speakers (diarization, switched on with `WHISPER_DIARIZE=on` for servers that know `diarize`) and returns a speaker per segment, each passage starts with **Speaker 1**, **Speaker 2** … Flowplan never guesses speakers from pauses. If the service only knows plain JSON, the text is inserted as paragraphs as before.
- **Then summarise with AI** summarises the transcript ([Summaries](/ai-writing#summaries)).
- **In the apps** for iPhone, iPad and Android the app records; iPhone and iPad turn the words into text on the device, without speech recognition on the server ([Voice notes in pages](/mobile-capture#voice-notes-in-pages)).
- **Generate tasks and summary** (when [AI actions](/ai-actions#ai-actions) are on for you): the AI proposes a summary with decisions and a task list with assignees and dates – as a preview with checkboxes; only **Run** adds them to the page.
