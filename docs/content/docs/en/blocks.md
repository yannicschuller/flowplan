---
keywords: block, handle, block menu, move, drag, select, duplicate, indent, text direction, tabs, table of contents, sub-pages, recently updated, status badge
new: selecting-several-blocks 2026-11-13
new: moving-blocks-on-a-phone 2026-12-18
---

# Working with blocks

Drag the left handle to move a block. Click it to change its type or colour, duplicate or move it. Select multiple blocks by mouse or keyboard.

**More on this topic:** [Documents and the editor](/documents) · [Formatting, callouts and captions](/formatting) · [Keyboard shortcuts](/keyboard-shortcuts#in-a-document)

## Handle and dragging

Hover over a row or its left margin to reveal **+** and the handle (`⋮⋮`). Typing hides them until the mouse moves. The handle sits where the block's text starts, so an indented paragraph has it next to its text. Blocks inside toggles, callouts and quotes have a handle of their own; the box keeps its handle too. In callouts and quotes the box's handle also stands for its first line; further paragraphs inside have their own. {since=0.9.6} A [meeting block](/meetings) has one handle at its title row for the whole block; the blocks in its summary keep theirs. Blocks inside a closed toggle have no handle until it is opened. You can still reach the handles by keyboard (<kbd>Tab</kbd> outside the text); a handle with keyboard focus always shows, with a ring. On touch devices every block has a faint handle, large enough to tap; the one of the block with the cursor is stronger ([on a phone](#moving-blocks-on-a-phone)). {since=0.16.0} Empty paragraphs have no handle unless the cursor is in them. To see every handle, turn on **Settings → Appearance & language → Editor → Always show block handles** (on this device). Reading mode and locked pages have no handles.

- **+** adds an empty block below and opens the block picker of the [block menu with /](/documents#the-block-menu-with) right away, without typing a `/`; hold <kbd>⌥</kbd>/<kbd>Alt</kbd> to add it above. A tooltip on **+** and on the handle names both. {since=0.15.1} This works below any block, including tables, images, embeds and columns. Blocks inside columns have no **+** of their own – <kbd>Enter</kbd> and `/` work there. {since=0.9.6}
- **Dragging** the handle shows an insertion line – also into callouts, quotes or columns. How far left or right you drag picks the level: to the right over a list item the block becomes its sub-item (the line indents), to the left it lands one level up – that's how you nest lists and move blocks into or out of toggles. The block that will receive the drop – a list item, list, toggle, callout, quote or column – is lightly tinted while you drag. At the left or right edge of a block you get columns. Hold <kbd>⌥</kbd>/<kbd>Alt</kbd> when you let go to drop a **copy**; the original stays.

List items and tasks stay what they are when moved: outside their list they form a list of the same kind of their own, and a numbered item keeps its number. Right next to a matching list they become part of it; in another kind of list they adapt. Dropped into a list, blocks land at the level of the drop line without empty items: paragraphs become items, other blocks such as tables become part of the item before them.

++⌘ ⇧ ↑/↓++ moves the current block past its neighbour. {since=0.11.5} List items and tasks move with their sub-items: at the start or end of their list they leave it and pass the next block – a paragraph, a heading or another list – and join a list of the same kind. That way you move a task from "Backlog" up into the section above, for example. A sub-item at the edge of its list moves into the sub-items of the previous or next item; you change its level with <kbd>Tab</kbd>/++⇧ Tab++. State, due date and comments are kept. Every block action can be undone on its own.

**Between two blocks without text** (such as a table and an image), click into the gap or on the edge. With the keyboard, use the arrow keys until the blinking line appears, then type or press <kbd>Enter</kbd>. <kbd>Enter</kbd> on a selected image adds a paragraph below it. The **+** in the [toolbar](/formatting#format-text) above the text inserts the chosen block below the current one – only in an empty paragraph does it replace it. To convert a block, use **Turn into …** in the block menu. {since=0.9.6}

## Block menu

A click on the handle selects the block and opens the **block menu** (from the bottom on phones). <kbd>Esc</kbd> closes the menu and keeps the block [selected](#selecting-several-blocks). {since=0.9.6} With a mouse it opens to the right of the handle, as in Notion; for right-to-left blocks, to the left. It is narrow (265 px) and shows the common actions first; the number of words and characters is at the bottom. Rarer actions (Copy, Cut, Indent, Text direction, Add block, Select several) are under **More**. {since=0.15.1} At its top is a **search field**: typing filters every action and block type, <kbd>Enter</kbd> runs the first hit. With a mouse, submenus open to the side – to the right, or to the left when there is no room, never over the block; on phones in place. Entries show their keyboard shortcuts.

- **Turn into …** – text, heading 1–4, bulleted list, numbered list, task list, [toggle](/documents#toggles), toggle heading 1–4, quote, callout, code, block equation, **page** (the block becomes a sub-page, a link to it stays) or **2 or 3 columns**; list items become a toggle with their sub-items as its content, quotes and callouts can be dissolved
  **Text** on a task or list item takes it out of the list: the list is split around it, the other items stay as they are, and sub-items stay below it as a list. {since=0.11.5}
- **Colour** – text or background colour for the whole block (see [block colours](/formatting#block-colours))
- **More** – **Add block below** and **Add block above** (an empty block with the block menu with /, also on touch devices {since=0.9.6}), **Copy** (++⌘ C++), **Cut** (++⌘ X++), Indent, Text direction and Select several {since=0.15.1}
- **Duplicate** (++⌘ D++), **Move** (up, down, or with **Move to …** to the top, below any block of the page or to the end {since=0.16.0}), **Comment**, **Ask AI**, **Copy link to block** and **Delete**
- **Callout type**, **Symbol** and **Colour** (callouts), **Width** (videos and embeds) and **Text direction** where they fit
- **Compact**, **No border** {since=0.16.0} and **Full width** for linked databases (see below)
- **Select several** – the selection mode on touch devices

### New database in the page {since=0.17.0}

`/database` creates a database without leaving the page: as a **table**, **board** or **calendar**. It is there at once, the cursor in its title; <kbd>Enter</kbd> goes on below. The database is a sub-page of this page, shown by a [linked database](/views#linked-databases). Undo removes only the block. **Link database** has **Create new** for the same. It needs a connection and the right to create pages; templates cannot hold one.

### Linked databases: compact and full width {since=0.13.0}

The block menu of a [linked database](/views#linked-databases) has these switches:

- **Compact** hides the header (*Linked database · source ↗*) and the view's toolbar – views, filter, sort, group, properties, search, AI, export, **New** and **⋯**. Everyone reading the page sees only the records, for example as a clean list to record from; records open as before. People who edit the page reach the options through a small handle at the block's top right – it shows on hover and with <kbd>Tab</kbd>, and always on touch devices. There and in the block menu you find **Search**, and there you turn **Compact** off again. On published pages the table has no title line and no search field.
- **No border** {since=0.16.0} hides only the frame around the block: header, views and toolbar stay, and the view lines up with the text around it. Compact blocks have no frame anyway, so the switch is not offered there.
- **Full width** spans the block across the whole window, even when the page itself has normal width; comments and an open table of contents keep their place. On phones the block stays in the text column.

The switches belong to the block: copying, duplicating, page copies, templates and the archive keep them. You delete the block itself like any other, with <kbd>Delete</kbd> or **Delete** in the block menu; the source stays. {since=0.16.0}

## Selecting several blocks

With a mouse, drag a **rectangle** from the margin or an empty spot: every block it touches is selected and tinted light blue. <kbd>Esc</kbd> in a block or a click on its handle selects it (after the click, <kbd>Esc</kbd> first closes the block menu and the selection stays). ++↑++/++↓++ select the block before or after, ++⇧ ↑++/++⇧ ↓++ or ++⇧++-click on a handle extend the selection, ++⌘ A++ (++Ctrl A++) selects all blocks. In text, the first ++⌘ A++ selects the block's text, the second all blocks. {since=0.9.6} On the selection, <kbd>Delete</kbd>, ++⌘ D++ (duplicate), ++⌘ ⇧ ↑/↓++ (move), <kbd>Tab</kbd>/++⇧ Tab++ (indent), ++⌘ C++/++⌘ X++/++⌘ V++ (copy, cut, paste blocks after it) and `/` (block menu for all) work; dragging any of their handles moves all. Copied or cut blocks are pasted back as blocks, also in another page; other apps get the text. A click into the text or <kbd>Esc</kbd> ends the selection.

On touch devices **Select several** in the block menu starts the **selection mode**: circles take the place of the handles, a tap selects a block, another one extends the selection up to it; when all items of a list are chosen, the whole list is. The bar at the bottom moves, copies, duplicates, moves it elsewhere or deletes the selection, **⋯** holds the rest of the block menu, **Cut** included. {since=0.9.6} **Done** or <kbd>Esc</kbd> ends the mode.

## Moving blocks on a phone {since=0.16.0}

Without a mouse or a keyboard:

- **Tap a handle:** every block shows a faint handle on its left. A tap selects the block and opens the block menu without bringing up the keyboard. **Move up** and **Move down** keep the menu open, so you can tap several times; the block stays in view.
- **Hold a handle and drag:** after a short hold the block lifts, and the page scrolls along at its top and bottom edge – the closer to the edge, the faster. The tab bar and the keyboard don't count as part of the page. In the iPhone and iPad app the back swipe from the left edge no longer takes a held handle away (with an up-to-date app).
- **Move to …** in the block menu lists every place on the page: **To the top**, below every block (headings with their level) and **To the end**.
- **Arrange blocks** (in the block menu and in the page's **⋯** menu) shows every block of the page as a compact row with its kind and one line of text. Hold the grip on the right for a moment and drag the row into place, or tap ++↑++/++↓++. **Done** closes the view.

Every move is a step of its own to undo, and everyone who has the page open sees it right away.

## Indent

- <kbd>Tab</kbd> at the start of a paragraph or heading indents it (up to eight levels), ++⇧ Tab++ outdents it. If a [toggle](/documents#toggles) is directly above, <kbd>Tab</kbd> moves the block into it instead, and ++⇧ Tab++ moves it back out. Lines indented before stay as they are.
- **Without a keyboard** {since=0.9.8}: the [block menu](#block-menu) has **Indent** and **Outdent** – they do the same as <kbd>Tab</kbd> and ++⇧ Tab++ and are greyed out when nothing would move. With [several blocks selected](#selecting-several-blocks) (on touch devices via **Select several**) they all move at once, and one undo brings them all back. In the formatting toolbar they always sit next to **List** and indent the same way there, in text as in lists ([Lists and indenting](/formatting#format-text)). {since=0.12.5}
- <kbd>Backspace</kbd> at the start of an indented line first removes one level.
- In lists <kbd>Tab</kbd> nests the item below the previous one. In the first item of a list or task list (also in a list with only one item) <kbd>Tab</kbd> instead indents the whole list from the left edge, up to eight levels like a paragraph; ++⇧ Tab++ in a top-level item of an indented list first moves the list back, only at the edge does an item become a paragraph. The first sub-item of a nested list stays where it is. {since=0.13.0} If none of this applies, nothing happens – <kbd>Tab</kbd> never leaves the text. <kbd>Enter</kbd> in an empty list item moves only that item one level up, one level per <kbd>Enter</kbd>; at the top level it becomes a normal paragraph. <kbd>Enter</kbd> at the end of an item with sub-items starts a new first sub-item. In code blocks <kbd>Tab</kbd> inserts two spaces, in tables it moves to the next cell. With a [block selection](#selecting-several-blocks), <kbd>Tab</kbd> also moves code blocks and tables into a toggle.

## Tabs {since=0.9.6}

The **Tabs** block stacks content in tabs – for example instructions for different systems or variants of a text. Type `/tabs` to insert it. Each tab has a title and can hold any blocks: paragraphs, lists, tables, images, toggles and even more tabs.

- **Add:** **+** at the right of the tab strip – type its name right away.
- **Rename:** double-click the tab or press <kbd>F2</kbd>.
- **Reorder:** drag the tab or press ++⌘ ⇧ ←++/++⌘ ⇧ →++ (Windows/Linux: <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>←</kbd>/<kbd>→</kbd>).
- **Delete:** <kbd>Delete</kbd> on the tab; **Undo** brings it back. The last tab stays – delete the whole block from its block menu.
- **On phones:** swipe the tab strip; every action is in the **⋯** menu.
- **Keyboard:** <kbd>←</kbd>/<kbd>→</kbd>, <kbd>Home</kbd> and <kbd>End</kbd> switch tabs, <kbd>Enter</kbd> jumps into the tab's content.

Flowplan remembers which tab you're looking at, for you on this device. Others see their own tab, and switching never creates a new version. You can write in different tabs at the same time.

**Turn into → Tabs** makes tabs from selected blocks, each heading starting a new tab. **Turn into → Headings with content** turns them back into plain text.

Printing, PDF, e-books, the HTML export and published pages show all tabs one after another, each with its title as a heading; Word, Confluence and Jira also get a heading per tab.

**Markdown:** Flowplan writes and reads the format of the Obsidian "Tabs" plugin:

````markdown
```tabs
tab: Windows
Download the installer.

tab: Linux
Install the package with your package manager.
```
````

If a tab contains code blocks itself, the outer fence gets longer (`` ````tabs ``) – or use `~~~tabs`. A plugin options line such as `top, multi` is ignored on import.

## Table of contents, sub-pages and recently updated {since=0.13.0}

Three blocks hold a knowledge base together. Insert them with `/`; the gear at the top right of the block opens their settings.

- **Table of contents** (`/toc`) lists the page's headings down to the chosen level (1–4); a click jumps there. It follows every change right away.
- **Sub-pages** (`/sub-pages`) lists the sub-pages of this page – the direct ones only or up to three levels, in page tree order, by title or last changed first. With **Only with tag** it shows only pages with that tag, as one list.
- **Recently updated** (`/recent`) shows the 5, 10, 20 or 50 pages of this space or the whole workspace edited last, with editor and time. Journal days can be shown too.

The lists are live: new, renamed or changed pages appear within seconds. Everyone sees only pages they may open; pages in the trash, [archived pages](/archive-and-upkeep), journals behind a PIN and encrypted pages are left out. On [published pages](/publishing) and through share links, sub-pages and recently updated show nothing – the table of contents does. Exports (the Markdown download, Word, PDF, EPUB) hold the lists as they look for you at export time; backups and the Git sync write a note, the Confluence export the matching macros.

## Status badge {since=0.13.0}

A **status badge** (`/status`) is a short coloured label right in the text, such as “IN PROGRESS” or “APPROVED”. A click on it opens a small window: change the text, pick one of the nine option colours or remove the badge. Markdown writes it as `**[Text]**`, Word and PDF as bold coloured text, the Confluence export as a status macro.

## Text direction

Paragraphs, headings, lists, quotes, callouts and table cells in Arabic, Hebrew or Persian run **right to left automatically**: the direction follows the block's first letter. Bullets, checkboxes, quote bars, callout icons and block handles are then on the right.

In the block menu (click the handle `⋮⋮`) → **Text direction** you set **Automatic**, **Left to right** or **Right to left** for a block and everything inside it. The direction is kept in the HTML export; Markdown has no place for it.
