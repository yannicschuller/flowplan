---
keywords: whiteboard, canvas, sticky notes, shapes, pen, draw, miro
---

# Whiteboards

An infinite canvas for brainstorming, processes and workshops: sticky notes, shapes, connectors, pen, frames and tables – together and live.

![A brainstorming whiteboard: the toolbar on the left, two frames in the middle – one with five coloured sticky notes, one with shapes joined by arrows – and the bar at the bottom with zoom, import and export as SVG or PNG](/screenshots/whiteboard-light.webp "A whiteboard with two frames, sticky notes and connected shapes.")

**More on this topic:** [Diagrams, mind maps and prototypes](/whiteboard-diagrams) · [Whiteboards: together, with AI and presenting](/whiteboard-collaboration) · [Racks and cabling](/whiteboard-racks)

## Tools

| Tool | Key | What for |
| --- | --- | --- |
| Select | <kbd>V</kbd> | Select, move, scale and rotate elements; drag a rectangle to select several |
| Hand | <kbd>H</kbd> | Move the canvas (also with space + drag or two fingers) |
| Sticky note | <kbd>N</kbd> | Coloured notes with text |
| Text | <kbd>T</kbd> | Free text |
| Shape | <kbd>R</kbd> | Rectangle, rounded, ellipse, diamond, triangle, hexagon, star, arrow, cloud |
| Connector | <kbd>L</kbd> | Straight, curved or elbowed; sticks to elements and follows them |
| Pen | <kbd>P</kbd> | Draw freehand |
| Eraser | <kbd>X</kbd> | Delete drawn strokes: just move over them |
| Frame | <kbd>F</kbd> | Group areas – and slides for presenting |
| Table | <kbd>G</kbd> | A simple table on the canvas |
| Comment | <kbd>C</kbd> | Pin a comment to a spot |
| Stamp | <kbd>E</kbd> | A quick reaction (👍 ❤️ ⭐ ✅ ❓ 🔥 💡 🎉) on an element; once more takes it back |
| Laser pointer | <kbd>K</kbd> | Point without changing anything: everyone sees a red trail that fades shortly |

{{screenshot:whiteboard-insert-desktop}}

### How the toolbar is laid out

