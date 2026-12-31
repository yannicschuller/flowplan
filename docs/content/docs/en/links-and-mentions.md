---
keywords: link, mention, @, backlinks, wikilink, block link, graph, linked from, embed, transclusion
---

# Links, mentions and the graph

Link pages, records and people with @, point at single blocks and see in the graph how everything connects.

## Page links and mentions

`@` searches pages, database records and people – keep typing to narrow the list. The arrow keys move through the hits, <kbd>Enter</kbd> inserts the highlighted one. `@` opens the list at the start of a line, after a space, an opening bracket or quote; inside a word (`ada@example.org`) it is simply typed. <kbd>Esc</kbd> (or <kbd>Enter</kbd> without a hit) closes the list and types the `@` and what you searched for into the text. People of that name come first, passages last. {since=0.17.1} Journal days come after the other pages. `@today`, `@yesterday` (also `@heute`, `@gestern`) or a date such as `@2026-10-27` offer a link to that day of the [journal](/journal#days-in-lists-search-graph-and-export) under **Link to journal day**. The day is also offered as a date to insert – right below the journal link for `@today`, above it for other days (see [Dates and times](#dates-and-times)). {since=0.14.0} Records appear with their database, such as "Heating – maintenance · Notes"; only records you may read are offered. Mentioning a person notifies them in the inbox.

A link to a page, record or block (from `/page`, `@` or pasted) is one piece of the text {since=0.11.5}: the arrow keys jump over it in one press, ++⇧ ←++/++⇧ →++ selects it whole, ++⌫++ right after it deletes it whole, and you can drag it somewhere else with the mouse. A click opens the page; pointing at it shows the preview. Links with their own formatting in the middle stay normal links. The Markdown export still writes it as `[Title](…)`.

Links to pages and records stay valid even if they are renamed or moved. A link that shows the old title gets the new one on a rename – in all documents and records you may edit; a link with its own text keeps it. The target lists all links to it under **Linked from** – including records whose text contains the link. Records and pages you may not read do not appear there.

Below a page, the arrow before **Linked from · 4** folds the list, as for **Related pages** and **Unlinked mentions**, on all pages and devices. {since=0.15.0}

A link to a page or record shows the target's icon in front of its text: its emoji, symbol or own picture – without one, the sign of its kind (document, database, whiteboard, record). When someone changes the icon, every link follows. This applies everywhere. A link to a block keeps its paragraph mark unless the page has its own icon. For pages and records you may not read, the link shows only the general link sign. Printing includes the icons; Markdown exports only the link text.

Links have a thin underline; web links carry a small outward arrow after their text. **Settings → Appearance & language → Icon on external links** switches the arrow off on all devices and for pages you publish; in the **Share** dialog's **Web** tab, **Show ↗ arrow after links** changes it per publication ([Publish on the web](/publishing)). {since=0.9.7} The arrow is never printed; a printout shows the link's address after it instead.

### Page links as cards {since=0.14.0}

A page link can also show as a **card** across the full width, with the page's icon and title, such as for chapters. Right-click the link and choose **Show as card**; **Show as chip** makes it small again. For all links of a paragraph the same choice is in the block menu under **Show page link**. `/Page link as card` inserts a link as a card right away. The card opens the page like any link and looks the same in reading mode and on published pages; exports write it as a normal link.

### Coloured mentions {since=0.14.2}

A database can colour the mentions of its records – characters by their role, say, or tasks by their status. Open the database's **⋯** menu, choose **Colour mentions by …** and pick a select property there; **No colour** switches it off again. Every page link and @ mention of a record – in documents, in reading mode, in comments and in the chat – then shows the colour of the option the record currently has (you set the options' colours in the [properties](/database-properties)). Change the value or the colour, and the mentions follow. Anyone who may not read the record or the property sees the mention without a colour; on published pages and in exports mentions stay plain.

### A record's property in the text {since=0.17.1}

A sentence can show a property's current value. Find the record with `@`, press <kbd>→</kbd> on the hit (or tap the arrow in its row) and pick the property; <kbd>Esc</kbd> goes back. `/Property of a record` opens the same list.

When the record changes, the text follows; a click opens the record. Everyone sees the value with their own permissions; whoever may not read it sees **Not available**, as does everybody on published pages and share links. Exports contain the value you see; backups and Git keep the reference. Files, encrypted spaces, comments, chat and whiteboards are left out.

