---
keywords: preview, 3d, cad, stl, step, obj, gltf, 3mf, iges, dxf, dwg, drawing, layer, measure, html, scripts, spreadsheet, csv, excel, xlsx, numbers, apple, pages, expand image, diagram, zoom
---

# File previews

Open 3D models, CAD and 2D drawings, HTML files and spreadsheets right in Flowplan – no download, no extra program.

## Full width or compact {since=0.14.0}

Newly uploaded files – PDFs, 3D and CAD files, HTML files, spreadsheets, presentations and text documents – take the full width of a document, with the same border, corners and spacing as pictures, so a page stays calm and uniform. If you prefer the small card, choose **Compact** in the file's block menu; choosing **Compact** again makes it wide again. For PDFs this is under **Display**, together with **All pages**: all pages one below the other, see [Images and files](/media-and-files#images-files-and-embeds). {since=0.18.0} Files that were in a document before stay compact.

## Expand images and diagrams {since=0.14.2}

⤢ at the top right of an image or Mermaid diagram in a document – or, while reading, a double-click on an image – opens it filling the window: images from the original file at full resolution, diagrams sharp at any zoom. Zoom with **+** and **−**, ⌘/Ctrl + wheel or two fingers, and drag to pan; **Fit to screen** (++0++) and **Actual size** (++1++) jump back. ++←++ and ++→++ step through all images and diagrams on the page, with the caption and a counter such as “3 / 7” at the top. Images can be opened as the original and downloaded, diagrams downloaded as SVG or PNG and their source copied. ++Esc++, ✕ or a click beside the picture closes it. Small images already shown at full size, and emoji, have no button. This works on shared and published pages too, and never changes the document.

A cropped, turned or mirrored image shows as it does on the page; zoom and **Fit to screen** follow the turned picture. **Open original** and **Download original** get the unchanged file. {since=0.15.0}

## 3D and CAD files {since=0.11.0}

Flowplan shows **STL**, **OBJ**, **glTF/GLB**, **3MF**, **STEP/STP** and **IGES/IGS** files in the 3D viewer instead of only offering them as downloads. Upload such a file to a document and a card with a cube icon and **Open in 3D viewer** appears; a click opens the viewer. The same goes for 3D files in **Media** (filter **3D/CAD**), in files properties of databases, in links to such files and on published pages. In editable text, a link opens the viewer with <kbd>⌘</kbd>-click.

- **Turn, pan, zoom**: dragging with the mouse turns the model, the right mouse button (or <kbd>Ctrl</kbd>/<kbd>⌘</kbd> while dragging) pans it, the wheel zooms at the pointer. On touch devices one finger turns, two fingers zoom and pan. With the keyboard focus on the 3D view, the arrow keys pan; <kbd>+</kbd>/<kbd>−</kbd> zoom, <kbd>0</kbd> goes to the home view, <kbd>Esc</kbd> closes the viewer.
- **Views**: the **view cube** in the top right corner turns with the model. {since=0.12.4} Click (or tap) a face to see the whole model from the **Front**, **Back**, **Left**, **Right**, **Top** or **Bottom**, an edge or corner to see it at an angle from there; the corner front, right, top is the isometric view. From the keyboard, choose them in the **View** menu or with <kbd>1</kbd> to <kbd>6</kbd> (Front, Back, Left, Right, Top, Bottom). STL, 3MF, STEP and IGES have Z pointing up (as in CAD programs), glTF and OBJ Y. The house icon (**Home view**, <kbd>0</kbd>) returns to the isometric view, **Fit to view** shows the whole model from the current direction. The model turns briefly to the new view; with reduced motion it jumps.
- **Dimensions**: the bottom bar shows the edges of the bounding box (width × depth × height) and the number of triangles. **Dimensions** in the toolbar draws them on the model as dimension lines with arrows and values, outside the edges you are looking at. {since=0.12.4} They move along as you turn the model and stay readable; measuring and wireframe still work.
- **Measure**: after **Measure**, click (or tap) two points on the surface; a line connects them, a label gives the distance, and the list at the bottom collects all measurements. Dragging still turns the model. The trash icon clears all measurements, the **×** next to one removes only that one.
- **Wireframe** shows the model's triangles instead of its surfaces.
- **Units**: the CAD reader converts STEP and IGES to millimetres, glTF/GLB is in metres, 3MF names its own unit. STL and OBJ store no unit – Flowplan assumes millimetres and says so.
- **Size**: the viewer opens meshes (STL, OBJ, glTF/GLB, 3MF) up to 200 MB and STEP/IGES up to 100 MB; larger files can still be downloaded. What you may upload depends on the maximum file size set by the administration. glTF files must be self-contained (best as GLB); models compressed with Draco or KTX2 are not shown.
- **Offline**: for STEP and IGES, Flowplan loads the CAD reader (OpenCascade, about 7 MB) from its own server the first time – never from a third party. It is not part of the [offline copy](/offline-and-apps), so without a connection STEP and IGES files open only once the reader has been loaded. STL, OBJ, glTF and 3MF also work offline once the file is on the device.

