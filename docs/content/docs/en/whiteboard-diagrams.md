---
keywords: mind map, flowchart, uml, bpmn, mermaid, plantuml, excalidraw, draw.io, wireframe, roadmap, family tree, org chart, relations
---

# Diagrams, mind maps and prototypes

On the whiteboard: mind maps with Tab, shape libraries for flowcharts and networks, Mermaid, PlantUML, Excalidraw and draw.io, wireframes and roadmaps.

## Mind maps

Select a sticky note, shape or text and press <kbd>Tab</kbd>: a connected branch appears on the right, ready to be labelled. <kbd>Tab</kbd> on the new branch branches further, ++⌥ Enter++ adds a sibling. The mind map arranges itself: branches sit to the right of their parent, evenly spaced and centred. **Arrange mind map** in an element's bar rearranges the whole tree. Typing on a selected sticky note starts writing right away.

### Mind maps with levels {since=0.16.0}

**Mind map** under **+** starts a tree that Flowplan arranges itself. Branches collapse (the button next to a branch; “Show: 1 level / 2 levels / All” for the whole tree). A right-click on a topic – or a long press with a finger {since=0.17.1} – shows every action, such as **Delete only this topic**, **Shortcuts** at the bottom right every key.

#### Drag branches to another place {since=0.17.0}

Drag a topic with the mouse or a pen: its subtopics come along. Onto another topic, it becomes a subtopic there; between two topics, it changes the order; on the other side of the central topic, the side. The map makes room while you drag and shows the result before you let go. <kbd>Esc</kbd> cancels. The central topic moves the whole map.

| Key | Effect |
| --- | --- |
| <kbd>Tab</kbd> / <kbd>Enter</kbd> | Subtopic / sibling below |
| <kbd>⇧</kbd> <kbd>Tab</kbd> | One level up |
| <kbd>⌥</kbd> + arrow keys | Change the level or the order |
| <kbd>Space</kbd> | Collapse or expand when let go; held while dragging, it moves the board |
| <kbd>F2</kbd> | Edit the text; typing replaces it |
| <kbd>Del</kbd> | Delete the whole branch, with **Undo** |

People who only view the board collapse on their own screen. Branches on loose shapes (above), from templates and from Mermaid stay ordinary shapes without levels.

## Board by keyboard {since=0.18.0}

While the board itself has the focus (on Windows and Linux, use <kbd>Ctrl</kbd> instead of <kbd>⌘</kbd>):

| Key | Effect |
| --- | --- |
| <kbd>⌘</kbd> + arrow key | Select the next or previous element, frames together with what lies in them |
| <kbd>⌘</kbd> <kbd>Home</kbd> / <kbd>End</kbd> | First / last element |
| <kbd>Enter</kbd> | Open the selected element: write its text, open a comment, card or table, or the details of a device |
| Tool key, then <kbd>Enter</kbd> | Insert the element in the middle of the view; stamps and comments on the element you select after the tool key |
| <kbd>⇧</kbd> <kbd>F10</kbd> | To the bar of the selected element, <kbd>Esc</kbd> leads back |
| <kbd>Esc</kbd>, then <kbd>Tab</kbd> | Clear the selection and leave the board |

Each bar is one stop for <kbd>Tab</kbd>; in it the arrow keys go from button to button (<kbd>↑</kbd> and <kbd>↓</kbd> in the upright tool bar), <kbd>Home</kbd> and <kbd>End</kbd> to the first and last. After a click on a button the arrow keys go on moving the selected element.

Screen readers read out the kind, text, frame and connections of the selected element. Drawn strokes are skipped.

## Size and connections without dragging {since=0.18.0}

The **…** button (**More**) in the bar of a selected element changes what otherwise only the handles do:

- **Size …**: width, height and rotation in degrees as numbers. Sticky notes, images and emojis keep their proportions, rotated elements their centre. Fields an element does not have are left out: a frame cannot be rotated, and the height of a text that grows follows its lines.
- **Start …** and **End …** (connectors): choose the element this end is attached to. **Not connected** detaches it and leaves it where it is.

Racks and devices change their height in whole rack units in their details.

## Diagrams: shape libraries

**Shape library** under **+** (or **More shapes …** in the shape menu) opens a searchable side panel – a sheet from the bottom on phones. A click or <kbd>Enter</kbd> puts the shape in the middle of the view, or drag it where you want it; arrow keys move between the shapes. Search works in English and German (“decision”, “Raute”, “gateway” …). The library stays open when you switch to another page and come back – with the chosen category and at the same spot; the search starts empty. On phones it does not open by itself. {since=0.14.0}

