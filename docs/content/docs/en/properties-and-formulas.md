---
keywords: formula, rollup, relation, link, calculation
---

# Properties, formulas and rollups

Relations connect databases, rollups calculate across linked records, formulas calculate values from the properties of the same record.

> [!NOTE]
> This is about the properties of database records. The [properties of pages](/page-tags#tags-and-properties) apply in the whole workspace or only in one space, see [Scope](/page-tags#scope-workspace-or-space).

## Edit properties

A click on the column header or **View and properties** opens the property dialog: name, type (one of {{facts.fieldTypes}} property types), options and format. Changing the type keeps existing values as far as they fit. Number formats cover currencies, percent, decimal places and thousands separators and also apply to formulas with a numeric result; date fields show short, long or ISO dates and optionally times. Below the field, **+ Time** shows a time field that starts at 09:00 (on today if there is no date yet); **Remove time** makes it an all-day date again, and **Remove date** clears both date and time. {since=0.9.8}

A date's **Time format** **Automatic** follows the reader's [time format](/languages#time-format-24-or-12-hours); **24 hours** or **12 hours** applies to everyone. A formula with **Format** **Date** shows its result like a date property, and a calendar can place records by it, read-only; exports and the API keep the ISO value. {since=0.16.0}

**Now** beside them fills in today's date and current time in your time zone, once. {since=0.13.2}

You add a new property in any view with **⋯ → Add property …**, in tables also with **+** at the end of the column headers. {since=0.13.0}

A number can have its own **Unit** (up to 12 characters, e.g. kg, m, h or m²), shown after every value – “12.5 kg”, also for sum, average, minimum and maximum. “12 kg” pasted or imported from CSV becomes 12. Values stay numbers for sorting, filters, sums, the CSV export and the API. Currency and percent have no unit. {since=0.11.6}

If a date needs no time – for example in a form other people fill in – switch off **With time** in the property dialog. {since=0.10.0} Then **+ Time** no longer appears for that property – not in table, record, forms, surveys, calendar or quick capture. Values with a time keep and show it, and **Remove time** stays available for them; the dialog counts them. The API and MCP refuse a new time; the CSV import, automations ("Now") and quick capture take the date only.

**URL, email and phone** properties show as links in tables, lists, boards, galleries and records: web addresses open in a new tab (shortened to host and path, the full address in the tooltip), email addresses in your mail app, phone numbers in your phone app. To change one, click the pencil next to the link (on hover or via Tab on a computer, always shown on phones) or the empty part of the cell; <kbd>Enter</kbd> saves, <kbd>Esc</kbd> discards. Only `http://` and `https://` addresses, email addresses and phone numbers become links – anything else stays plain text.

### Column header menu {since=0.12.4}

Right-click the header of a column in a table (on touch screens hold it briefly and let go, from the keyboard ++⇧ F10++ or the context menu key) to open its menu:

- **Edit property** – like a click on the header.
- **Sort ascending**, **Sort descending** – the column becomes the view's first sort, other sorts stay after it.
- **Add filter** {since=0.17.0} – opens the filters with this column chosen.
- **Freeze column** / **Unfreeze column** {since=0.15.0} – keeps it at the left ([Table](/views#table)).
- **Hide column** – as under **Configure view**; the title column always stays.
- **Fit width to content** – as wide as the header and the cells shown (80 to 800 px), also by double-clicking its edge. **Fit all columns** fits every visible one.

**Edit property** is missing in linked databases (edit it in the source database), everything else when you may not change the view.

### Rename and merge options

Records store a select or multi-select value as the option's name. When you rename an option in the property dialog, the dialog lists what changes along with it before saving, for example *Rename “Open” to “To do” in 12 records.*

- **Update records** carries the new name everywhere: into the records (also record templates, the trash and form drafts), into the views' filters, groups and board columns, into [linked views](/views#linked-databases) of the database on other pages and into the database's rules – done rule, workflow, automations, form conditions and the issue sync's status mapping. Records keep their value under the new name; workflow checks and automations don't fire for it. Flowplan first keeps a version in the version history.
- **Merge:** write another option's name in an option's place and the two are merged (*Merge “Done” into “Finished”*). The records get the remaining option, which keeps its own rules; the merged option's settings under **Status rules and done** go away.
- **Save options only** saves just the list; records, filters and rules stay on the old names.
- **Formulas** are not rewritten: if a formula compares against an option's name (such as `prop("Status") == "Open"`), adjust it yourself.

Renaming needs edit access to the property. For the [workspace tags](/database-properties#multi-select-with-the-workspace-tags), renaming happens under **Settings → Tags & properties**.

## Sections in records {since=0.12.3}

If a database has many properties, group them into named sections in the open record – say “Contact”, “Contract” and “Internal”. It takes the same rights as the [order of properties](/databases#records) and applies to all records of the database, in the side panel, the dialog, as a full page and on phones:

- **Add:** open **Adjust layout** at the top of the record; below the properties, **+ Section** adds one. While these settings are open, the buttons next to its heading rename it, move it up or down or delete it.
- **Put properties in:** drag one by its handle (`⋮⋮`) onto the heading or into the section, tap or click the handle and pick **Move to section**, or use ++⌥ ↑/↓++ on the handle, which also crosses the edge of a section.
- Properties in no section stay at the top without a heading.
- **Fold and unfold** a section for yourself by its heading; your device remembers it per database.
- **Deleting** loses nothing: the section's properties move back to the top.
- Hidden properties stay hidden; a section without a visible property shows only for those who may change the layout.
- Forms, views and the API stay as they are. Duplicates, templates, versions and the database's export carry the sections.

## Aliases

The property type **Aliases (other names)** holds further names of a record, such as "PAC" and "Pompe à chaleur" for the record "Chauffage". A database has at most one such property. In the record you enter the names separated by commas; up to 10 aliases of up to 100 characters each count, surrounding spaces and duplicate names (ignoring case) are dropped.

Aliases work like the title:

- **@ mentions** and the [quick search](/search-and-notifications#quick-search) also find the record by an alias and then show the real title with the alias in grey: "Chauffage · PAC". In the search, aliases weigh as much as the title.
- **Unlinked mentions** also look for every alias – as a whole word, from two characters, ignoring case. **Link** keeps the text as written: "PAC" becomes a link to "Chauffage" that still reads "PAC".
- The **Markdown export** writes them as `aliases:` into the frontmatter, the Markdown import reads `aliases:` and `alias:` back ([Frontmatter](/import-export-versions#frontmatter-records-as-markdown-files)).

Filters ("contains", "is"), sorting, formulas (as a list, like multi-select), CSV and the other exports treat aliases as a list of texts. Several records may share an alias. Only people who may read a record find it by its aliases.

Pages keep their aliases under **… → Aliases …** – see [Pages and spaces](/page-tags#aliases).

## Property visibility

Single properties such as "Salary" or "Internal note" can be limited to certain people. In the property dialog, the **Visibility** section sets who may **read** the property and who may **edit** it:

| Choice | Read | Edit |
| --- | --- | --- |
| **Everyone with access** (default for reading) | Everyone who may read the database | – |
| **Editors and owners** (default for editing) | Edit and owner roles | Edit and owner roles |
| **Owners only** | Owners of the database | Owners of the database |
| **Selected groups** | Members of these [groups](/workspaces-and-permissions#groups) | Members of these groups with edit rights |

- Only **owners of the database** change the visibility; they always see and edit everything themselves.
- Restricted properties show a **lock** in the column header. Whoever may not read a property does not get the column at all; cells someone may only read are read-only and say on hover who may edit them ("Editable only by …").
- The rules only narrow page and record permissions: whoever may only view the database does not edit a property for "selected groups" either.
- Everyone with access always sees the **title property** (the first one).
- The server enforces the rules everywhere: in the database itself, in linked views, dashboards, whiteboard cards, exports (Markdown, CSV, JSON, Word, EPUB, print), versions, through the API and the [MCP server](/mcp), for the [AI](/ai), in calendar subscriptions and in automations (with the rights of the person who saved the rule). It refuses changes to properties someone may not edit – in the record, through bulk editing, import, API, AI or CalDAV – with a message.
- Restricted properties are never **public**: publications, links with their own permissions, forms, the customer portal and webhooks leave them out, even when a link allows editing.
- **Full-text search** and the AI's semantic search do not index restricted properties, for anyone.
- **Formulas, rollups, AI properties, progress and time** that read a hidden property count as hidden for that person as well. A formula with a computed `prop()` name depends on every property. A rollup is hidden when the person may not read the property in the target database.
- Whoever does not see a property can neither lose nor delete it when changing the schema. Versions of a database with restricted properties are restored and moved to another workspace only by owners; records with hidden properties cannot be turned into a page or moved to another database (copying leaves the hidden values out).

Filters and sorting of a view that use a hidden property work on empty values for that person; the value compared with stays stored in the view.

## Properties in calendar events {since=0.13.0}

What events in calendar apps show besides the title – in the [subscription, over CalDAV](/views#subscribe-to-a-calendar) and in the [calendar sync](/views#sync-with-google-calendar-or-outlook) – is set under **Configure view → Events in calendar apps** of a calendar or timeline view:

- **In the event title**: pick properties, order them with the arrows or by dragging and choose a style: `[POST] Title`, `#POST Title` or `Title (POST)`. Several values go together (`[POST, Review]`), empty ones are left out.
- **In the description**: a line per property (`Status: In progress`), optionally the record's text (shortened; the calendar sync carries it anyway), then the link.

Everyone sees only the properties they may read. When you rename an event in the calendar, the record gets the new title without the added part; the description's lines never reach the document. When a property changes, the event is updated.

{since=0.14.2} **Location and attendees** apply to the [calendar sync](/views#sync-with-google-calendar-or-outlook) with a CalDAV calendar only: a text or URL property becomes the event's location, both ways. **Add attendees** is off until you switch it on; then the addresses of e-mail, person or relation properties become attendees and your calendar account the organizer – **your calendar server may send them invitations**. People count only if you may see members' addresses; at most 100, invalid ones skipped. Replies don't change the list; only those you remove in Flowplan leave the event.

## Relations

::: steps

1. **Add property → Relation** and choose the target database.
2. Optionally **in both directions**: the target database gets a counterpart property, and changes are kept in sync on both sides.
3. In the cell, search for records and link them; several links can be removed one by one or cleared together.

:::

The list of target databases is grouped by space. When a title exists twice, the parent page (**Notes · Areas**) or, across spaces, the space (**Notes · Family**) follows it. Other database pickers work the same way. {since=0.11.6}

{since=0.16.0} To link a missing record, type its title and choose **Create “Example Foundation” in Customers** at the bottom (or press Enter when nothing matches). It is linked at once; your record stays open. Not in forms, offline, or without create rights there.

{since=0.17.0} **Filter** below the search narrows the list by the target database's properties until you close the picker; all conditions must match. Linked records that don't match stay below. Not in forms or offline.

{since=0.17.0} **Filter when choosing** in the relation's settings opens the picker already filtered, for example by **Type: Workshop** or a date in **This month**. You can change or remove it while choosing. Conditions on properties someone may not see don't apply to them. Another target database clears it.

Relations appear as links in the record. The database search and relation filters know the linked records by name.

In both directions, every link and unlink also changes the record on the other side. This needs edit rights on the linked record and its counterpart property. {since=0.11.5}

Linked records show their icon. Clicking one opens it in a window over the current table. **Open in database** switches to the record's own database.

## Rollups

::: steps

1. Create a relation first.
2. **Add property → Rollup**, then choose the relation and a property of the target database.
3. Choose a calculation – 22 are available, depending on the type: original values, unique values, count, empty/not empty (also as a percentage), sum, average, median, minimum, maximum, range, checked/unchecked, earliest and latest date, date range.

:::

Earliest and latest date over **Created at** or **Edited at** give an instant in UTC, shown in your time zone. Number rollups appear as a number, progress bar, progress ring or rating, with an adjustable target value. Sum, average, median, minimum, maximum and range carry the currency, unit and decimals of the property they are worked out from; counts and percentages do not. {since=0.17.1} Values from databases someone may not read are not loaded for that person.

## AI properties

When [AI](/ai) is switched on, a property can take its value from an instruction to the AI – such as a summary or a category from other properties. See [AI in databases](/ai-actions#ai-in-databases).

## Formulas

Choose the type **Formula** in the property dialog. The editor offers 58 functions with search and examples, suggestions while you type and a live preview on a record.

```
round(prop("Effort") * prop("Hourly rate"), 2)
```

```
if(prop("Done"), "✓", concat(format(dateBetween(prop("Due"), today(), "days")), " days"))
```

- References with `prop("Name")` stay valid when the property is renamed.
- Syntax errors show their position and prevent saving.
- Numeric results are available in filters, sorting, charts and column calculations.
- True and false results read **Yes** and **No**; the API, JSON and CSV keep `true` and `false`. {since=0.17.1}
- Date functions calculate in UTC unless a zone is given; `now()` and `today()` update every minute.
- If a date is empty, date functions return an empty result instead of `#ERROR`. In comparisons of numbers it counts as 0: `dateBetween(prop("Due"), today()) < 3` also matches records without a date unless `!empty(prop("Due")) &&` stands before it.
- Dates compare directly, and `and`, `or`, `not` also work as words: `prop("Due") < today() and not prop("Done")`. Days start at midnight UTC; an empty date never matches. {since=0.17.0}
- Formulas read **Created at** and **Edited at** as an instant in UTC (such as `2026-11-05T17:39:02Z`), e.g. `formatDate(prop("Created at"), "MM/DD", "America/New_York")`.
- Formulas do not run JavaScript; length and result are limited.

For a formula returning an address, such as `concat("https://shop.example/", prop("First name"), ".pdf")`, choose the **Format** **Link**: a click opens it in a new tab, on cards too. {since=0.14.1}

**As icon** (property dialog) shows URL properties and Link formulas as a small icon by file extension, the address in its tooltip; exports and the API keep it. {since=0.14.2}

### Function groups

| Group | Examples |
| --- | --- |
| Logic | `if`, `ifs`, `coalesce`, `and`, `or`, `not`, `empty` |
| Numbers | `sum`, `average`, `min`, `max`, `round`, `ceil`, `floor`, `abs`, `mod`, `pow`, `sqrt` |
| Text | `concat`, `length`, `contains`, `replace`, `replaceAll`, `trim`, `slice`, `lower`, `upper`, `format`, `toNumber` |
| Date | `now`, `today`, `parseDate`, `formatDate`, `dateAdd`, `dateSubtract`, `dateBetween`, `year`, `month`, `day`, `hour`, `timestamp` |
| Lists | `list`, `count`, `at`, `first`, `last`, `join`, `split`, `unique`, `sort`, `reverse` |

The formula editor shows the complete list.
