---
keywords: view, kanban, board, group by, grouping, swimlanes, columns, calendar, timeline, gantt, gallery, list, caldav, apple calendar, thunderbird, nextcloud, davx5, ical, icalendar
---

# Views

A database has as many views as you like, with their own layout, filters, sorting and groups.

{since=0.12.0} Records without a value sort last, even descending.

{since=0.14.3} Select and multi-select sort by the **order of options**, like the board columns. Older sorts stay alphabetical; switch them in the sort menu.

![The "Projects" database in the calendar view: the tabs Table, Board, Calendar, Timeline, Gallery at the top and November 2026](/screenshots/calendar.webp "A database in the calendar view, with the tabs of the other views.")

New view: **+** next to the tabs, optionally type a name, then click one of the {{facts.views|word}} layouts. **View and properties** opens **Configure view** as a side panel. {since=0.15.1}

A **right-click** or a click on the shown view tab opens its menu: **Rename**, **Duplicate**, **Settings …**, **Set as default view**, **Move left**, **Move right** and **Delete view** (the records are kept; the last view cannot be deleted). Drag tabs to reorder them; a double-click renames. On touch screens a long press opens the menu.

**Default view:** appears first when the database opens (without one, the first view); a star in the tab marks it.

## Reordering records by dragging

In tables, lists, feeds, boards and galleries, records can be dragged by their **handle** (⋮⋮); cards also by the whole card with the mouse.