In a record's own text, `@` also finds the record's properties, under **This record**, once you start typing. Or type `{{Property name}}`: it becomes the value, and undo gives the text back. Unknown names stay. [Templates](/templates#placeholders) use `{{…}}` differently. {since=0.18.0}

Terms that explain themselves without a link: [Vocabulary](/vocabulary). {since=0.17.0}

### Dates and times {since=0.14.0}

Type a date in words after `@` and the list offers it at the top under **Insert date**: `@today`, `@tomorrow`, `@next friday 2pm`, `@in 3 days`, `@12/24` or `@2026-12-24` – and in German `@heute`, `@morgen`, `@übermorgen`, `@nächsten Freitag`, `@Freitag 14 Uhr` or `@in 3 Tagen`. A word you are still typing (`@tomor`) offers its date after the pages. <kbd>Enter</kbd> inserts the date into the text as one piece. Everyone sees it in their own language, clock (12 or 24 hours) and time zone. Enter "friday 2pm" in Berlin and the chip shows 14:00 there – in New York it shows 8:00 AM, and the tooltip names the time as it was entered.

A click on the chip (or <kbd>Enter</kbd> while it is selected) opens **Change date**: pick another day, add or remove a time, **Now** or **Remove date**. The chip changes at once, also for everyone writing along. **Open journal day** goes to that day of your [journal](/journal) when it has an entry or is today.

**Date or journal link?** `@today` lists both: first **Link to journal day**, a page link to today's entry, which lists it under **Linked from**; below it **Insert date**, a date and nothing else. For every other date (`@tomorrow`, `@yesterday`, `@2026-10-27` …) the date comes first. Existing journal links stay as they are.

What is stored is an unambiguous value: the day, with a time together with its time zone. Search finds it as an ISO date (`2026-12-24`); copied as text and in the Markdown export it reads like that (`2026-12-24`, with a time `2026-12-24T14:00+01:00`). Over [MCP](/mcp-blocks) it is `:date[2026-12-24T14:00+01:00]{zone=Europe/Berlin}` – written like that, the Markdown import turns it back into a chip. In reading mode and on published pages it appears in the reader's format. A date chip has no reminder; use [reminders for pages](/tasks-in-documents#reminders-for-pages) for that.

### Picking a date in the calendar {since=0.15.0}

Every small date picker shows the same calendar: a month in your language's weekday order, with today highlighted and the picked day in the accent colour. In **Change date** and in **Pick a date …** in [My tasks](/tasks-in-documents) it is open right away; in a date property's field **Calendar** opens it. In filters, in **Remind me …** and on a task's **+ Date**, the calendar icon or a click on the field opens it; for "between" a filter takes the start and the end with two clicks. Typing in the field still works, and on a phone so does the system's picker.

With the keyboard: <kbd>Alt</kbd>+<kbd>↓</kbd> in a date field opens the calendar. The arrow keys move by a day or a week, <kbd>Page ↑</kbd>/<kbd>Page ↓</kbd> by a month (with <kbd>Shift</kbd> by a year), <kbd>Home</kbd>/<kbd>End</kbd> to the start and end of the week; <kbd>Enter</kbd> or <kbd>Space</kbd> picks, <kbd>Esc</kbd> closes.

### Adding links to the web {since=0.11.6}

**Link** in the formatting toolbar opens a dialog with **Text** and **Address**. Selected text is in the Text field; with the cursor in a link, both show that link, so you can change either. Without a selection, an empty text inserts the address itself. A changed text keeps formatting such as bold. Saving is one undo step, <kbd>Esc</kbd> cancels.

### Automatic links

When an owner has set up [automatic links](/workspace-appearance#automatic-links), matching text becomes a link as soon as you type a space, a punctuation mark or <kbd>Enter</kbd> after it, and also when you paste it – in pages, in documents of database records and in comments. It is an ordinary link that you edit or remove like any other. ++⌘ Z++ (++Ctrl Z++) right after takes back only the link; the text stays. Text that is already there does not change; nothing is linked in code, existing links, formulas, titles or database table cells.

**On whiteboards:** type **@** in a sticky note, text or shape to open the same list as in documents – journal day (`@today`, `@yesterday`), pages and whiteboards, records and people; ++Enter++ inserts, ++Esc++ types the @ with the search text. The choice goes into the text as a link; a click opens the page. The page lists the whiteboard under **Linked from** and in the graph, renaming the page updates the title, and people you mention are notified. {since=0.12.0} Mentioned pages and records show their icon before the title, as in documents – in PNG and SVG exports too. {since=0.14.3}

## Links to blocks

Every block can be linked: a paragraph, a heading, a list item, a table, an image, a diagram … The link is the page's address with the block, such as `https://flowplan.example.org/#page=…&block=k3x9a2b1` (records add `&row=…`), and works anywhere in the same workspace.

**Copying a link**

- in the block menu (the ⠿ handle left of the block, tap it on a phone): **Copy link to block**,
- for headings via the link symbol that appears after the heading on hover,
- in the [table of contents](/reading-and-presenting#table-of-contents) via the link symbol next to each heading (always visible on phones),
- with ++⌘ ⇧ L++ (Windows/Linux: ++Ctrl Shift L++) for the block the cursor is in.

The address is copied; pasted into other apps (mail, chat, Word) it shows as a link with the text "Page › start of the block".

**Pasting a link**

Paste a copied block link into a document or record of the same workspace (++⌘ V++): it becomes a page link with the text "Page › start of the block". If text is selected, that text becomes the link. `@` also finds headings and blocks of other pages: `@Project › Goals` (or `@Project#Goals`) shows the headings of the page "Project" that contain "Goals"; a single search word also finds paragraphs with that text. Headings of the current page are listed as "This page › …".

When the linked page (or record) is renamed, the page title in the link text changes along; the part after "›" stays as it is. On hover, the preview shows the block's current text.

**Opening a link**

A click opens the page (for a record, the record in its dialog), scrolls to the block and briefly highlights it. A block in a collapsed section is expanded. If the block no longer exists, the page opens with a notice.

**Good to know**

- A block keeps its link when it is edited, moved (also cut and pasted) or turned into another kind. Copies – **Duplicate** or copy and paste within the same document – get a link of their own. When Enter splits a block, the link stays with the first part.
- Preview and link text only show what you may read: for a page you cannot read, only "Linked block" appears, without text.
- In [encrypted spaces](/encrypted-spaces) block links work within the space as well; the server does not know the text there, so there is no text preview.
- People who may only read a page can copy links to its blocks, too.

## Embedding pages {since=0.13.0}

**Embed page** shows another page or one of its sections live in a document – like `![[Note]]` in Obsidian. Type `/embed` (or choose **Add block below** in the block menu and then **Embed page**), search for the page and choose **Whole page** or a heading under **Section**; **Embed** inserts the block. It is quicker with `![[Title]]` or `![[Title#Heading]]` alone on a line – typed or pasted: when there is a document of that title, it becomes the embed.

- **Always current:** the block shows the content as it is right now. When someone changes the source, the embed follows within seconds, without reloading.
- **A section** runs from its heading to the next heading of the same or a higher level. Renaming the heading keeps the section embedded.
- **Read-only:** you edit at the source – a click on the header with title and section, or on **Open**, takes you there.
- **Permissions:** everyone sees the content with their own permissions. Whoever may not read the source sees only **No access** – no title, no content. When the source is in the trash or the archive, behind a journal PIN or in an [encrypted space](/encrypted-spaces), a note says so.
- **Limits:** documents can be embedded; at most 300 blocks are shown, the rest is on the page. An embed inside an embed still shows, one level deeper only as a link. A page that embeds itself shows a note.
- **Linked from:** an embed counts as a link to its source – under **Linked from** and in the graph.
- **Export:** the Markdown export writes `![[Title#Section]]`, which the Obsidian import reads back as an embed. Word, PDF, EPUB and printing contain the current content.
- **Published and shared:** on published pages and through share links an embed only appears when the same link also shares the source; otherwise the spot stays empty.

## Graph of links

The network icon at the bottom of the sidebar (or `> graph` in the quick search) shows all pages as dots and their links as lines. Database records appear once a link connects them. Large dots have many connections; colours tell documents, databases, records, whiteboards and journals apart.

- Drag to pan, scroll, use two fingers or the buttons at the bottom left to zoom, click to open a page or record. With the keyboard, arrow keys go from dot to dot, <kbd>+</kbd>/<kbd>−</kbd> zoom, <kbd>0</kbd> shows everything. {since=0.18.0}
- Hovering highlights a page and its neighbours; **Highlight** marks pages by title.
- **Connect sub-pages** also shows the page hierarchy (dashed), **Pages without connections** shows or hides single pages.
- **Journal days** controls the days of [journals](/journal): **hide**, **one dot per month** (default; it gathers the links of all its days, a click opens the journal) or **show each day**.
- Links to pages and records (also from a record's text), embedded pages and whiteboards, linked databases and synced blocks count as connections. The graph only shows what you may see.

### Only certain spaces or databases {since=0.18.0}

- **Show** narrows the graph to spaces (with their sub-spaces) and databases, several at once. A chosen database also shows records without links while **Pages without connections** is on. **Include what is directly linked** adds their neighbours.
- **Connect relations** draws relations between records as bent dash-dotted lines, such as from character to place. Choose both databases, or include what is directly linked.
- The graph shows at most 2,000 dots and 6,000 lines, starting from the best connected ones. A note tells when something is missing.

The device remembers the choice. On phones all of it is under **Show**.

## Unlinked mentions

Below **Linked from** at the end of a page, **Unlinked mentions** lists documents and records in which the title of this page appears without being linked (titles of four characters or more), or one of its [aliases](/page-tags#aliases) as a whole word (two characters or more); the alias found is shown in grey next to the hit. **Link** turns the first mention there into a link to this page, by the title first, else by an alias – the text stays as written. An open record shows the same for its title and aliases below its properties.
