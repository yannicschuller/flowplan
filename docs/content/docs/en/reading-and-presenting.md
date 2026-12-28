---
keywords: table of contents, collapse, reading mode, focus mode, presentation, slides, authors, TV, display, remote, pointer
---

# Reading, presenting and overview

Table of contents, collapsible sections, reading and focus mode, showing authors – and presenting a document as slides.

## Table of contents

The list icon at the top right of a document opens the **table of contents** beside the text – in every document, journal days and database records included. It is built from the headings and grows while you write, marks the section you are reading and jumps to a heading on click. Its header with the close button stays at the top while you scroll a long list; press <kbd>Esc</kbd> to close the list. {since=0.9.6} Whether it is open is remembered in this browser for all documents. On a phone a round button at the bottom right opens it.

## Collapsing sections

Every heading can be **collapsed**: the small arrow to the left of a heading (it shows on hover; on touch devices and for collapsed headings always) hides everything below it – up to the next heading of the same or a higher level. A collapsed heading shows how much is hidden behind it (**… 3 blocks**); another click expands it again. With the cursor in the heading, ++⌘ ⌥ Enter++ does the same. On a phone the arrow sits at the end of the heading, in right-to-left text on the other side.

- **Collapse / expand all sections:** in a document's page menu `⋯`, at the top of the [table of contents](#table-of-contents), in quick search (`> sections`) or with ++⌘ ⌥ X++ and ++⌘ ⌥ O++ ([changeable](/keyboard-shortcuts#your-own-shortcuts)). With a database record open, it applies to the record's text.
- **Just for you:** what is collapsed is remembered on this device (per page or record) – it does not change the document, others still see everything. Documents you open for the first time are expanded.
- **Nothing gets lost:** when the cursor gets into a collapsed part (arrow keys, undo, a click in the table of contents), it expands. So it does when **Find on page** (++⌘ F++) goes to a match inside, or a search hit, backlink or notification leads there. You can keep typing in the collapsed heading itself; it stays collapsed.
- **Moving:** dragging a collapsed heading by its handle `⋮⋮` (or moving it with ++⌘ ⇧ ↑/↓++) takes its whole section along.
- **Printing and PDF** always show everything; so do export, presentations and published pages.
- Headings directly in the document collapse – in reading mode and in [encrypted spaces](/encrypted-spaces) too. Headings inside callouts, toggles, tables, columns or lists have no arrow; such blocks simply belong to the section they are in.

## The page menu {since=0.15.1}