- **Mouse:** dragging starts only after a few pixels; a click still opens the record, or on the handle **Move record**. A lifted copy follows the pointer; a blue line shows the target. Over a group header it lands at that group's end.
- Near its edge the view scrolls along; <kbd>Esc</kbd> cancels without changing anything.
- **Touch screens:** hold the handle briefly (about 0.3 seconds) until the record lifts, then drag. A short tap opens **Move record**. On boards the card handle and the column handle drag right away.
- **Keyboard:** focus the handle, <kbd>Space</kbd> lifts the record, <kbd>↑</kbd>/<kbd>↓</kbd> move it (on boards <kbd>←</kbd>/<kbd>→</kbd> to the next column, <kbd>Home</kbd>/<kbd>End</kbd> to the start or end), <kbd>Space</kbd> or <kbd>Enter</kbd> drops it, <kbd>Esc</kbd> cancels. ++Alt ↑/↓++ still moves it by one place at once.
- A record can also be dragged onto a **database in the sidebar** this way (see [Copy and move records](/databases#copy-and-move-records)).

## Table

- Edit cells directly; open records as a page via their title.
- Drag columns by their header onto another column – they land before it (blue line) – and resize them at their edges. On touch screens, hold the header briefly first. Click it for [its menu](/properties-and-formulas#column-header-menu).
- **Footer** {since=0.15.0}: **New row** adds a row to type in at once (**Open** opens the record, **+** at a row's left inserts below), then the count and each column's calculation; a click on it opens the choices. {since=0.15.1}
- **Grouping:** the **Group** chip → **Group by** (**No grouping** by default) groups the table, **Sub-groups by** adds a level and **More levels …** up to five. Groups fold and show summaries.
- **Freeze columns** {since=0.15.0}: the title column stays in place while the table scrolls sideways. **Freeze column** in the [column menu](/properties-and-formulas#column-header-menu) keeps more at the left, **Unfreeze column** lets them go; their cells stay editable. On a phone only the first stays (at most 40 % wide).
- **Pages** {since=0.15.0} under **Configure view**: 20 to 200 records per page instead of loading while scrolling, turned in the footer ("1–50 of 65,904"). A new search, filter or sort starts on page 1.
- When you scroll down, the header row with the column names stays at the top – also in documents, open records and the split view. It scrolls sideways with the rows. {since=0.9.7}
- **Wrap cells** under **Configure view** shows the whole content of every cell: text wraps, multi-selects, relations and people run onto several lines, and each row grows to its tallest cell – at most ten lines per cell, then "…". The setting belongs to the view and applies to everyone, also in linked databases and published tables. {since=0.12.3} Images of a Files property then sit side by side as thumbnails; a click opens them to page through. {since=0.15.1}
- Per view under **Configure view**: **Alternate row shading** {since=0.15.1} gives every other row a subtle background. **Table style** {since=0.15.1}: **Classic** (the default) with a frame, column lines and shaded header rows, or **Minimal** with only light lines between the rows. **Collapse all groups** and **Expand all groups** are icons at the end of the tab row (on a computer when you point at the view).

## Board

The kanban view groups cards into columns, for example by status, select, person or relation.

- Move cards by drag and drop – into another column this changes the grouping property; the target column opens a gap.
- **New** at the foot of a column, a bordered row in the column's colour, creates a record right in that group.
- The header shows name and count; **…** opens **Edit groups**, **Hide count**, collapse, move, **Hide group** and the option's colours {since=0.15.1}. "No group" collects records without a value and only appears when there are such records – or while you drag a card, to clear its group. {since=0.11.6}
- **Columns and swimlanes:** the **Group** chip in the toolbar opens **Group by**: **Automatic** – the default – takes the first select property, or pick any property. Once a property is picked, **Swimlanes by** splits the board into rows by a second one (**No swimlanes** removes them); **Hide empty groups**, **Sort groups** and **Color columns** follow below. {since=0.15.1}
- **Groups** in that popover: ▲▼ reorders, the eye hides a column (the records stay), **Hide all** hides all, **New group** (also after the last column) creates a new option and column. {since=0.15.1}
- Without a select property, the board offers **Add group**: it creates a "Status" property with your group as its option and groups the board by it; records stay in "No group". {since=0.13.3}
- {since=0.14.1} Cards show every ticked property with a value, on fixed lines: title, relations (grey with an icon or dot), people, date, the rest, then the number of comments. **Color columns** (on by default) tints each column and its cards in its option's colour.
- With multi-select and relations, a card shows in several columns; moving it only replaces that assignment.
- With a mouse, a pencil (rename in place) and **…** (the record's menu) appear on a card on hover or focus, and the handle at its bottom right. On touch devices the handle stays: drag cards by it (swiping scrolls) and columns by the ⋮⋮ handle in their header. <kbd>Esc</kbd> cancels. {since=0.15.1}

## Calendar

Month, week and day view by a date field.

- Week and day: an hourly grid with an all-day row, overlaps side by side.
- Move appointments in 15-minute steps, extend or shorten them at their edges.
- Drag whole-day entries (month view and the all-day row) to another day with the mouse, on touch devices by their ⋮⋮ handle; the target day gets a dashed outline, <kbd>Esc</kbd> cancels. With the keyboard, ++Alt ←/→++ moves a focused entry by one day, ++Alt ↑/↓++ in the month view by one week.
- Every view has its own time zone (else the browser's); when it differs from your device's, it shows below the header, otherwise in the options. {since=0.11.0}
- The **week start** (Monday or Sunday) can be set per view; without a setting it follows the reader's language – Sunday in [English (US)](/languages), Monday otherwise.
- In week and day, ++Alt ↑/↓++ moves by 15 minutes.
- **Header:** the month at the left, **Subscribe** and **‹ Today ›** at the right. The **Calendar options** hold the view (month, week, day), date property, open as, weekends, icons, **Wrap titles**, week start, **Go to date**, time zone and **Plan a meeting**. {since=0.15.1}
- New records: a month day's **+** (on hover or by keyboard), an hour or **All day +**. Records over several days are one bar per week; right-clicking opens their menu with **Edit date …**. {since=0.15.1}
- **On a phone** {since=0.11.0}: the month shows all seven days with the titles as short bars. A tap on a day lists its records below – with the ⋮⋮ handle to move, the calendar icon for the date and **+ New**. The week shows three days at a time and swipes sideways.

### Subscribe to a calendar

**Subscribe** in a calendar or timeline (also in the view's menu) creates your personal link for Apple Calendar, Google Calendar or Outlook. It shows the records of this view with its filters – only what you may see – and recurrences as series. The link is secret and shown only once; **Create new link** invalidates the old one, **End subscription** switches it off. If you lose access to the database, the link returns nothing anymore.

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

{since=0.15.1} **Group** splits the gallery into sections; the **+ New** card ends it.

## List

Compact rows with the title and up to three filled-in properties, good for long collections. The pencil on hover renames. {since=0.15.1}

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
- **More values** put up to four additional calculations next to the main value. Every value becomes a series of its own with a legend; series and more values cannot be combined.

**Sankey diagram (flows)** is one more chart type: every record flows from the value of its **source** to the value of its **target** – two properties such as *From* and *To* – with one per record (count) or the sum of a number property as the amount; optionally with a **unit** such as `€`. Equal values are one node, so flows chain over stages. The value table lists every flow; a click shows its records. Flows that close a cycle or have negative amounts are left out of the picture (a note says how many) but stay in the table and the CSV.

## Form

Collects records through a form, also from people without an account. See [Forms](/forms).

## Linked databases

In a document, `/db` shows a view of an existing database. The embed has its own views, filters and sorting; records still belong to the source. The source name in the header opens the full database.

**Compact** and **Full width**: see [Blocks](/blocks#linked-databases-compact-and-full-width). {since=0.13.0}

Reading it requires access to both the document and the source. The embed grants no additional permissions; **Delete** only removes the block.

### Only the records of this record {since=0.12.3}

When the linked database sits in a record's content, its filter can point to the record itself: on a relation to the record's database, choose the value **This record**. In a project's content, a view of the tasks with *Project is This record* then shows only that project's tasks. All tasks stay in one shared database.

- **New** in this view relates the new task to the project right away, even when the relation is hidden in the view.
- In a **record template**, *This record* stays a reference to each record: every project you create from the template shows its own tasks.
- When you insert the view with `/db`, **Only show records related to this record** sets up the filter in one step, using the first relation of the chosen database to this record.
- You only see records you may see in the source. On a normal page, *This record* stands for no record; a note in the embed says so.
