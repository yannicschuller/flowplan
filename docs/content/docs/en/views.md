---
keywords: view, kanban, board, group by, grouping, swimlanes, columns, calendar, timeline, gantt, gallery, list, caldav, apple calendar, thunderbird, nextcloud, davx5, ical, icalendar
---

# Views

A database can have as many views as you like. Every view shows the same records with its own layout, filters, sorting and groups.

{since=0.12.0} Records without a value sort last, even descending.

{since=0.14.3} Select and multi-select sort by the **order of options**, like the board columns. Older sorts stay alphabetical; switch them in the sort menu.

![The "Projects" database in the calendar view: the tabs Table, Board, Calendar, Timeline, Gallery at the top and November 2026](/screenshots/calendar.webp "A database in the calendar view, with the tabs of the other views.")

New view: **+** next to the view tabs, then click one of the {{facts.views|word}} layouts. {since=0.15.1} **View settings** (the sliders icon at the right of the toolbar) open a panel at the right edge with sub-pages: **Layout** switches the view's layout in place, **Property visibility** splits **Shown** and **Hidden** (**Hide all** / **Show all**, order by dragging), plus **Filter**, **Sort**, **Group** and **More settings**. **Esc** goes back one page. The toolbar shows Filter, Sort, Automations (lightning), Search and Settings as icons. The Filter icon shows a row of chips under the tabs: a chip per condition opens it in a small panel (**Delete filter**, **Advanced …**), **+ Filter** picks the property of the next one; **Export** and **Import** are in the **…** menu. **New** has an arrow beside it with the database's templates and **Add shortcut to sidebar**. On phones the **View and properties** dialog stays.

A **right-click** or a click on the shown view tab opens its menu: **Rename**, **Settings …**, **Copy link to view**, **Add view to sidebar**, **Set as default view**, **Move left**, **Move right**, **Duplicate** and **Delete view** (the records are kept; the last view cannot be deleted). With the mouse, tabs can also be **reordered by dragging**, and a double-click renames them. On touch screens, swiping scrolls the tabs; a long press opens the menu with **Move left** and **Move right**.

**Default view:** the view that appears first when the database is opened – the board instead of the table, for example. Without it, the first view opens. A small star in the tab marks it; it can also be set in the view settings (handy on a phone).

## Reordering records by dragging

In tables, lists, feeds, boards and galleries, records can be dragged by their **handle** (⋮⋮); cards also by the whole card with the mouse.

