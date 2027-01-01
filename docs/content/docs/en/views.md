---
keywords: view, kanban, board, group by, grouping, swimlanes, columns, calendar, timeline, gantt, gallery, list, caldav, apple calendar, thunderbird, nextcloud, davx5, ical, icalendar
---

# Views

A database can have as many views as you like. Every view shows the same records with its own layout, filters, sorting and groups.

{since=0.12.0} Records without a value sort last, even descending.

{since=0.14.3} Select and multi-select sort by the **order of options**, like the board columns. Older sorts stay alphabetical; switch them in the sort menu.

![The "Projects" database in the calendar view: the tabs Table, Board, Calendar, Timeline, Gallery at the top and November 2026](/screenshots/calendar.webp "A database in the calendar view, with the tabs of the other views.")

New view: **+** next to the view tabs, then choose one of the {{facts.views|word}} layouts. **View and properties** controls which properties are visible and in which order.

A **right-click on a view tab** opens its menu: **Rename**, **Duplicate**, **Settings …**, **Set as default view**, **Move left**, **Move right** and **Delete view** (records are kept; the last view cannot be deleted). With the mouse, **drag tabs to reorder them**; a double-click renames them. {since=0.17.0} **Settings … → Display** turns e.g. a gallery into a table; filters, sorting, grouping and properties stay. On touch screens, swiping scrolls the tabs; a long press opens the menu.

**Default view:** the view shown the first time; without it, the first one. {since=0.17.1} After that, the view you had open last opens, on every device; a link to a view comes first. A star in the tab marks it; the view settings set it too.

## Reordering records by dragging

In tables, lists, feeds, boards and galleries, records can be dragged by their **handle** (⋮⋮); cards also anywhere with the mouse.

