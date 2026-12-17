---
keywords: mind map, flowchart, uml, bpmn, mermaid, plantuml, excalidraw, draw.io, wireframe, roadmap, family tree, org chart, relations
---

# Diagrams, mind maps and prototypes

On the whiteboard: mind maps with collapsible branches, shape libraries for flowcharts and networks, Mermaid, PlantUML, Excalidraw and draw.io, wireframes and roadmaps.

## Mind maps {since=0.15.1}

A mind map is a tree of topics: the **central topic** in the middle, the main branches around it and their subtopics. Flowplan puts every topic in its place and draws the lines – you just write. A board can hold several mind maps.

### Create a mind map

- **New page** → **Mind map** creates a whiteboard that starts with a mind map.
- On an existing board, **Mind map** under **+** inserts a new mind map in the middle of the view.

The mind map starts with the central topic, selected and ready for typing: just start typing, your text replaces “Central topic”. A short hint (“Tab: subtopic · Enter: another topic”) accompanies the first topics.

### With the keyboard

With a topic selected:

| Key | Effect |
| --- | --- |
| <kbd>Tab</kbd> | New subtopic, ready to be labelled. A collapsed branch expands |
| <kbd>Enter</kbd> | New topic right below (a sibling). On the central topic a new main branch |
| <kbd>⇧</kbd> <kbd>Tab</kbd> or <kbd>⌥</kbd> + arrow towards the centre | One level up: the topic becomes a sibling of its former parent, right below it |
| <kbd>⌥</kbd> + arrow outwards | One level down: the topic becomes the last subtopic of the sibling before it |
| <kbd>⌥</kbd> <kbd>↑</kbd> / <kbd>⌥</kbd> <kbd>↓</kbd> | Swap with the sibling before or after |
| <kbd>Space</kbd> | Collapse or expand |
| Arrow keys | Go to the neighbouring topic, as the mind map is shown on screen |
| A letter or character | Edit and replace the text |
| <kbd>F2</kbd> or double-click | Edit and keep the text |
| <kbd>Del</kbd> or <kbd>⌫</kbd> | Delete the whole branch |

On branches on the right, “outwards” is <kbd>→</kbd>; on branches on the left, <kbd>←</kbd>. A branch always changes its level as a whole.

While typing, <kbd>Enter</kbd> keeps the text, <kbd>⇧</kbd> <kbd>Enter</kbd> starts a new line, <kbd>Tab</kbd> keeps the text and adds a subtopic, and <kbd>Esc</kbd> discards it. A new topic left empty disappears again, and the selection goes back to where you started.

Everything works without a keyboard too: with the mind map's bar (subtopic, topic below, levels shown, undo, redo, centre) and the context menu.

### Collapse and expand

Every topic with subtopics has a small button on the side of its branches to collapse and expand it. Collapsed, it shows how many topics are hidden below. **Show: 1 level / 2 levels / All** expands the whole mind map to that depth at once. When the selected topic gets hidden, the selection moves to the nearest visible topic above it.

People who may edit the board collapse for everyone; people who only view it collapse on their own screen. A search result, a link to an element or a comment in a collapsed branch expands it for you.

### Context menu and shortcuts

Right-clicking a topic selects it and opens a menu: edit, add a subtopic or a topic below, one level up or down, move up or down, collapse and expand, **Delete only this topic** and delete the branch. Every entry shows its shortcut; what is not possible is greyed out. On the empty canvas the menu offers the levels shown, centre, undo, redo and the shortcuts. It also opens with the menu key, <kbd>⇧</kbd> <kbd>F10</kbd> or a long press.

**Shortcuts** at the bottom right (or <kbd>⌘</kbd> <kbd>/</kbd>) shows every key in a column beside the mind map, without covering it – you can keep working.

### Delete and undo

<kbd>Del</kbd> deletes a topic with all its subtopics, without asking; a notice “Branch deleted (N topics)” offers **Undo**. **Delete only this topic** in the context menu removes just the topic, its subtopics move up into its place. Deleting the central topic deletes the whole mind map. Locked topics cannot be edited, moved or deleted, not even as part of a branch.

++⌘ Z++ takes back one whole step at a time: a new topic with its first text, a moved or deleted branch, a “Show N levels”. Undo only affects your own changes.

### Branches on loose shapes

The branches you know keep working: select a sticky note, shape or text and press <kbd>Tab</kbd>: a connected branch appears on the right, ready to be labelled. <kbd>Tab</kbd> on the new branch branches further, ++⌥ Enter++ adds a sibling. The mind map arranges itself: branches sit to the right of their parent, evenly spaced and centred. **Arrange mind map** in an element's bar rearranges the whole tree. Typing on a selected sticky note starts writing right away.

Such branches are ordinary shapes with connectors: you can move and style them freely, but they have no collapsing and no levels. The same goes for mind maps from the whiteboard template, from “Create with AI” and from Mermaid or PlantUML. Existing mind maps stay as they are.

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

As the **source** you can choose a **database** instead of own bars: records with a date become bars (start, optional end), a select property provides the lanes. The timeline is live: it shows the current state, and anyone who may edit the records moves a record's dates by moving its bar (a time of day is kept). Everyone sees only the records they may read in the database; the records are not stored in the board and therefore do not appear in the board's exports or search.