- **At the top left** a card with the page's icon, title, tags and properties – the board fills the whole page. The arrow collapses it to the title (remembered on this device; on phones from the start). {since=0.14.0}
- **On the left** are the tools for creating: Select, Move, Sticky note, Text, Shape, Connector, **Draw**, Frame, Table and Comment. **Draw** combines pen, eraser and laser pointer: the button shows the last one used; switch at the top of its options. Every tool keeps its key from the table.
- **Options:** a small corner triangle marks tools with options. A tap opens them; a second tap on the tool, or on touch screens the first touch on the board, closes them. {since=0.9.8}
- **+** (**Insert and more**) opens a panel with a search – typing filters, <kbd>Enter</kbd> takes the first match:
  - **Insert:** image, images and icons, emoji, stamp, link page (a card linking to a Flowplan page), embed (video, web page or PDF, see [below](#embed-videos-web-pages-and-pdfs)), timeline and import (Excalidraw, draw.io, Mermaid, PlantUML)
  - **Mind map:** a new [mind map](/whiteboard-diagrams#mind-maps-with-levels) in the middle of the view {since=0.16.0}
  - **Templates & library:** [templates](/whiteboard-collaboration#templates), shape library and racks (see [Racks and cabling](/whiteboard-racks))
  - **AI**, when it is on for you
- **Facilitation** at the top right: voting, timer, private mode, estimation, bring everyone here and follow me (see [Work together](/whiteboard-collaboration#work-together)). A dot on the button means something is running.
- **At the bottom left** a bar with undo and redo, zoom, the arrows to the previous and next frame, **Present** (both once there are frames) and **…** (**View and actions**: grid, fit, full screen, comments, frames panel, minimap, search, prototype, dark canvas and export).
- **On phones** the bar sits at the bottom: Select, Move, Sticky note, Text, Shape, Draw and **More tools** – the same as **+**, with search. **Facilitation** is the icon at the top right. An element's menus, comments and the facilitation tools open as a sheet from the bottom. {since=0.18.0}

Readers who may only view see Select, Move, the laser pointer and the bottom bar.

## Style elements

Selected elements show a bar with colour, font size, bold, alignment, line width and style, **Bring forward**/**Send backward**, **Duplicate** (++⌘ D++) and **Delete** (<kbd>Del</kbd>). Sticky notes and text can also be **hidden** like a spoiler, revealed with a click. On a phone this bar is one row that scrolls sideways. A click or tap on an empty spot of the board deselects, as does picking the Hand tool. {since=0.9.8}

A double click edits an element's text. Copy and paste work between whiteboards too. **Italic** and **Underline** apply to an element's whole text, like **Bold**.

**Text fit** in the bar, for shapes and text: **Grow shape to fit text** (default for new ones) never gets lower than its text; **Shrink text to fit** shrinks the font to 6 px; **Fixed** marks cut text at the bottom edge. Scaling a selection rewraps growing text. Font sizes start at 6 px. {since=0.14.1}

## Group

Select several elements and press ++⌘ G++ (or **Group** in the bar): they then behave like one: a click selects the whole group, and it is moved, scaled, duplicated, copied (as a new group), locked and deleted together. Groups can be combined into larger groups.

- A **double click** on a grouped element enters the group: a dashed outline shows it, and clicks now select single elements inside (in nested groups, the next level). <kbd>Esc</kbd> or a click elsewhere leaves the group.
- ++⇧ ⌘ G++ or **Ungroup** dissolves the outermost group of the selection.
- Any selection of two or more elements scales together at its corners, by finger too. **Ungroup all** removes every group level. {since=0.14.0}

## Lists, links and tags

Sticky notes, shapes and texts know a few formats right in the text:

| You write | Result |
| --- | --- |
| `# Title` | Heading line, larger and bold – or the **Heading** button {since=0.14.2} |
| `- item` | Bulleted list – also a button in the bar |
| `1. item` | Numbered list; <kbd>Enter</kbd> continues, an empty line ends it |
| `**bold**`, `*italic*`, `__underline__` | Emphasis, while typing ++⌘ B++, ++⌘ I++, ++⌘ U++ |
| `[text](https://…)` | Link – or **Insert a link into the text** in the bar |
| **More** (**…** next to the lists) | Size of the marked text (small to extra large), an emoji or icon at the caret, the element's font (standard, serif, mono, handwriting) and a cover picture on sticky notes {since=0.14.2}; [**Size …**](/whiteboard-diagrams#size-and-connections-without-dragging) {since=0.18.0} |

Links may only point to `https://`, `http://` and `mailto:` or to an element of the same board (see below); other addresses stay plain text. Web links open in a new tab. In addition, every element can carry a **link** of its own (chain icon in the bar); a small icon at its corner leads there.

**Tags** on sticky notes show as coloured chips along the bottom edge – a tag always has the same colour. In the board search, **Only notes tagged** highlights all notes with that tag and dims the rest.

Next to every colour palette, **+** opens the colour wheel known from PDF annotations (hex value, eyedropper, recent custom colours of this device) – for notes, shapes, frames, connectors, strokes, text and the pen. Custom colours stay as chosen on the dark canvas. {since=0.11.4}

## Links to frames and elements

**Copy link to this element** (in the bar of a selected element or in the frames panel) copies an address like `…/#page=…&item=…`. Whoever opens it sees the board zoomed to the element and selected – provided they may read the board.

Inside the board, links to elements fly there: in an element's link field or in the text as `[To the goal](#item=…)`. If the element is gone, a note says so.

## Align, stack and sort

- When moving, edges and centres snap to other elements; orange **guides** show to which. <kbd>⌥</kbd> while dragging turns snapping off.
- **Snap to grid** (grid button at the bottom) snaps elements without neighbours to the 24-point grid.
- Select several elements → **Arrange**: align left, centre, right, top, middle or bottom, distribute evenly or stack as a row or column.
- For workshops: **Group by colour**, **Group by person** (with headings), **Sort by votes** or **Arrange as a grid**.

**Snapping** (in the **…** menu at the bottom, **View and actions**) turns snapping to other elements on and off (remembered on this device). Resizing snaps the dragged edges too. Hold <kbd>⌥</kbd> to turn snapping and the grid off for one drag. A BPMN lane snaps to the inner edge of a pool and fills its width. {since=0.13.4}

## Pen and shape recognition

With a tablet pen (such as an Apple Pencil) the stroke width follows the pressure. Choose the colour in the pen menu; with **Recognise shapes**, drawn lines, rectangles, circles, triangles and diamonds turn into clean shapes (<kbd>⌥</kbd> on release keeps the stroke).

Once you have drawn with a pen on a device, only the pen draws: fingers move and zoom the board; a resting hand neither draws nor disturbs the stroke. **Draw with the pen only** in the pen menu switches this off – fingers then draw too, except the hand holding the pen: a touch while the pen draws or hovers, or just after lifting it, moves the board. A light touch starts the stroke thin; the width follows the pressure. Scribble may run past an open text's edges; it stays open. A hovering Apple Pencil (iPad Pro, iPad Air M2 and later) shows where the stroke starts; a pen's eraser end erases. In the [iPad app](/mobile-apps), double-tapping or squeezing the Apple Pencil switches to the eraser, the previous tool or the pen, as set on the iPad. The same applies when marking up images in documents.


In the pen menu you choose **Pen** or **Highlighter**, each with its own colour, width and **opacity** (10–100 %), remembered on this device. The highlighter draws wide, translucent strokes – handy for screenshots. The style bar changes the opacity of selected strokes or turns them into highlighter strokes. **Recognise shapes** applies to the pen only. {since=0.11.4}

## Images, icons and records

- **Images and icons** (under **+**) searches freely licensed images on Openverse; chosen images are uploaded to the server, and the credit shows as a tooltip on the image. There is also the icon library in ten colours.
- **Crop** (in the bar of an image): choose the part with the mouse, a finger or the arrow keys (<kbd>⇧</kbd> resizes). The image itself stays unchanged – **Show the whole image** undoes the crop at any time, and exports show the cropped part too.
- **GIFs**: when the instance has a key for GIPHY or Tenor (see [Configuration](/configuration-integrations#integrations)), **Images and icons** gets a **GIFs** tab. The search runs through the server; a chosen GIF is stored on the server like the Openverse images (up to 8 MB), and afterwards the board loads nothing from the provider. Without a key the tab is hidden.
- **Link page** also finds records by title (or pick **Record from "…"**); a record becomes a live card with up to three properties. @ mentions show their target's icon. {since=0.14.3}

Cards of linked documents that are tall enough show the first lines of the page as a small preview.

- **New page** (under **+**) creates a document as a sub-page of the board, puts its card in the middle and opens the page beside it. {since=0.12.0}
- **Large page cards** show the whole document, read-only and always up to date; it scrolls when the card is selected. {since=0.12.0}
- **Open beside** (double-click or in the card's bar) opens the page for editing to the right of the board; on phones as usual. {since=0.12.0}

- **Colour tables:** select the table, click a cell, then the paint bucket in the bar: pick a row, column, **Header row** or **Header column** and a colour (palette or **+**). A row's colour goes before a column's; **No colour** removes it. Exports show the colours. {since=0.11.4}
- **Links in tables:** web addresses in cells become links (new tab). A cell holding just one address shows a small preview; videos (YouTube, Vimeo) show a still stored as a file of the board, and ▶ plays them in an isolated window. {since=0.11.4}

## Embed videos, web pages and PDFs

**Embed** under **+** (on phones under **More tools**) takes a link:

- **Videos and web pages** from YouTube, Vimeo, Loom, Spotify, Figma and CodePen – the same list as for embeds in documents. The board first shows a preview with the provider; the content loads only on **Load**, in an isolated frame (sandbox); **Close embed** unloads it. YouTube runs through `youtube-nocookie.com`. Google Drive and Docs show **Load from Google** and **Open in Google**, see [Google embeds](/media-and-files#google-embeds). {since=0.14.3} The same goes for Google Maps and My Maps; you can paste the code copied from **Share → Embed a map** directly. {since=0.15.0}
- **Any other web page** becomes a **link card** with the page's title, site, description, picture and icon – also when you simply paste an address onto the board (++⌘ V++). A click on the title or a double click on the card opens the page in the browser. The server fetches the preview once, when an editor adds the address, and stores picture and icon redrawn as board files (counted towards that person's storage); viewers load nothing from the other site. {since=0.11.4}
- **PDFs**: **Upload PDF …**, drag a PDF file onto the board or paste it (++⌘ V++). **Choose pages** first asks which pages go onto the board {since=0.11.4}: all, ranges like `1-3, 7`, or ticked in the thumbnails. Then pick **One element with page buttons** – the arrows page only through the chosen pages – or **Each page as its own element** (up to 50, side by side). The file is uploaded only when you add them and counts towards the storage quota. A double click opens the PDF viewer at the page shown.
- **Sharp at any zoom** {since=0.11.4}: the page is drawn for the size it has on the screen – redrawn briefly after zooming, only for pages in view.
- **Annotations** {since=0.11.4}: what was marked up in the PDF viewer (pen, highlighter, text) also shows on the board's page and in exports. The highlighter button in the element's bar hides or shows them on that element for everyone (editors only).

Exports show a card with the provider and link instead of the player; YouTube and Vimeo videos show their still picture in PNG and PDF, link cards their picture. {since=0.11.4}

## Navigate

- Zoom with <kbd>⌘</kbd> + scroll wheel, trackpad gestures or the buttons in the bar at the bottom left.
- **Show everything** (++⇧ 1++) fits the view to all elements, ++⇧ 2++ to the selection – a smooth camera move that any input stops.
- Undo ++⌘ Z++, redo ++⇧ ⌘ Z++; on iPhone and iPad also the system's undo gestures. {since=0.16.0}
- **Dark canvas** (in the **…** menu of the bottom bar, **View and actions**, only in dark mode): in dark mode the board sits on a dark canvas. Black strokes, text and outlines appear light, light notes and shapes toned down with readable text; images, embeds and PDFs stay as they are. Only the display changes: stored colours stay, others see their own setting, exports are always light. Also under **Settings → Appearance & language → Whiteboard canvas**. {since=0.11.0} It offers the same three choices as the theme: **Follow device** (dark in dark mode), **Light** and **Dark** – dark in light mode too; the **…** menu then shows **Dark canvas** as well. {since=0.16.0}
- **Minimap** (in the **…** menu of the bottom bar, **View and actions**): a small overview of all elements with the visible part. Click or drag to go there; focused, it moves the view with the arrow keys.
- **Search the board** (++⌘ F++ on the board, or in the **…** menu at the bottom): searches every text, comment and card. <kbd>Enter</kbd> and ++⇧ Enter++ (or the arrows) jump to the next or previous highlighted match; <kbd>Esc</kbd> closes it and selects the match {since=0.18.0}.

Zoomed far out, the dot grid stays visible: it shows only every 5th (later every 25th) dot, fading smoothly between steps. {since=0.13.4}

## Embed and export

- With `/whiteboard` in a document, a whiteboard becomes part of a page; the button at the top right opens it large.
- **Export as PNG** or **Export as SVG** saves the whole whiteboard as a picture. {since=0.11.4}
- **Export … (PNG, SVG, PDF)** opens the export dialog: what (**Whole board**, **Selection** or a single frame), the format and, for PNG, the **Resolution** 1×, 2× or 4×. As a **PDF** the board comes **Everything on one page** or with **One page per frame** in presentation order (hidden frames left out). The export is made in the browser; the server sees nothing of it.
- In the [Markdown export](/export), every whiteboard comes along as an SVG automatically.
- **Copy as Mermaid** takes shapes and connectors along as a Mermaid flowchart (see above).