- **Mouse:** a simple click still opens the record, or on the handle the **Move record** dialog. While dragging, a blue line shows where the record lands. Over a group header it lands at the end of that group (and changes the group).
- **Scrolling at the edges:** near an edge the view scrolls along, in every direction.
- **Cancel:** <kbd>Esc</kbd> during the drag puts everything back.
- **Touch screens:** hold the handle briefly (about 0.3 seconds) until the record lifts, then drag. A quick swipe over the handle scrolls as usual; a short tap opens **Move record**. On boards the card handle and the column handle drag right away.
- **Keyboard:** focus the handle, <kbd>Space</kbd> lifts the record, <kbd>↑</kbd>/<kbd>↓</kbd> move it (on boards <kbd>←</kbd>/<kbd>→</kbd> to the next column, <kbd>Home</kbd>/<kbd>End</kbd> to the start or end), <kbd>Space</kbd> or <kbd>Enter</kbd> drops it, <kbd>Esc</kbd> cancels. Screen readers announce every position. ++Alt ↑/↓++ still moves it by one place at once.
- A record can also be dragged onto a **database in the sidebar** this way (see [Copy and move records](/databases#copy-and-move-records)).

## Table

- Edit cells directly; open records as a page via their title.
- Drag columns by their header onto another column – they land before it (blue line) – and resize them at their edges. On touch screens, hold the header briefly first. Right-click it for [its menu](/properties-and-formulas#column-header-menu).
- **Footer** {since=0.15.0}: **New row**, below it one slim line with the count and each column's calculation under it.
- **Grouping:** the **Group** chip → **Group by** (**No grouping** by default) groups the table, **Sub-groups by** adds a level and **More levels …** up to five. Groups fold and show summaries.
- **Freeze columns** {since=0.15.0}: the title column stays in place while the table scrolls sideways. **Freeze column** in the [column menu](/properties-and-formulas#column-header-menu) keeps more at the left, **Unfreeze column** lets them go; their cells stay editable. On a phone only the first stays (at most 40 % wide).
- **Pages** {since=0.15.0} under **Configure view**: 20 to 200 records per page instead of loading while scrolling, turned in the footer ("1–50 of 65,904"). A new search, filter or sort starts on page 1.
- While you scroll, the header row stays at the top, also in documents, open records and the split view. {since=0.9.7}
- **Wrap cells** under **Configure view** shows the whole content of every cell on several lines (at most ten, then "…"). Per view, also in linked databases and published tables. {since=0.12.3} Images of a Files property then sit side by side as thumbnails; a click opens them to page through. {since=0.16.0} Without this setting a row stays low: of options, people and relations it shows the first four, followed by the number of the others ("+3"). {since=0.17.1}
- Per view under **Configure view**: **Alternate row shading** {since=0.16.0} gives every other row a subtle background. **Table style** {since=0.16.0}: **Classic** (the default) with a frame, column lines and shaded header rows, or **Minimal** with only light lines between the rows. **Collapse all groups** and **Expand all groups** are icons at the end of the tab row (on a computer when you point at the view).

## Board

The kanban view groups cards into columns, for example by status, select, person or relation.

- Move cards by drag and drop – into another column this changes the grouping property; the target column opens a gap.
- **New** at the foot of a column creates a record right in that group.
- Reorder, hide or collapse columns; "No group" collects records without a value and only appears when there are such records – or while you drag a card, to clear its group there. {since=0.11.6}
- **Add group** to the right of the columns creates your own status, such as "Waiting for customer", as a new option of the grouping select property and a column of its own.
- Without a select property, **Add group** creates a "Status" property with your group as its option and groups the board by it; records stay in "No group". {since=0.13.3}
- **Columns and swimlanes:** the **Group** chip in the toolbar opens **Group by**: **Automatic** – the default – takes the first select property, or pick any property. Once a property is picked, **Swimlanes by** splits the board into rows by a second one (**No swimlanes** removes them); **Hide empty groups** and **Sort groups** follow below.
- {since=0.14.1} Cards show every ticked property with a value, on fixed lines: title, relations, people, date, the rest. {since=0.17.0} Checkboxes unticked too. **Tint columns** under **Configure view** (on by default) tints the columns.
- With multi-select and relations, a card can appear in several columns; moving it only replaces the respective assignment.
- With a mouse, handle and open icon appear on hover or focus. On touch devices they stay: drag cards by their handle (swiping scrolls) and columns by the ⋮⋮ handle in their header; with the mouse, by their header. <kbd>Esc</kbd> cancels. {since=0.14.1}

## Calendar

Month, week and day by a date field.

- Week and day show an hourly grid with an all-day row and overlaps side by side.
- The **Week overview** shows the days as large cells without an hour grid: all-day records first, then those with a time. On phones in two columns, the eighth cell being the next week's first day. {since=0.17.1}
- **Week numbers** shows the calendar weeks: from Monday by ISO 8601, from Sunday week 1 is the one with 1 January. {since=0.17.1}
- Move appointments in 15-minute steps, extend or shorten them at their edges.
- Drag whole-day entries (month view and the all-day row) to another day with the mouse, on touch devices after holding them briefly {since=0.16.1}; <kbd>Esc</kbd> cancels. With the keyboard, ++Alt ←/→++ moves a focused entry by one day, ++Alt ↑/↓++ in the month view by one week.
- A click on an hour creates an appointment, **All day +** an all-day record.
- Every view has its own time zone, by default the browser's. When it differs from your device's, it shows below the header; otherwise it is in the options. {since=0.11.0}
- The **week start** (Monday or Sunday) can be set per view; by default it follows the reader's language – Sunday in [English (US)](/languages), Monday otherwise.
- Keyboard: ++Alt ↑/↓++ moves by 15 minutes, ++Alt ←/→++ by one day. Arrow keys change the hour, <kbd>Enter</kbd> creates an appointment. {since=0.18.0}
- **On a phone** {since=0.11.0}: the icon beside the month (**Calendar options**) opens view, date and the other options. Tap a day to see its records below, with the ⋮⋮ handle to move them and **+ New**. The week shows three days at a time and swipes sideways.

### Subscribe to a calendar

**Subscribe** in the calendar view creates your personal link for Apple Calendar, Google Calendar or Outlook. It shows the records of this view with its filters – only what you may see – and recurrences as series. The link is secret and shown only once; **Create new link** invalidates the old one, **End subscription** switches it off. If you lose access to the database, the link returns nothing anymore.

### Sync both ways (CalDAV)

In the same dialog, **Set up access** sets up sync with Apple Calendar, Thunderbird or DAVx⁵ (Android). Events you add, move, rename or delete there land in the database. {since=0.13.0} New events get the values the view's filters require (e.g. the assignee), here and with calendar sync.

- **Credentials**: you get a server, a username and a password that is shown only once.
- **Apple**: **Set up in Apple Calendar** downloads a configuration profile with the account – install it under Settings → **Profile Downloaded**. Several calendars at once: **Settings → Calendars & issues → On iPhone, iPad and Mac**. By hand: Add account → Other → CalDAV account, type “Manual”.
- **Thunderbird and DAVx⁵**: they take the calendar address directly.
- **Several devices**: each profile gets its own access, so a calendar set up on the Mac keeps working when you install the profile on the iPhone. **End access** or **Create new password** ends all accesses to this calendar, those of profiles included.
- **Permissions**: your own rights apply – whoever can only read the database cannot change anything from the calendar. Workflow and automations apply as for any change.

Google Calendar has no CalDAV; use the calendar sync below.

### Contacts as an address book (CardDAV)

Contacts databases can be subscribed to as a read-only address book in the same way – see [Subscribe as an address book](/contacts#subscribe-as-an-address-book-carddav).

### Sync with Google Calendar or Outlook

**Calendar sync** keeps a view with a date and a calendar in Google Calendar, Microsoft Outlook / 365 or on a CalDAV server (Nextcloud, iCloud, Fastmail, mailbox.org, Radicale … {since=0.11.5}) the same both ways – personally, with your own account.

::: steps

1. **Settings → Calendars & issues → Connect calendar** goes through kind, access, calendar and view {since=0.14.1}; Google and Microsoft need a sign-in.
   With CalDAV {since=0.11.5}: server address (usually the server is enough, e.g. `caldav.icloud.com` or your Nextcloud), username and an **app password** (required for iCloud). Flowplan looks up your calendars, offers only those it may write to and stores the password encrypted. Series arrive as single records, one per occurrence in the period; changing or deleting one affects only that occurrence, and the rule itself is changed in the calendar. Reminders, attendees and location stay.
2. In the database, open **… → Connections → Calendar sync** {since=0.18.0}, pick the view, the account and the calendar, and **Connect**.

:::

No database yet? Choose “Create a new database” in **Connect a calendar** under **Where**. {since=0.17.0}

What is synced:

- **Title** ↔ event title.
- **Date** ↔ start and end: a date without a time becomes an all-day event, a date with a time a timed event. The view decides which date properties are start and end; dates without a time zone use the calendar view's.
- **The record's document** → description, as plain text with a link back to the record. One way: calendar edits to the description never reach the document; only a new event brings its own. {since=0.14.0}
- **New, changed, deleted** – both ways. Events deleted in the calendar move their records to the database's trash.

Good to know:

- Flowplan fetches changes **every ten minutes**; **Sync now** in the dialog syncs right away.
- {since=0.18.0} The first sync shows its progress and carries on when you close the window. An event the calendar refuses doesn't stop the others.
- {since=0.14.0} Mixed times go out all-day; the dialog lists every sync with **Sync now**, **Stop syncing** and **Move here**.
- **Conflicts**: when both sides change the same event, the later change wins, noted in the audit log.
- **Permissions**: only records you may see and edit are synced. Workflow and automations apply as for any change.
- **Range**: events from 90 days back to one year ahead. Recurring events arrive as single records; a recurring record goes out with its first date.
- **Disconnect** (menu `⋯`) under **Settings → Calendars & issues** {since=0.16.0} ends all its syncs; revoking access at Google or Microsoft works too.
- Administrators set up the providers once, see [Configuration](/configuration-integrations#calendar-sync).

## Sprints

Backlog, sprints with goal and period, burndown and velocity – see [Projects, tickets and sprints](/projects-and-tickets#sprints).

## Study {since=0.10.0}

Flashcards with spaced repetition; the view's filters pick a sub-deck – see [Flashcards](/flashcards).

## Timeline

The [timeline](/timeline) shows records with a date range as bars on a time axis, with zoom, milestones and dependencies.

## Gallery

Cards with a preview image and all ticked, filled-in properties. The image comes from content, cover or a files property, filling the card or fitted in.

{since=0.14.0} New galleries start with **Cover, else first image**.

**Group** {since=0.16.0} puts cards into collapsible groups, as in tables.

## List

Compact rows with the title and as many filled-in properties as fit (phones: three). {since=0.17.0}

Drag the titles' right edge to set their width, so the properties follow right after; double-click for automatic. {since=0.13.3}

## Feed

Records with their document below each other, like a blog. Title, **Open record** or comments open the record; 20 load at a time.

{since=0.13.4} **Compact** shows documents formatted but cut to a fixed height; **Show full content** expands them.

{since=0.14.0} A record's arrow folds it to title and properties, **Collapse all** folds all – kept per view across devices.

## Checklist {since=0.14.2}

Tick off tasks with large boxes, grouped: [Checklist](/databases-on-phones#checklist).

## Chart

**Configure chart** (with edit rights only) chooses columns, bars, line or donut, the grouping and the calculation – count, sum, average, minimum, maximum. Dates group by day, week, month or year; a data point shows its records; **Results as CSV** exports the values you may read.

Charts fit the width; dates and numbers follow their property's format. {since=0.17.0}

- **Series** split every group by another property, side by side or stacked.
- **More values** put up to four additional calculations next to the main value, such as "sum of costs" next to "sum of revenue" per month. Every value becomes a series of its own with a legend; series and more values cannot be combined.

**Sankey diagram (flows)** lets every record flow from the value of its **source** to the value of its **target** – such as *From* and *To* – with one per record (count) or the sum of a number property as the amount; optionally with a **unit** (`€`). Equal values are one node, so flows chain over stages. The value table lists every flow; a click shows its records. Flows that close a cycle or have negative amounts are left out of the picture (a note counts them) but stay in the table and the CSV. In documents: [flow diagrams](/en/math-and-code#formulas-diagrams-and-code).

## Form

Collects records through a form, also from people without an account. See [Forms](/forms).

## Linked databases

In a document, `/db` shows a view of an existing database. The embed has its own views, filters and sorting; records and their changes still belong to the source. The source name in the header opens the full database.

**Compact** and **Full width**: see [Blocks](/blocks#linked-databases-compact-and-full-width). {since=0.13.0}

Reading it requires access to both the document and the source. The embed grants no additional permissions; **Delete** only removes the block.

### Only the records of this record {since=0.12.3}

When the linked database sits in a record's content, its filter can point to the record itself: on a relation to the record's database, choose the value **This record**. In a project's content, a view of the tasks with *Project is This record* then shows only that project's tasks. All tasks stay in one shared database.

- **New** in this view relates the new task to the project right away, even when the relation is hidden in the view.
- In a **record template**, *This record* stays a reference to each record: every project you create from the template shows its own tasks.
- When you insert the view with `/db`, **Only show records related to this record** sets up the filter in one step, using the first relation of the chosen database to this record.
- You only see records you may see in the source. On a normal page, *This record* stands for no record; a note in the embed says so.