The file is read in the browser, large ones in a separate thread so the page stays responsive; the original stays unchanged, and **Download** gets it.

### 2D drawings: DXF and DWG {since=0.11.0}

Flowplan opens technical drawings in **DXF** and **DWG** format (AutoCAD and many other CAD programs) in the drawing viewer. The card in the document has a blueprint icon and **Open in drawing viewer**; otherwise everything works as for 3D files – also in **Media** (filter **3D/CAD**), in files properties and on published pages.

- **Pan and zoom**: dragging (with the mouse or a finger) pans the drawing, the wheel or two fingers zoom. With the keyboard focus on the drawing, the arrow keys pan; <kbd>+</kbd>/<kbd>−</kbd> zoom, <kbd>0</kbd> fits the whole drawing, <kbd>Esc</kbd> closes.
- **Layers**: **Layers** opens the list of all layers with their colour and number of objects; a checkbox shows or hides a layer, **All on** and **All off** switch them all. Layers that are off or frozen in the drawing start hidden. **Fit to view** shows everything that is visible.
- **Shown** are lines, polylines (also with arcs), circles, arcs, ellipses, splines (approximated), texts and multiline texts (without fonts), blocks with their position, rotation, scale and arrays, dimensions (as the CAD program drew them), hatches (solid fills filled, patterns as a light area) and filled areas (SOLID). Colours come from the drawing (colour index, true colours, BYLAYER, BYBLOCK), and so do linetypes such as dashed. Objects drawn in white appear black on white paper. 3D solids, images and tables are not shown – the bottom bar says how many objects that affects; layouts (paper space) are left out, the viewer shows the model space.
- **Paper**: the moon icon switches to dark paper, the sun back to white.
- **Measure**: after **Measure**, click (or tap) two points. Each point snaps to the nearest end, vertex or centre close by, so measurements are exact; the list at the bottom gives the distance and the distances along X and Y.
- **Unit and size**: the drawing names its own unit (millimetres, inches, metres …); without one, the viewer measures in drawing units and says so. The bottom bar shows the size of the visible drawing.
- **File size**: DXF up to 100 MB, DWG up to 50 MB. Very large drawings are shown only in part, and the viewer says so. Binary DXF files are not read – save them as DXF in text format.
- **DWG**: for DWG, Flowplan loads a DWG reader (LibreDWG, about 11 MB) from its own server the first time; it is not part of the [offline copy](/offline-and-apps), so DWG files need a connection the first time. DXF also works offline. DWG files from AutoCAD R14 up to the current format (unchanged since AutoCAD 2018) are read, older ones from R11/R12 mostly too. If a file cannot be read, the viewer says so – **then export the drawing as DXF from your CAD program** and upload that file; the viewer reads DXF from any version.

## HTML files {since=0.11.0}

Open an **HTML file** with **Open preview** – in documents, **Media**, files properties and published pages. The preview is isolated: **scripts and external content are switched off**, and the page cannot reach your data; embedded pictures and its own styles are shown. **Run scripts** runs them isolated, without network; `FLOWPLAN_HTML_PREVIEW_SCRIPTS=0` hides it. {since=0.11.1} **Always allow for this file** remembers that in your account: the file then opens with its scripts running on all your devices (just as isolated), while others are still asked. If the file changes, Flowplan asks again; untick the box to forget it. You see and clear your list under **Settings → Security check → HTML files with scripts**. This never applies to share links, published pages or instances with scripts switched off. <kbd>Tab</kbd> takes you into the preview, where the arrow keys scroll it; <kbd>⇧</kbd> <kbd>Tab</kbd> leads back. {since=0.18.0} Up to 5 MB (`FLOWPLAN_HTML_PREVIEW_MB`); a download opened in a browser is not protected.