| Library | Shapes |
| --- | --- |
| Flowchart | Process, decision, start/end, data, document(s), predefined process, manual input and operation, database, preparation, delay, display, connector, off-page connector, internal storage, merge, loop limit, annotation |
| BPMN | Start, intermediate, end, timer and message events, task, subprocess, user and service task, exclusive, parallel and inclusive gateway, data object, data store, pool, lane, group |
| UML | Class (with compartments), interface, enumeration, actor, use case, component, package, note, lifelines, activation, initial and final node, state, decision, fork, node, combined fragment |
| ER diagram | Entity with attribute rows, weak entity, relationship, (key, multivalued) attribute |
| Org chart | Person, team, open position |
| Network | Server, database server, internet, firewall, router, switch, laptop, workstation, smartphone, tablet, user, Wi-Fi, printer, web |
| Cloud architecture | Compute, object storage, managed database, queue, function, CDN, load balancer, container, API gateway, cache, monitoring, secrets, virtual network, events |
| Wireframes | Browser, smartphone and tablet frames, dialog, buttons, input and search field, checkbox, radio button, toggle, dropdown, tabs, navigation bar, card, list, image and icon placeholders, avatar, text, slider, progress bar |

All shapes are vector graphics, take fill, line colour and width from the bar, can be connected and look the same in the SVG, PNG and Markdown exports. A double click edits the text; in classes and entities a line `--` separates the compartments (name, attributes, methods). The cloud icons are neutral icons drawn for Flowplan – no logos or icon sets of AWS, Azure or Google Cloud.

**Line ends**: for selected connectors you choose the start and end separately: arrow, open arrow, triangle (inheritance), diamond (aggregation), filled diamond (composition), circle, dot, cross and the crow's-foot ends for ER diagrams (one, exactly one, zero or one, many, one or many, zero or many).

**Attaching**: while you draw a connector or drag one of its ends, the board highlights the element the end will attach to, and a dot shows the exact point on its outline or port. Without a highlight the end stays loose. Ends sit on the outline – on the curve of circles, on the edges of diamonds. Elbow connectors leave and meet shapes at right angles, the arrow pointing into the shape. {since=0.13.4} With the **Connector** tool you see this before pressing: over a shape the board shows where the start will attach – a filled dot on a side (fixed) or a hollow dot in the middle (floating). {since=0.14.0}

**Fixed and floating ends**: let go near a side of a shape, a connector end is fixed – it keeps its point on that side when the shapes move or change size, and a side's middle catches it when it comes close (the dot is then filled, the middles are marked). Let go in the middle of a shape, the end floats and takes the point of the outline facing the other end, as before. **Attach: Fixed / Floating** in a selected connector's bar switches its ends. New connectors between flowchart and BPMN shapes are fixed to the facing sides; existing connectors stay as they are. Imported draw.io and Excalidraw diagrams keep the points their arrows are pinned to, JSON Canvas files the sides. {since=0.13.4}

**Connected shapes**: a selected shape or sticky note shows small arrows on its four sides. Click one to add a shape of the same kind and size on that side, connected with fixed ends – it goes further out if something is in the way, and you can type its text right away. Drag from an arrow onto another shape to connect the two, or let go on empty space and pick a shape there: after BPMN shapes task, gateway, intermediate and end event, after flowchart shapes process, decision and start/end, otherwise the kinds used last. With the keyboard: ++⌥ →++ (or another arrow key) on the selected shape. One ++⌘ Z++ undoes it. {since=0.13.4}

## Arrange automatically

Select several connected shapes → **Arrange automatically** → **Top to bottom** or **Left to right**. Flowplan arranges the diagram in layers (with as few crossings as it can), the top left corner stays where it was and connectors stay attached. One ++⌘ Z++ undoes it all at once. Locked elements stay put.

## Relations as diagram {since=0.14.2}

Linked records of a database become a diagram on the board – such as a **family tree** (parents, children, partners), an **org chart** (“Reports to”) or a tree of dependencies (“Depends on”).

::: steps

