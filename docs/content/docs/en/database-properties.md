---
keywords: property, field, column, type, select, multi-select, rich text, colour, color, tags, tag property, tags in databases, workspace tags, global properties, shared properties, properties across databases
new: option-colours 2026-11-13
---

# Database properties

A database's property types at a glance, colours for select options, formatted text in fields and multi-selects with the workspace's tags.

## Properties

| Type | Content |
| --- | --- |
| Text | Formatted text: bold, italic, strikethrough, code, links, line breaks (see below) |
| Number | Numbers with a format: currency, percent, decimal places, thousands separators, own unit (kg, m …); typed with a decimal comma or point {since=0.16.0} |
| Date | With or without time and end date, time zone, personal reminders, recurrence |
| Select, multi-select | Options with a colour each ([see below](#option-colours)), e.g. for status or tags |
| Checkbox, checklist | Tick off; checklists with editable items {since=0.18.0} |
| URL, e-mail, phone | Clickable |
| Person | Members of the workspace; assigning someone notifies them |
| Files | Attachments and images right on the record |
| Relation, rollup | A link to records of another database and calculations over them |
| Formula | A value calculated from other properties |
| Button {since=0.18.0} | [Starts automations](/workflows#button-property-in-databases) |
| Created time/by, edited time/by | Maintained automatically |

Relations, rollups and formulas are described under [Properties, formulas and rollups](/properties-and-formulas).

### Several people {since=0.11.6}

Turn on **Several people** in a person property's settings when a record should have more than one person. You then pick members as chips. Tables, cards and the record show everyone; a board grouped by this property shows the record under each of its people. Filters such as "contains" and "is empty", CSV, the API and MCP work with the whole list. When a rule or workflow notifies "the people of the property" as it changes, only the people newly added hear about it. If you turn the setting off, Flowplan first tells you how many records have more than one person – each keeps its first.

### Properties in a record {since=0.11.6}

An opened record (side peek, full page, phone) shows each property as a compact row: the type's icon, the name and the value as text or chips; empty values say "Empty". Click or tap a value to open its editor – a small panel, or a sheet from the bottom on phones (keyboard: Tab to the value, Enter or Space). Escape or a click elsewhere closes it, and changes are saved. Select and multi-select open the option search, relations open search and the list of records, a date offers **Calendar**, **Remove date** and **+ Time**. Checkboxes, stars and checklists change with one tap; links (web, email, phone, files, linked records) open on click, the rest of the row edits. Computed values and properties you may not change are shown without an editor.

**Recurrence** appears below the first date, **Repeating task** only in databases with a done status or checkbox. Without a rule, both count as empty properties and hide with **Hide empty properties** until you show the empty properties. {since=0.11.6} Without a rule they get no row of their own: tap the record's first date and choose **+ Recurrence** or **+ Repeating task** in its menu. When several dates have a reminder, each names its date, e.g. “Reminder (Due)”.

### Collapsing properties in a record

Below a record's title, the **Properties** arrow folds the properties into one line: the two or three most relevant values as small chips (status first, then selects, dates and people) and “+4 properties”. A tap on the line opens it again.

- The choice applies to **all records of the database** and is stored in your account, **separately for phone and computer**: collapsing on the phone leaves everything visible on the computer.
- Without a choice of your own, properties are expanded on a computer; on a phone they are collapsed as soon as the record shows more than four properties. A record you have just created always opens expanded.
- Collapsing changes no values and no permissions and only applies to you. Printing and exports always show all properties – unless you turn them off in the [print options](/print-and-pdf#print-and-pdf).
- Ordinary pages have the same in the [bar with tags and properties](/page-tags#collapsing-the-bar).
- **Related pages** below the properties folds the same way; folded (the default), the line shows only the count, e.g. “Related pages · 3”. Flowplan remembers this choice per database in your account too. {since=0.11.6}

### Default values {since=0.11.1}

In a property's settings (click the column header), **Default value** sets what a new record gets when it has no value for the property.

- **Fixed values** for text, number, select (also status), multi-select, checkbox and date – such as “Open” as the status, or checked.
- **Dynamic:** **Today** for a date without time, **Now** for one with time; **Creator** for a person – whoever creates the record.
- **When:** only when a record is **created** and the value is missing or empty – in a table, board or any other view, through [forms](/forms) (also for hidden questions and those left empty; an anonymous answer has no creator), automations and [workflows](/workflows), quick capture, [inbound e-mail](/inbound-email), share links, MCP and the API. Values of a [record template](/templates#record-templates) come first. **Existing records never change** – not even when you set a new default.
- **Import:** CSV, Markdown and vCard imports fill only properties the file has no column for. If a column is empty in a row, the value stays empty – that is what the file says. Copies, restores, duplicates, repeating records and syncs with calendars, issue trackers or LDAP keep what they bring.
- Records created **offline** show their defaults right away; **Today** and **Now** count from their creation.
- When an option is renamed, the default follows; when it is deleted or the type changes, the default goes.
- **API and MCP:** `database.update` accepts and returns `defaultValue` per property: `{"kind": "value", "value": "Open"}`, `{"kind": "now"}` or `{"kind": "creator"}`.

### Required properties {since=0.11.3}

In a property's settings, switch on **Required – Cannot be empty**. It's available for text, number, date, select (status too), multi-select, URL, e-mail, phone, person, relation and files.

- **New records** get the property's [default value](#default-values); without one, a select gets its first option. This applies wherever records are created: in views, [forms](/forms), templates, automations, [workflows](/workflows), imports, through the API and offline. Other properties without a default stay empty and are marked **Value missing**.
- **Clearing is no longer possible** – not through the API, a bulk edit or by moving a card to a board's empty column either. A workflow step that would clear the value fails with this message.
- **Grouping:** grouped by a required property, the group without a value is gone. It shows up as **Value missing (required)** only while older records are still empty.
- **When you switch it on**, the settings show how many records have no value yet. They stay as they are until you fill them in.
- **In forms**, a required property is automatically a required question.

**Only in some records** {since=0.18.0}: **Only if …** below the switch takes conditions on other properties, combined with And, Or and groups as in [filters](/views). “Quantity” is then required only when Type is “Price”.

- A change that makes an empty property required is saved anyway; the property is marked **Value missing**.
- Forms ask it as required while the answers match.
- Conditions can't use computed properties such as formulas and rollups. If a property is deleted, its condition goes; without the last one, **Required** switches off.
- If you may not read a property a condition uses, the rule does not apply to you.

### Finding and creating options {since=0.11.1}

Click a select or multi-select cell in the table – or the value in a record or the feed – and the list of options opens with a search field.

- **Typing filters:** case and accents do not matter (“cafe” finds “Café”); options starting with what you typed come first. Arrow keys move, <kbd>Enter</kbd> picks, <kbd>Esc</kbd> closes without a change.
- **New option:** if what you typed does not exist yet, the list shows **Create “…”** – <kbd>Enter</kbd> or a tap adds the option and sets it on the record.
- **Multi-select:** the list stays open after each pick. <kbd>Esc</kbd> closes.
- **Deselecting:** what is chosen shows as chips above the search field. ✕ on a chip removes the value. <kbd>Backspace</kbd> in the empty search field removes the last one; <kbd>←</kbd> and <kbd>→</kbd> move between the chips, <kbd>Delete</kbd> removes the one you are on. It can be undone.
- **Who can create:** only people who may change the database's properties. Others who edit records (for example in a [linked database](/views#linked-databases)) only find existing options; readers change nothing.
- An option in another spelling (“done”, “Done”) is not created twice. Options have at most 100 characters.
- **From text:** {since=0.16.0} a text property turned into a select brings its values as options.

### Option colours

Every option can have its own colour, the same nine as [tags](/page-tags). It shows wherever the value appears: table, board, list, gallery, feed, groups, filters, record, forms (multi-selects) and published pages.

- **Changing it:** in the property's settings (click the column header), every option is a chip – click one to pick its colour. Faster: right-click a chip in the table or the header of a board column. **Undo** in the notice brings the old colour back.
- **New options** get the next free colour – whether you type them in the settings, add a board column, [create them while picking](#finding-and-creating-options) or they come in through an import, the API, a template or AI; “Done”, “In progress”, “High” and “Medium” stay green, blue, red and yellow. {since=0.13.2} A renamed option keeps its colour.
- **Order:** {since=0.14.3} drag an option's handle or press <kbd>Alt</kbd>+arrows; board columns and sorting follow.
- **Assign colours automatically** colours all options in turn, replacing the colours set so far. **Undo** or closing without saving discards it.
- **Existing databases:** options without a colour got one once – their [timeline](/timeline) colour if still free. {since=0.13.2}
- **Import:** Notion's HTML export brings the options' colours along (Notion's brown becomes orange, “default” grey), as does AFFiNE; CSV, Markdown, Jira and Trello get colours in turn. Records moved or copied to another database take their options' colours along. The CSV export has no colours.
- **API and MCP:** `database.update` accepts and returns `optionColors`, e.g. `{"Open": "blue"}`. Without `optionColors` the stored colours stay; `{}` removes them.
- A multi-select with the workspace's tags ([below](#multi-select-with-the-workspace-tags)) shows the tags' colours.

### Sections {since=0.18.0}

**Add section** below the options sorts them, e.g. into “To-do” and “Complete”. Drag options in or choose **Section** in their menu; removing one keeps its options. Pickers show the names as headings, and a [filter](/databases#filter-sort-group) takes a whole section, including options added later. A Notion status brings its groups along (connection). API: `optionSections`, in filters `@section:<id>`.

### Formatted text

Text properties – all except the title – can contain **bold**, *italic*, ~~strikethrough~~, `code`, links and line breaks. These are marks within the text only, no blocks: headings, lists, quotes or tables are not available there (that is what the record's own text is for). There is no underline.

- **Editing:** click the cell in the table, or the field in the record. When text is selected, a small bar with bold, italic, strikethrough, code and link appears above it.
- **Shortcuts:** ++⌘ B++ bold, ++⌘ I++ italic, ++⌘ ⇧ X++ strikethrough, ++⌘ E++ code, ++⌘ K++ links the selected text (without a selection ++⌘ K++ opens the quick search as everywhere). Links only go to `http`, `https` and `mailto`; `example.com` becomes `https://example.com`, an e-mail address a `mailto:` link. An empty field removes the link.
- **Line break:** ++⇧ Enter++. In a table cell <kbd>Enter</kbd> ends editing and saves, <kbd>Esc</kbd> discards it. In the record, in the feed and when editing through a share link, <kbd>Enter</kbd> also makes a line break; the value is saved when you leave the field.
- **Display:** formatted in table, board, gallery, list, feed, the record, published pages and embedded views. In table cells and on cards a line break shows as a space (the row stays one line), in the record and the feed as a break. Links open in a new tab; on cards that are links themselves they stay text.
- **As plain text** the value counts for search, filters (*contains* …), sorting, grouping, formulas (`prop("Note")` returns the text without formatting), copying to the clipboard, the CSV export, the apps' widgets and placeholders in templates and automations.
- **Pasting** from Word, Google Docs or web pages keeps bold, italic, strikethrough, code and links; headings become bold, paragraphs and list items line breaks, images and tables are left out.
- **Import and export:** CSV (including Notion exports), Jira and Trello, vCards, LDAP and form answers are plain text – asterisks and underscores stay as written. Tables from AFFiNE and tables from documents (**Turn into database**) keep their formatting. The Markdown export writes the formatting as Markdown, the CSV export plain text. Older content archives come in as plain text.
- **Existing values** from before this feature look as they did: `*asterisks*` keep their asterisks.
- **Changing the type:** as text, values stay as written; when text becomes another type, it counts without formatting. {since=0.17.1} People and relations become names (Flowplan asks first), and **Undo** brings back every value.
- **API and MCP:** the value is a string with inline Markdown: `**bold**`, `_italic_` (or `*italic*`), `~~strikethrough~~`, `` `code` ``, `[label](https://…)` and `\n` for a line break. A backslash keeps `` \ * _ ~ ` [ ] `` as characters – so send plain text escaped. Links with other schemes (such as `javascript:`) show only their label; `# ` or `- ` at the start stay text. The title is plain text.

### Multi-select with the workspace tags

Instead of its own list, a multi-select can have the **workspace's tags** as its options – the same tags pages carry. In the property's settings (click the column header), under **Options**, choose between **Custom list** and **Workspace tags**.

- The property offers the tags that apply in the database's space – those of the whole workspace and those of the space (see [scope](/page-tags#scope-workspace-or-space)) –, with their colours and in their order; a new tag from a record belongs to the database's space; cells, board columns and cards show the tag colours. In a record you pick with **+ Tag** as on pages: typing suggests matching tags, <kbd>Enter</kbd> takes one.
- A value that is not a tag yet creates the tag – as on pages, members with edit rights may do that. Readers, guests and read tokens only pick existing tags. On a board, **+ Group** creates a new tag for such a property.
- It stays a multi-select: filters, sorting, grouping, board columns, formulas, automations, import and export (Markdown, CSV, Git), API and MCP work as usual. The tag names are stored.
- **Renaming, merging and deleting** a tag (Settings → Tags & properties) changes every record with that tag as well: a renamed tag shows under its new name, merging turns the one tag into the other (without duplicates), a deleted tag disappears from the records. Filters and board columns of views follow; Flowplan first keeps a version of every database affected in its version history.
- Records with tags appear in the [tag view](/page-tags#tag-view) next to the pages and are found with `#tag` / `-#tag` in the search.
- **Switching** an existing multi-select to the tags: its options are matched to tags (ignoring case), missing tags are created; the records keep their values, now with the tag's exact name. **Back to “Custom list”**, the tags become its own options – the ones in use first, at most 100; the values stay. The options keep the tags' colours.
- Guests only see the tags used in the records shared with them as options and create none. Through share links a record only offers its own tags.
- In [encrypted spaces](/encrypted-spaces) the option does not exist (like tags on pages).

Nested tags such as `Health/Skin` also count for the tag above them when filtering with **is any of**, **contains all** and **is none of** ([Nested tags](/page-tags#nested-tags)). {since=0.14.2}

### Properties per database

A record's properties belong to its database – there are no global properties shared by several databases. ([Page properties](/page-tags#tags-and-properties) can apply workspace-wide, but only to pages.) Instead:

- **Workspace tags** in a multi-select (above): the same tags everywhere.
- **One database, several places:** a [linked database](/views#linked-databases) shows its records, filtered, on another page.
- **[Relations](/properties-and-formulas#relations) and [rollups](/properties-and-formulas#rollups)** connect databases.
- **The same properties again:** a [template](/templates#your-own-templates) or a duplicate.