`⋯` at the top right of a page opens a flat list with a search field: type to find any action, ++↓++ moves into the list and ++Enter++ runs the first match. At the top are **Copy link**, **Copy page contents** (as Markdown), **Duplicate**, **Move**, **Version history** and **Comments**. **Appearance & layout** holds the font (**Default**, **Serif**, **Mono**) as tiles and switches for **Reading mode**, **Small text**, **Full width**, **Table of contents**, **Number captions** and, on databases, **Compact header**; **Small text** and **Table of contents** apply to this device only. **Notify me** sets [following](/collaboration#follow-pages), **Lock page** locks the page, and **More** holds the rest: export, print, QR code, templates, aliases, protection, icon and cover, AI and archive. A footer shows when the page was last edited and its word count; shortcuts stand next to the entries. The link icon next to **Share** copies the page's address.

## Reading mode

**Reading mode** in the page's `⋯` menu under **Appearance & layout** {since=0.15.1} (or ++⌘ ⌥ E++, quick search → `> reading`) opens a document **for reading only**: nothing changes by accident, handles and the block menu disappear – handy on the phone and when reading aloud or presenting. The pencil in the top bar switches back to editing. Tasks cannot be ticked off in reading mode – hovering the box shows "Cannot be changed in reading mode". {since=0.9.6} The device remembers the mode per page; permissions stay the same, and others keep their own mode. Database records have the same book icon at the top of the record (see [Databases](/databases)).

Reading mode also leaves out changing the icon and cover and **Move to trash**, for pages and for opened records. Switch back to **Edit** when you need them. Status, date and other properties of a record can still be changed. {since=0.17.0}

Reading mode also covers everything embedded in the page. In **linked databases** the views stay as saved: filters, sorting, groups, columns, widths and view settings can't be changed, and records can't be reordered. The records themselves stay editable as far as your permissions allow: rename them, tick off tasks and checkboxes, change fields and drag board cards to another column. {since=0.16.0} A record opened from there follows its own mode. Other people's changes keep showing up live. Synced blocks, drawings, metrics, function graphs and extension blocks are locked in reading mode.

### Your own filters {since=0.16.0}

In reading mode – and for everyone who may not change a view – **Filter**, **Sorting** and **Search** are plain icons to the right of the views; **Group**, **Properties** and **View and properties** are left out. The view's saved filters stay the baseline. On top of them you add your own: a click on the filter icon shows them as chips below the views; a click on a chip changes it, ✕ removes it. **Add filter** opens the list of properties right away, with **Advanced filter** at the bottom for conditions in AND/OR groups – it shows as one chip. The filter icon is highlighted while your own filters apply.

Your own filters belong to your account and apply on all your devices; the saved view stays unchanged, and nobody else sees them. The sort icon shows the view's order below the views.

In edit mode, thin lines separate **Sort** | **Filter** | **Group**, **Properties** and **View and properties**; **Search** sits at the right of the views' row in both modes.

### Open for reading by default {since=0.13.4}

If you read in a space far more often than you write – a wiki, say – pages don't have to be switched to reading mode one by one. Under **Settings → Appearance & language → Sidebar & opening → Open pages for** {since=0.14.1} you choose **Editing** (as before) or **Reading**. The choice belongs to your account and applies on all devices, to documents and database records.

Whoever manages a space sets what applies there for everyone, in the space settings under **Open pages in this space for**: **As in the personal settings** (the default), **Reading** or **Editing**. That way a wiki opens for reading and a project space for editing. A new sub-space takes over its parent's choice; records follow the space of their database.

Flowplan decides in this order:

1. If you switched a page or record yourself on this device (book icon, pencil or ++⌘ ⌥ E++), that stays – **Editing** too, when the space opens for reading.
2. Otherwise the space's choice applies,
3. otherwise your personal setting.

Pages and records you have just created in this tab always open for editing – so a new page in the wiki is ready to write in. Locked pages and pages you may only read stay read-only as before; the setting changes nothing about permissions, the API or MCP.

## Focus mode

**Focus mode** (quick search → `> focus`) hides the sidebar, toolbar and page margins; the top bar only appears on hover. At the bottom, a bar counts the words of the page and those added in this session. With a **goal** (e.g. 500 words) a bar shows the progress; the device remembers the goal per page. <kbd>Esc</kbd> ends the mode.

## Present

**Present** in the `…` menu at the top right (or ++⌘ ⌥ P++, quick search → `> present`) shows a document as full-screen slides – without rebuilding it:

- Each **heading 1** starts a new slide. If the document has none, each **heading 2** does. A **divider** (`---`) always starts a new slide.
- Whatever comes before the first heading becomes a title slide with the page title.
- Images, tables, code, formulas and diagrams are scaled down so the whole slide fits on the screen.

| Key | Effect |
| --- | --- |
| <kbd>→</kbd>, <kbd>↓</kbd>, <kbd>Space</kbd>, <kbd>Page Down</kbd> | Next slide |
| <kbd>←</kbd>, <kbd>↑</kbd>, <kbd>Page Up</kbd> | Previous slide |
| <kbd>Home</kbd> / <kbd>End</kbd> | First / last slide |
| <kbd>Esc</kbd> | End the presentation |

A click into the right two thirds of the slide moves on, into the left third back. At the bottom, a counter and a bar show where you are; the bar of buttons fades out while the mouse rests. It also switches between **light and dark slides**. If “Reduce motion” is set on your system, slides change without a fade.

### Speaker notes and presenter view

A **callout** (`/callout`, kind “Note”) as the last block of a slide holds the **speaker notes**: it does not appear on the slide. **Presenter view** (notepad icon in the bar) opens a second window with the current and the next slide, the notes and the elapsed time – handy on the laptop while the projector shows the slides. Both windows stay in step: you can move on in either of them.

### Show on a display {since=0.16.0}

You can show documents and whiteboards on a TV instead of in your own full screen: on every [display you paired yourself](/displays#displays-of-your-own), and on displays in the office that the administration has [opened for presenting](/displays#presenting-on-a-display). Choose **Show on a display …** in the `…` menu, or the screen icon in the presentation's bar. You can choose among the workspace's displays that are on right now. If somebody presents there already, Flowplan asks whether you want to take over.

On your device the **remote** opens, with the current and the next slide, the speaker notes and the time:

- **Next** and **Back**, also with the arrow keys or the TV's own remote control.
- **Pointer:** move the mouse or a finger over the slide. On text slides its place is approximate, because the TV sets them larger.
- **Zoom in** enlarges the place you point at.
- **Control with a phone** shows a QR code that opens the same remote on your phone. It obeys only you.

The display shows the page with your read rights, and **never the speaker notes**. Formulas appear there as text, Mermaid diagrams and videos only by name. Pages of encrypted spaces, behind a journal PIN or with page protection can't be shown.

The presentation ends with **Stop**, when you sign out, when you lose access to the page, or when your remote can't be reached for two minutes.

### Slides as PDF

The printer icon in the bar prints the slides – each on its own page in **landscape**. Choose **Save as PDF** in the print dialog to pass the slides on.

## Show authors

**Show authors** (in the toolbar or the page menu **…**) colours the text by the person who wrote it – each person always in the same colour. A legend shows names and shares; **Hide authors** turns the colouring off again.

- The content itself doesn't change; the colouring is just a view.
- Recording starts with this feature: older, imported or restored text appears as "earlier", and so does text written by guests through links with their own permissions.
- Images, mentions and other embedded objects are not coloured.
- Only people who may read the page see names.