1. Choose **Relations as diagram …** under **+**. If a record card is selected, it is the start right away.
2. Otherwise choose the database and the start record.
3. Tick the [relations](/properties-and-formulas#relations) Flowplan should follow, and the direction of each: **leads up** (parents, manager), **leads down** (children) or **beside** (partner). Flowplan suggests the direction from the name.
4. **Levels up** and **Levels down** (0 to 5 each), the **Layout** (tree top to bottom or left to right) and whether the lines carry the relation's name → **Insert**.

:::

The records arrive as record cards that stay up to date, in a frame named after the start record. Connectors show the relations, each relation in a colour of its own: top to bottom with an arrow, partners dashed. From the start the diagram goes up to the ancestors and down to the descendants, not to siblings or cousins; records beside are shown but not followed further. A relation in one direction is enough: whoever names the start as a parent appears below it as a child. With a relation in both directions every link shows once, even when you tick both sides. Each record appears only once, cycles included; relations into other databases can be followed the same way.

You only see records you may read. Hidden properties are not followed, and a hidden record is not used as a step in between either. At most 200 records: if there are more, Flowplan shows the 200 closest and says so – with fewer levels or relations you see everything.

With the frame selected, its bar offers:

- **Refresh** adds newly linked records and missing links. What you moved stays where it is; new records go beside, and the frame grows with them. Nothing is removed – delete cards whose relation no longer exists yourself.
- **Rearrange** lays out all records of the diagram again.
- **Edit …** changes the start, relations, levels and layout.

## Import Mermaid and PlantUML

Simply paste Mermaid or PlantUML text onto the board (++⌘ V++), drop a `.mmd` or `.puml` file on it or choose **Import Mermaid/PlantUML …** under **+**. It becomes editable shapes and connectors, laid out automatically:

- **Mermaid**: `flowchart`/`graph` (with shapes, labels, subgraphs as frames), `sequenceDiagram`, `classDiagram`, `erDiagram` (with crow's feet), `stateDiagram`, `mindmap`.
- **PlantUML**: activity diagrams (`start`, `:action;`, `if`/`else`, `while`, `fork` …), sequence, class, use case and component diagrams and `@startmindmap`.

Everything is read on your device – no PlantUML server, no Java. The dialog shows beforehand what was detected. Lines Flowplan does not understand are skipped and listed with their line numbers; pure styling (`style`, `skinparam`, themes) is ignored silently. Limits: 100,000 characters, 400 shapes, 800 connectors, 40 participants in a sequence diagram, files up to 200 KB.

**Copy as Mermaid** (in the export menu) copies the selected shapes with their connectors – or the whole board – to the clipboard as a Mermaid flowchart, for example for a Mermaid diagram in a document.

## Import Excalidraw and draw.io

Use **Import …** under **+** – or drop the file onto the board – to bring in drawings from:

- **Excalidraw** (`.excalidraw`),
- **draw.io / diagrams.net** (`.drawio`, `.xml`, also compressed and with several pages) and **draw.io SVG exports** with an embedded diagram.

Shapes, texts, arrows with their connections and labels, freehand strokes, frames, colours, stroke widths, dashes and rotations become whiteboard items. Several draw.io pages are placed side by side, each in a frame of its own. What Flowplan doesn't know (stencils, embeds, external images) becomes a note with its text. Embedded pictures (PNG, JPEG, GIF, WebP) are stored as files of the page and count towards the storage quota.

- Dropping such a file into a **document** creates a new whiteboard below it and embeds it right away.
- In the **ZIP import** (see [Import](/import-export-versions#import)) `.excalidraw` and `.drawio` files become whiteboard pages.
- Limits: 20 MB per file (30 MB unpacked), 3,000 elements, 50 pages. Flowplan fetches nothing from the internet during import; texts are taken over as plain text.

Drawings of the Obsidian plugin Excalidraw (`.excalidraw.md`, compressed ones too) also become whiteboards in the ZIP and Obsidian import, see [From Obsidian](/migrate-notes). {since=0.13.3}

## Wireframes and clickable prototypes

Sketch screens with the wireframe shapes, ideally one **frame** per screen (with the smartphone frame inside, for example). Select an element – a button, a shape, a sticky note – and set **On click → frame** in the bar, or **On click → back**. A small arrow badge on the element shows the link.

**Play prototype** (shown once there are frames) shows the selected frame – or the first one – full screen. Clicks on linked elements change the screen; a click elsewhere or the **Show clickable areas** button briefly highlights everything clickable. **Back** (<kbd>←</kbd>), **Restart** (<kbd>Home</kbd>) and <kbd>Esc</kbd> to close. Linked elements can be reached with the keyboard too (<kbd>Tab</kbd>, <kbd>Enter</kbd>).

When copying, duplicating and pasting, links point to the frames copied along; archives and exports keep them.

## Timelines (roadmaps)

**Timeline** under **+** (or in the shape library under “Planning”) adds a roadmap with a time scale, lanes and bars. While the timeline is selected, move bars right on the board – into another lane, too – and drag their ends to change the start or end. A red line marks today.

A double click or **Edit timeline** opens the settings: title, scale (**weeks**, **months**, **quarters**), period (up to about three years), today marker, lanes and bars with title, lane, dates and colour (up to 40 lanes and 400 bars).

As the **source** you can choose a **database** instead of its own bars: records with a date become bars (start, optional end), a select property provides the lanes. The timeline is live: it shows the current state, and anyone who may edit the records moves a record's dates by moving its bar (a time of day is kept). Everyone sees only the records they may read in the database; the records are not stored in the board and therefore do not appear in the board's exports or search.