- **Mouse:** dragging starts only after the pointer has moved a few pixels – a simple click still opens the record, or on the handle the **Move record** dialog. While dragging, a lifted copy follows the pointer and a blue line shows where the record lands. Over a group header it lands at the end of that group (and changes the group).
- **Scrolling at the edges:** near the edge of the table, the board or the window the view scrolls along, sideways as well as up and down.
- **Cancel:** <kbd>Esc</kbd> during the drag puts everything back; nothing is changed.
- **Touch screens:** hold the handle briefly (about 0.3 seconds) until the record lifts, then drag. A quick swipe over the handle scrolls as usual; a short tap opens **Move record**. On boards the card handle and the column handle drag right away.
- **Keyboard:** focus the handle, <kbd>Space</kbd> lifts the record, <kbd>↑</kbd>/<kbd>↓</kbd> move it (on boards <kbd>←</kbd>/<kbd>→</kbd> to the next column, <kbd>Home</kbd>/<kbd>End</kbd> to the start or end), <kbd>Space</kbd> or <kbd>Enter</kbd> drops it, <kbd>Esc</kbd> cancels. Screen readers announce every position. ++Alt ↑/↓++ still moves it by one place at once.
- A record can also be dragged onto a **database in the sidebar** this way (see [Copy and move records](/databases#copy-and-move-records)).

## Table

- Edit cells directly; open records as a page via their title.
- Drag columns by their header onto another column – they land before it (blue line) – and resize them at their edges. On touch screens, hold the header briefly first. Right-click it for [its menu](/properties-and-formulas#column-header-menu).
- **Footer** {since=0.15.0}: **New row**, below it one slim line with the count and each column's calculation under it.
- **Grouping:** **View settings → Group** → **Group by** (**No grouping** by default) groups the table, **Sub-groups by** adds a level and **More levels …** up to five. Groups fold and show summaries.
- **Freeze columns** {since=0.15.0}: the title column stays in place while the table scrolls sideways. **Freeze column** in the [column menu](/properties-and-formulas#column-header-menu) keeps more at the left, **Unfreeze column** lets them go; their cells stay editable. On a phone only the first stays (at most 40 % wide).
- **Pages** {since=0.15.0} under **View settings → More settings**: 20 to 200 records per page instead of loading while scrolling, turned in the footer ("1–50 of 65,904"). A new search, filter or sort starts on page 1.
- When you scroll down, the header row with the column names stays at the top – on the full page, in a database inside a document, in an open record and in the split view. It scrolls sideways together with the rows and only leaves once the end of the table has passed. {since=0.9.7}
- **Wrap cells** under **View settings → More settings** shows the whole content of every cell: text wraps, multi-selects, relations and people run onto several lines, and each row grows to its tallest cell – at most ten lines per cell, then "…". The setting belongs to the view and applies to everyone, also in linked databases and published tables. Switched off, every row stays on one line. {since=0.12.3}
- **Alternate row shading** {since=0.15.1} under **View settings → More settings** gives every other row a subtle background (per view, off at first).

## Board

The kanban view groups cards into columns, for example by status, select, person or relation.

- Move cards by drag and drop – into another column this changes the grouping property; the target column opens a gap.
- **New** at the foot of a column creates a record right in that group.
- Reorder, hide or collapse columns; "No group" collects records without a value and only appears when there are such records – or while you drag a card, to clear its group there. {since=0.11.6}
- **Add group** to the right of the columns creates your own status, such as "Waiting for customer", as a new option of the grouping select property and a column of its own.
- Without a select property, **Add group** creates a "Status" property with your group as its option and groups the board by it; records stay in "No group". {since=0.13.3}
- **Columns and swimlanes:** **View settings → Group** opens **Group by**: **Automatic** – the default – takes the first select property, or pick any property. Once a property is picked, **Swimlanes by** splits the board into rows by a second one (**No swimlanes** removes them); **Hide empty groups** and **Sort groups** follow below.
- {since=0.14.1} Cards show every ticked property with a value, on fixed lines: title, relations (grey with an icon or dot), people, date, the rest. **Tint columns** under **View settings → More settings** (on by default) tints each column in its option's colour.
- With multi-select and relations, a card can appear in several columns; moving it only replaces the respective assignment.
- With a mouse, handle and open icon appear on hover or focus. On touch devices they stay: drag cards by their handle (swiping scrolls) and columns by the ⋮⋮ handle in their header; with the mouse, by their header. <kbd>Esc</kbd> cancels. {since=0.14.1}

## Calendar

Month, week and day view by a date field.

- Week and day show an hourly grid with an all-day row and overlaps placed side by side.
- Move appointments in 15-minute steps, extend or shorten them at their edges.
- Drag whole-day entries (month view and the all-day row) to another day with the mouse, on touch devices by their ⋮⋮ handle; the target day gets a dashed outline, <kbd>Esc</kbd> cancels. With the keyboard, ++Alt ←/→++ moves a focused entry by one day, ++Alt ↑/↓++ in the month view by one week.
- A click on an hour creates an appointment, **All day +** an all-day record.
- Every view has its own time zone; without a setting the browser's applies. When it differs from your device's, it shows below the header; otherwise **Time zone** in the options opens the field. {since=0.11.0}
- The **week start** (Monday or Sunday) can be set per view; without a setting it follows the reader's language – Sunday in [English (US)](/languages), Monday otherwise.
- Keyboard: ++Alt ↑/↓++ moves by 15 minutes, ++Alt ←/→++ by one day.
- **On a phone** {since=0.11.0}: the top shows just **‹ Today ›** and the month; the icon beside it (**Calendar options**) opens view, week start, weekends, date, time zone and **Subscribe**. The month shows all seven days with the titles as short bars. Tap a day to see its records below – with the ⋮⋮ handle to move one to another day, the calendar icon for its date and **+ New** for a record on that day. The week shows three days at a time and swipes sideways.

### Subscribe to a calendar

**Subscribe** in the calendar view creates your personal link for Apple Calendar, Google Calendar or Outlook. It shows the records of this view with its filters – only what you may see – and recurrences as series. The link is secret and shown only once; **Create new link** invalidates the old one, **End subscription** switches it off. If you lose access to the database, the link returns nothing anymore.

### Sync both ways (CalDAV)

In the same dialog, **Set up access** sets up sync with Apple Calendar, Thunderbird or DAVx⁵ (Android). Events you add, move, rename or delete there land in the database. {since=0.13.0} New events get the values the view's filters require (e.g. the assignee), here and with calendar sync.

- **Credentials**: you get a server, a username and a password that is shown only once.
- **Apple**: **Set up in Apple Calendar** downloads a configuration profile with the account – install it under Settings → **Profile Downloaded**. Several calendars at once: **Settings → Calendars & issues → Calendars on iPhone, iPad and Mac**. By hand: Add account → Other → CalDAV account, type “Manual”.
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
2. In the database, open **Calendar sync** in the **…** menu {since=0.12.1}, pick the view, the account and the calendar, and **Connect**.

:::

What is synced:

- **Title** ↔ event title.
- **Date** ↔ start and end: a date without a time becomes an all-day event, a date with a time a timed event. The view decides which date properties are start and end; dates without a time zone use the calendar view's.
- **The record's document** → description, as plain text with a link back to the record. One way: calendar edits to the description never reach the document; only a new event brings its own. {since=0.14.0}
- **New, changed, deleted** – both ways. Events deleted in the calendar move their records to the database's trash.

Good to know:

- Flowplan fetches changes **every ten minutes**; **Sync now** in the dialog syncs right away.
- {since=0.14.0} Mixed times go out all-day; the dialog lists every sync with **Sync now**, **Stop syncing** and **Move here**.
- **Conflicts**: when both sides change the same event, the later change wins, noted in the audit log.
- **Permissions**: only records you may see and edit go to the calendar and are changed by it. Workflow and automations apply as for any change.
- **Range**: events from 90 days back to one year ahead. Recurring events from the calendar arrive as single records; a recurring record goes to the calendar with its first date.
- **Disconnect** under **Settings → Calendars & issues** ends every sync of that connection. You can also revoke access in your Google or Microsoft account.
- An administrator sets up the providers once, see [Configuration](/configuration-integrations#calendar-sync).

## Sprints

Backlog, sprints with goal and period, burndown and velocity – see [Projects, tickets and sprints](/projects-and-tickets#sprints).

## Study {since=0.10.0}

Flashcards with spaced repetition; the view's filters pick a sub-deck – see [Flashcards](/flashcards).

## Timeline

The [timeline](/timeline) shows records with a date range as bars on a time axis, with zoom, milestones and dependencies.

## Gallery

Cards with a preview image and every ticked property that has a value (as on the board). The image comes from the record's content, its cover or a files property, filling the card or fitted in.

{since=0.14.0} New galleries start with **Cover, else first image**.

## List

Compact rows with the title and up to three filled-in properties, good for long collections.

Drag the titles' right edge to set their width, so the properties follow right after them; double-click it for automatic. {since=0.13.3}

## Feed

Records with their document below each other, like a blog. Title, **Open record** or comments open the record; 20 load at a time.

{since=0.13.4} **Compact** shows documents formatted but cut to a fixed height; **Show full content** expands them.

{since=0.14.0} A record's arrow folds it to title and properties, **Collapse all** folds all – kept per view across devices.

## Checklist {since=0.14.2}

Tick off tasks with large boxes, grouped: [Checklist](/databases-on-phones#checklist).

## Chart

**Configure chart** (with edit rights only) chooses columns, bars, line or donut, the grouping and the calculation – count, sum, average, minimum, maximum. Dates group by day, week, month or year; a data point shows its records; **Results as CSV** exports the values you may read.

- **Series** split every group by another property, side by side or stacked.
- **More values** put up to four additional calculations next to the main value, such as "sum of costs" next to "sum of revenue" per month. Every value becomes a series of its own with a legend; series and more values cannot be combined.

**Sankey diagram (flows)** is one more chart type: every record flows from the value of its **source** to the value of its **target** – two properties such as *From* and *To* – with one per record (count) or the sum of a number property as the amount; optionally with a **unit** such as `€`. Equal values are one node, so flows chain over stages. The value table lists every flow; a click shows its records. Flows that close a cycle or have negative amounts are left out of the picture (a note says how many) but stay in the table and the CSV. Flow diagrams also exist as a block in documents, see [flow diagrams](/en/math-and-code#formulas-diagrams-and-code).

## Form

Collects records through a form, also from people without an account. See [Forms](/forms).

## Linked databases

In a document, `/db` shows a view of an existing database. The embed has its own views, filters and sorting; records and their changes still belong to the source. The source name in the header opens the full database.

**Compact** and **Full width**: see [Blocks](/blocks#linked-databases-compact-and-full-width). {since=0.13.0}

Reading it requires access to both the document and the source. The embed grants no additional permissions; **Remove** only deletes the block.

### Only the records of this record {since=0.12.3}

When the linked database sits in a record's content, its filter can point to the record itself: on a relation to the record's database, choose the value **This record**. In a project's content, a view of the tasks with *Project is This record* then shows only that project's tasks. All tasks stay in one shared database.

- **New** in this view relates the new task to the project right away, even when the relation is hidden in the view.
- In a **record template**, *This record* stays a reference to each record: every project you create from the template shows its own tasks.
- When you insert the view with `/db`, **Only show records related to this record** sets up the filter in one step, using the first relation of the chosen database to this record.
- You only see records you may see in the source. On a normal page, *This record* stands for no record; a note in the embed says so.