## Spreadsheets {since=0.11.0}

Open a **CSV** or **Excel file** (`.xlsx`) with **Open preview** – in documents, **Media**, files properties and published pages. The view is read-only: sheets as tabs, a filter for rows, sorting by a click on a column letter. Up to 5,000 rows and 200 columns of files up to 20 MB (`FLOWPLAN_SHEET_PREVIEW_MB`); formulas show their saved result. {since=0.17.1} Numbers from Excel appear in their number format, such as `€8,684.63`. Old `.xls` files are downloaded.

- **Long text:** a click or tap on a cell (keyboard: arrow keys and <kbd>Enter</kbd>) shows its whole text below the table, to read and copy. <kbd>Esc</kbd> closes it. {since=0.18.0}
- **Column width:** drag the right edge of the column letter; a double-click on it fits the column to its content. With the keyboard, the arrow keys on the edge change the width, with <kbd>⇧</kbd> in larger steps. The widths stay until you close the preview. {since=0.18.0}

**Apple Numbers** files (`.numbers`) work the same way: each table of the file appears as a sheet of its own, dates as dates, and for formulas the saved result. Password-protected Numbers files and ones from Numbers before 2013 are downloaded. {since=0.12.4}

Flowplan does not edit spreadsheets – it turns them into databases: **As database** at the top of the preview (or in the file's menu in [Media](/media-and-files)) makes a new database from the shown sheet next to the page the file is in and opens it. The first row names the properties (with **Header row** switched off they are numbered), the first column becomes the title, and the others get their type from their values: number, date, checkbox, URL or text. For formulas, the saved result counts. In the database you then edit the records, calculate with [formulas](/properties-and-formulas) and use [AI actions](/ai-actions). The file itself stays unchanged. The button only shows where you may create pages – not on published pages and not with read-only access. To bring an `.xlsx` or `.numbers` file into an existing database, use [Import CSV, Excel, Numbers or Markdown](/import-export-versions). {since=0.12.4}

In a document it also works without the preview: in the file card's block menu (at its handle or by right-clicking the card), **Convert to table** turns the file into an embedded table. You choose the sheet (when there are several), whether the **header row** names the columns, and what happens to the file: **Keep file** puts the table right below the card, **Replace file** in its place. The table is a database as a sub-page of the document, typed as with **As database**. Nothing is deleted – a replaced file stays in [Media](/media-and-files) with the badge **Not used**. **Undo** takes the embedded table out again and brings the card back; the sub-page stays. This works only where you may edit the document and create pages (not in a record's document), and only with a connection; old `.xls` files don't get the entry. {since=0.12.4}

## Presentations and text documents {since=0.12.0}

**PowerPoint** and **Impress** presentations (`.pptx`, `.odp`) as well as **Word** and **OpenDocument** texts (`.docx`, `.odt`) become a card when uploaded that opens a read-only content preview – in documents, **Media**, files properties and published pages. Presentations show slide by slide: title, text with bullet levels, tables, pictures and the speaker notes (folded); move on with the arrows, the arrow keys or a swipe, on a computer also with a slide list. Text documents appear as one page with headings, lists, tables and pictures. It is a preview of the content, not the exact layout – **Download** gives you the original. Up to 20 MB per file (`FLOWPLAN_OFFICE_PREVIEW_MB`, at most 100); old `.ppt` and `.doc` files are downloaded.

You can also [edit Word, Excel and PowerPoint files right in Flowplan](/office-editing). {since=0.17.0}

**Apple Pages** documents (`.pages`) get the same card and preview as a text document: paragraphs, headings (from the paragraph styles), lists with their levels and pictures in the text. Tables, text boxes beside the body text, headers, footers and footnotes are missing; a page layout document shows the text of its text boxes. If the text cannot be read, the preview shows the thumbnail Pages saves with the file. Password-protected Pages files and ones from iWork ’09 and older are downloaded. Search finds their text too. {since=0.12.5}
