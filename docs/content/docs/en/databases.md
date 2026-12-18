---
keywords: database, table, records, rows, airtable, recurring, reminder
---

# Databases

A database is a collection of records with properties. The same records can be shown as a table, board, calendar, timeline, gallery, list, feed, chart or form.

![A roadmap database as a board with the columns Backlog, Planned, In progress and Done](/screenshots/database-light.webp "A database in the board view, grouped by status.")

**More on this topic:** [Database properties](/database-properties)

## Create a database

**New page → Database** shows the **Kind** right below as one row to choose from, with the properties of the chosen one underneath:

| Kind | Properties | First view |
| --- | --- | --- |
| **Tasks** | Task, Status, Priority, Due, Assignee, Tags | Table "All tasks", plus board, calendar, timeline … |
| **Documents** | Title, Tags, Created, Edited | List "All documents" (last edited first), gallery, table; records open as a full page, empty properties are hidden |
| **Contacts** | Name, First name, Last name, Company, Position, E-mail, Phone, Mobile, Street, Postal code, City, Country, Birthday, Tags | List “All contacts” (by last name), Table, calendar “Birthdays”, Gallery; records open as a profile page with a contact card – see [Contacts](/contacts) |
| **Empty** | only a title | Table |

Below are **Your templates**: saved database templates, like your own "Notes (PARA)" database with relations and views. The device remembers the last choice. Alternatively use a [template](/templates), such as "Tasks" or "Projects", or start from a CSV or Excel file (see [Upload files as pages of their own](/media-and-files#upload-files-as-pages-of-their-own) and [Import, export and versions](/import-export-versions)).

## Records

- **New** below the table or at the top right opens a new record at once, title selected – type, <kbd>Enter</kbd> saves. {since=0.12.1}
- **Editing:** in the table <kbd>Enter</kbd> saves numbers too; a double-click on a multi-select only opens it without ticking an option. <kbd>Esc</kbd> closes an open record – what you typed into the title or properties stays saved.
- **Dates in the table** open in a popover beside the cell. <kbd>Enter</kbd> or a click elsewhere saves, <kbd>Esc</kbd> discards, <kbd>Tab</kbd> saves and moves on. {since=0.12.1}
- **Open** {since=0.15.1}: the pill at the end of a title cell in the table (a click on the title text edits it) opens the record: the title to edit, the properties, then a full document with the page editor – comments, version history and editing together included.
- **Content mark** {since=0.14.3}: records with content show a mark by their title in the table, the text's start as its tooltip (per view: **Show content mark**).
- **Open records as** (**⋯ → Appearance & layout**, for all records; a view can differ under **Configure view**): **Side peek** right of the view, **Centred** as a dialog (the default) or **Full page** – filling the content area like any page, with no database behind it.
- **Position of properties** {since=0.14.2}: **Right of the text** shows them in a sticky, collapsible column beside the document; narrow windows, phones, the side peek and print keep them above.
- **Side peek beside the view** {since=0.11.0}: in a timeline it docks beside the clickable view; <kbd>↑</kbd>/<kbd>↓</kbd> step through the view, <kbd>Esc</kbd> closes, the left edge sets its width. Tables, boards and lists open it beside the view unless **Configure view → Side peek** says **Over** {since=0.15.1}. Below 1000 pixels the record opens as a page.
- **Order of properties** {since=0.9.8}: whoever may change the structure reorders the properties in an open record – drag the handle (`⋮⋮`), or tap or click it for **To the top**, **Move up**, **Move down** and **To the end** (with the keyboard also ++⌥ ↑/↓++ on the handle). It applies to all records, also shared, printed or exported; views keep their column order.
- **Header of a record** {since=0.15.1}: on the left **Open in full page** (new tab with ++⌘/Ctrl++-click or the middle mouse button), **Switch peek mode** and the arrows to the previous/next record ({since=0.15.0} ++⌥ ↑/↓++ or <kbd>K</kbd>/<kbd>J</kbd>, in the view's order; **Back to …** returns to where you opened it). **Switch peek mode** shows **Side peek**, **Center peek**, **Full page** or **Open in new tab** for this record only; **Set as view default** saves the mode for the view. On the right: **Share** for only this record ([Share a single record](/sharing#share-a-single-record)), **Copy link**, the star for favourites and **⋯**. In a side peek **»** closes it. **Icon** (emoji, icon library in ten colours {since=0.12.4} or image) and **Cover** appear on hovering the title.
- **⋯ menu** {since=0.15.1}: **Copy link**, **Duplicate record**, **Reading mode** (++⌘ ⌥ E++, opens the text for reading only, remembered per record; as a full page, **Full width** is in the header), the record's permissions, **Appearance & layout** (a panel next to the menu with the settings for all records), **Export**, QR code, **Delete record** and when it was last edited.
- **+ Add a property** {since=0.15.1} below the properties (for whoever may change the structure) opens a panel with a name field and the types; the type chosen creates the property for all records, and its value takes the focus.
- An open record has its own address (`/#page=<database>&row=<record>`, as a full page with `&full=1`). It can be shared, bookmarked or linked with `@`; back and forward work. Below the properties, **Linked from** shows the records and pages that refer or link to it.
- **Record templates** give new records properties and content. One template can be the default for new records.
- Select several records (checkboxes on the left) to edit, duplicate or delete up to 500 at once; the version history keeps the state before. {since=0.15.1} The checkbox in the table's header selects only the [page](/views#table) or the records loaded so far, **Select all 501** in the selection bar the rest.
- Deleted records sit in the database's trash and come back with their versions, visitor comments and reactions (a two-way link to a record deleted meanwhile is dropped). Quicker right after deleting: **Undo** in the notice (or ++⌘ Z++) – also for bulk edits, drags into another column, removed dates and deleted properties.
- **Activity** {since=0.14.3}: Above the comments you choose **Comments**, **Activity** or **All**. The activity shows by day who changed which property when (old → new), plus created, duplicated, moved, imported, deleted and restored – only properties you may read, kept as long as the versions.

{{screenshot:record-dialog-desktop}}

### Sub-pages of a record

A record can hold pages of its own – call notes, a specification and flowcharts below a requirement, for example:

- **Add sub-page** below the record's document (in the dialog and as a full page) creates a page below the record and opens it. Its **Sub-pages** are listed above.
- **⋯ → Appearance & layout → Position of sub-pages** {since=0.11.4}: **Above the content** shows them right below the properties, before the document – everywhere, shared records too.
- Move existing pages there with **Page actions → Move** (database as parent, then **Below record**) or by dragging them onto the record's sub-pages or onto the record in the sidebar – several at once too.
- In the **sidebar**, an expanded database lists the records with sub-pages and their sub-pages. The top bar shows database → record → sub-page.
- Sub-pages follow the **record's permissions**: whoever does not see a private record does not see its sub-pages either; a read-only record makes them read-only for editors. Adding or moving pages there needs edit rights on the record.
- **Deleting** the record moves its sub-pages to the trash too; **restoring** brings them back, deleting for good removes them. **Move to …** another database takes them along; **Convert to page** makes them sub-pages of the new page. **Duplicate** and **Copy to …** copy only the record; copying the database includes the sub-pages.
- Stand-in pages from an earlier Notion migration: move their sub-pages below the record, then delete them.

### Move a page into a database

**Page actions → Move into database …** turns a page into a record of a database you may write to; dragging the page onto a database (view or sidebar) chooses it {since=0.13.2}. The dialog lists what changes first.

- **Documents:** title, icon, cover and content become the record's; files and images stay the same (they then belong to the database).
- **File pages** (a file uploaded as a page) {since=0.13.2}: the file (same ID, no copy) goes into a **Files** property – with several you choose one; with none, **Add a Files property** creates one if you may change its properties. {since=0.13.3} What the page showed of it also stays at the top of the record's document.
- **Whiteboards, notebooks, journals, dashboards and workflows** {since=0.13.2} stay pages, as [sub-pages](#sub-pages-of-a-record) of a new record with the same title and icon. Databases cannot be moved.
- The page's tags go into the database's (first) multi-select with the [workspace's tags](/database-properties#multi-select-with-the-workspace-tags), if allowed. Comments, text comments, tasks, versions and favourites come along; links to the page then point to the record.
- Sub-pages become [sub-pages of the record](#sub-pages-of-a-record); with a database in another space they move up one level, keeping the page's permissions for people.
- Sharing of only this page (permissions for people, share links, publication) ends; the record follows the database's permissions and gets its default record template. Documents and file pages go to the trash.

**Properties** {since=0.14.3}: the page's values – also the **Turn into page** list – go into same-name properties you may change where the type fits, adding missing select options; the rest stays as **Other properties** at the top. The dialog shows both. Back in the same database, values match exactly.

**Several pages at once** {since=0.13.3}: selected pages (dragged or moved **As records**) share one dialog; pages that cannot go (no edit rights, locked, encrypted, databases, file pages without a Files property) are skipped with the reason.

### Drop files onto a database {since=0.13.2}

Drag files from your computer onto the empty area of a database view – or choose **Import → Files (one record each)**, also on phones {since=0.13.3}. Each file becomes a record named after it, with the file in the Files property and the default template; with several Files properties or none, Flowplan asks. {since=0.13.4} Pictures, PDFs and videos also show in the record's document. **Undo** removes the new records. It needs the right to create records.

### Turn a record into a page

**Turn into page …** (in the record's **…** menu or with a right-click) takes a record out of its database and makes it a standalone document page. You need edit access to the record and write access at the target location:

- Title, icon and cover come along, the record's document becomes the page's content; files and images stay the same (they then belong to the page).
- The properties stay as a "Property: value" list at the top of the page (also in Markdown exports); the dialog can drop them.
- The tags from multi-selects with the [workspace's tags](/database-properties#multi-select-with-the-workspace-tags) become the page's tags.
- Comments, text comments, tasks and versions come along; record favourites become page favourites.
- Links, @ links and backlinks to the record lead to the page.
- The page goes next to the database or elsewhere and follows that location's permissions. The record's own permissions and relations from other records to it end – the dialog lists them first.
- The record goes to the database's trash (restorable).

To show a record elsewhere, such as on a whiteboard ([Link page](/whiteboards#images-icons-and-records)), link or mention it instead. {since=0.14.3}

### Copy and move records

A **right-click** on a record – in a table, board, list, gallery, calendar or timeline – opens its menu: **Open**, **Duplicate**, **Copy to …**, **Move to …**, **Turn into page …** and **Delete**. With several records selected, it applies to all.

**Copying records:** select records and choose **Copy** in the selection bar (or ++⌘/Ctrl C++ with no text selected). They go to the clipboard with the visible columns as header row and the values as shown.

In the dialog you choose the target database in the same workspace:

- **Copy** creates new records – with properties, content, icon and cover. Files and images of the source database that you may see and that are not in the trash are copied too; a reference to any other file stays a reference and keeps that file's permissions.
- **Move** takes the record itself: content, comments, version history, tracked time and Git links stay with it. In the new database it gets the next number (ticket ID).
- Properties are matched **by name**, the title always to the title. Compatible types are converted (text ↔ e-mail, select ↔ multi-select, number → text …); missing select options are added to the target. **Create missing properties in the target** adds properties the target does not have yet.
- Calculated values (formulas, rollups, progress, created/edited) are worked out again in the target.

Dragging is quicker: **drag records by their handle (with the mouse also by the card) onto a database in the sidebar** to move them there – the target database is highlighted; hold <kbd>Alt</kbd> when you let go to copy them instead. Flowplan saves a state of the source beforehand.

## Large databases

Tables, lists and galleries first show 100 records; the next 100 follow as you scroll, and groups and board columns have **Show more**. Search, filters, sorting and column calculations still apply to all records; above 10,000, see [large databases](/sizing#large-databases). Long tables keep the count, calculations and scrollbar in view at the bottom. {since=0.14.3}

**Compact header** {since=0.14.2}: **Page actions → Appearance → Compact header** puts the title, small, beside the views, the toolbar next to them if there is room. Cover, icon and properties are only hidden. For everyone, also when published; embedded databases stay unchanged.

## Filter, sort, group

{{screenshot:database-filter-desktop}}

Every view has its own settings:

- **Filters** with AND/OR groups; for date fields also relative periods ("this week", "last 30 days") that update themselves every day. On people, the value **Me** stands for whoever views the view – so “My tickets” shows everyone their own. {since=0.14.3}
- **Dates and time zone:** on **Created at**, **Edited at** and dates with a time, date comparisons count the day in the filter's time zone (your browser's by default, changeable in the filter). Dates without a time stay calendar days. Automation conditions work the same.
- **Sorting** by several properties. People, **Created by**, **Edited by** and sprints sort by name, relations by the title of the linked record – the way the table shows them.
- **Grouping** by almost any property (not files or checklists), up to five levels in tables and lists; boards show the second as rows (swimlanes).
- **Search** within the database, record texts included – in all columns or in one, see [Search in a database](/search-and-notifications#search-in-a-database). {since=0.15.0}
- **Column calculations** below table columns: sum, average, median, minimum, maximum, percentages, earliest and latest dates and more.

## Recurring records

Date fields can repeat daily, weekly, monthly or yearly. Calendar and timeline show the occurrences; it remains a single record. If needed, a single occurrence can be detached as a record of its own.

### Repeating tasks

For tasks ticked off one by one (“monthly closing”, “server updates”), set a rhythm in the record under **Repeating task**: daily, weekly (also on certain weekdays), monthly or yearly, every N days, weeks, months or years. With several date properties, **Counted from** sets which date the next record counts from; a hint says when it follows. {since=0.9.8}

As soon as the record is done (status or checkbox, see [When is a record done?](/projects-and-tickets#when-is-a-record-done)), Flowplan creates the next record: a copy with the status it had before, the chosen date on the next occurrence and every other date field moved by as many days. The rhythm moves to the new record; completing the old one again creates nothing.

- Month ends are clamped but the day is kept: 31 January → 28 February → 31 March.
- 29 February becomes the 28th in common years and the 29th again in leap years.

New records at fixed times – whether or not the last one is done – come from [scheduled automations](/projects-and-tickets#scheduled-automations).

## Date reminders

In a record, everyone can set a personal reminder for each filled date field – with a time at the appointment or 5 minutes to 1 week before, for all-day dates on the day or 1, 2 or 7 days before at 09:00. Reminders arrive in the inbox and as push notifications; the record stays unchanged.

## Permissions per record

The permissions icon at the top of a record restricts a record beyond the permissions of the database:

- **Same as database**: the default.
- **Read-only record**: only its managers (page owners and the person who created the record) and people it is explicitly shared with may change it.
- **Private record**: only its managers and people it is shared with see it – together with its comments, tasks and files (in the file list, search, media library, copies, templates and backups).

Shares with people or groups never go beyond their role on the database page.

## Automations and workflows

Recurring steps of a database – set a date, notify, apply a template – are done by [automations](/projects-and-tickets#automations) under **… → Automations**. For longer flows with branches, waits, approvals, AI, e-mails or other services there are [workflows](/workflows); every rule can be extended into one with **Open in canvas**.
