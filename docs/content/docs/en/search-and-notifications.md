---
keywords: search, quick search, cmd k, filter, collection, saved search, commands, search a database, column
new: order-path-and-recently-viewed 2026-11-13
---

# Quick search and collections

The quick search finds content right down into file attachments. The inbox and push notifications tell you when someone needs you.

**More on this topic:** [Inbox and notifications](/notifications)

## Quick search

++⌘ K++ (Windows/Linux ++Ctrl K++) or the search field at the top of the sidebar. {since=0.16.0}

It searches:

- page titles and [aliases](/page-tags#aliases) as well as document text,
- [tags and property values](/page-tags#tags-and-properties) of pages,
- database records and their content,
- comments,
- file names,
- the text of PDF attachments (up to 50 MB, the first 100,000 characters),
- scanned PDFs and images with text recognition (German and English, French or Chinese (Simplified) on request via `FLOWPLAN_OCR_LANGS`),
- Word, Excel, PowerPoint and OpenDocument files, {since=0.12.4} Apple Numbers files.

A row under the search field narrows the hits: **Title only**, **Created by** (a person), **In** (a page and everything below it) and **+ Filter** for **Type**, **Date** (last edited) and **Space**. A filter with a value shows as a blue chip, and the funnel at the top right hides the row. <kbd>Esc</kbd> closes an open list first, then the search. A person, page or date alone, without words, lists the matching pages. {since=0.15.1} [Journal days](/journal#days-in-lists-search-graph-and-export) come after all other hits; **Without journal days** (sliders icon at the bottom right) leaves them out completely and stays on for the next search. File text is indexed in the background and can be found after a few seconds. The search only shows what you may read. <kbd>Enter</kbd> opens the first hit.

**Nothing found?** If only a filter hides the hits, the quick search says how many there are without it; a click on that drops type, space and **Without journal days**. **Create page “…”** makes a page with the name you searched for and opens it: in the space of the open page, otherwise in the first team space you may write in. {since=0.17.0}

**On a phone** the search fills the screen, with the pages you opened last before you type. Space, order, tag, **Without journal days**, **Ask AI** and **Save as collection** are behind the **Search options** icon next to the search field. {since=0.17.0}

Aliases of pages and records weigh as much as the title. When the search only matches an alias, the hit shows the real title with the alias in grey, e.g. "Chauffage · PAC". The same applies in the @ mention dialog.

### Order, path and recently viewed

Hits whose title is exactly your search come first, then titles that start with it (or have a word that does), then other title hits, and hits only in the text last. Within these, pages and records **you** open often and recently move up; pages you edited lately and your favourites count a little too. Each hit shows, in grey under its title, its path (space / … / parent page, for records including the database), who created it and when it was last edited; the words you searched for are blue. Above the list stand **Search results (N)** (50+ when there are more) and the order: **Best matches**, **Last edited** or **Recently created**. With a question typed, **Ask AI** is the first row. {since=0.15.1}

With nothing typed, the quick search lists the pages and records you opened last (up to 20, newest first), grouped by age: Today, Yesterday, Past 7 days, Earlier.

For this, Flowplan keeps the times of your last ten visits per page and record (to the minute). This history is yours alone: it only affects your own search and nobody else sees it, not even administrators in the app. Visits older than 180 days are deleted, and at most 500 pages and records per person are kept; the history goes when you leave a workspace and when your account is deleted. Access through API tokens does not count.

### Filter by tags and properties

These words act as filters in the search:

| Input | Finds |
| --- | --- |
| `#customer` | pages with the tag “customer” (case does not matter) and database records carrying it in a multi-select with the workspace's tags; tags with spaces as `#"New idea"` |
| `-#internal` | leaves out pages and records with the tag |
| `Status:Open` | property “Status” with the value “Open” (select and multi-select: exactly this option; text, URL, email, phone: contains) |
| `Budget:>1000`, `Budget:<=50`, `Budget:10..20` | compare numbers |
| `Due:2026-12`, `Due:>2026-11-01`, `Due:2026-11-01..2026-11-30` | dates: day, month or year; after, between (also `<`, `>=`, `<=`) |
| `Billed:yes` / `Billed:no` | checkbox |
| `Owner:Emil`, `Owner:me` | person by name; `me` is you |
| `Status:*` / `Status:-` | property set / empty |

Names with spaces go in quotes: `"Next step":Offer`. Several filters apply together; the remaining text is searched as usual. Filters without text list all matching pages, most recently changed first. Records count with their own tags and those of their database page. Words that name no tag and no property (like `#123`) stay ordinary search words.

Tags and properties can [apply in one space only](/page-tags#scope-workspace-or-space), and two spaces may have ones of the same name. `#Urgent` is a name: it finds the pages with any tag of that name you may see – in each space the one that applies there. The **Tag …** field next to **+ Filter** shows, with a space chosen, only its tags and the workspace's; for all spaces all of them with the space's name as a hint. The [tag view](/page-tags#tag-view), in contrast, shows exactly one tag (same-named ones of other spaces on request).

A tag with `/` is a path and also counts as the tags above it: `#Health` also finds pages and records with `Health/Skin/Eczema`, `-#Health` leaves them out – see [Nested tags](/page-tags#nested-tags). {since=0.14.2}

Recognised filters appear as chips under the search field; ✕ removes one. The **Tag …** field next to **+ Filter** adds a tag filter: type a few letters and the list shows only the matching tags – case and accents do not matter, tags that start with them come first. <kbd>↑</kbd> and <kbd>↓</kbd> choose, <kbd>Enter</kbd> or <kbd>Tab</kbd> take the tag, <kbd>Esc</kbd> closes the list. {since=0.10.0} The search field itself suggests tags the same way as soon as you type `#` and a letter: <kbd>Enter</kbd> or <kbd>Tab</kbd> replace what you typed with the tag, in quotes for names with spaces; without suggestions the arrow keys move through the matches as usual. Command mode (`>`) shows no suggestions. {since=0.10.0} Collections keep the filters. Tag names and values are also ordinary words of the page: “customer” also finds pages tagged “customer”.

### Combine: AND, OR, NOT

Conditions combine freely, in the search and in [collections](#collections):

| Input | Meaning |
| --- | --- |
| `#customer #open` | both (AND; you may write `AND` between them) |
| `#open OR #waiting`, `#open \| #waiting` | either |
| `-#internal`, `NOT #internal`, `-draft` | without; `-` or `NOT` works before any condition and before parentheses |
| `(#open OR #waiting) -#internal` | parentheses group |
| `created_by:Anna`, `creator:me` | created by (a name, or `me` for you) |
| `updated_by:Emil`, `editor:me` | last changed by |
| `created:-7d`, `updated:this-week` | created or changed in the last 7 days, this week |
| `created:2026-03`, `updated:>2026-01-01`, `created:2026-01-01..2026-01-31` | year, month or day; after (`>`, `>=`), before (`<`, `<=`), a range |
| `type:document`, `type:database\|whiteboard`, `type:record` | only documents, databases, whiteboards or database records (also `notebook`, `journal`) |
| `in:"Team Marketing"` | only in this space |
| `title:offer` | only the title contains the word |

**Relative dates:** `-7d`, `-2w`, `-3m` and `-1y` mean the last 7 days, 2 weeks, 3 months or a year, including today. You can also use `today`, `yesterday`, `this-week`, `last-week`, `this-month`, `last-month`, `this-year` and `last-year`. Weeks start on Monday. "Today" is the day in your time zone. These also work for date properties: `Due:this-week`.

**Precedence:** `NOT`/`-` binds tightest, then AND, then OR. So `#A #B OR #C` means `(#A #B) OR #C`. Use parentheses when in doubt. `OR`, `AND` and `NOT` only count in capitals. A lower-case "or" stays a search word.

**Words:** {since=0.16.1} Several words must all appear, in any order: `open invoice` also finds “Invoice from March, still open”. If they stand next to each other exactly like that, the hit ranks higher. In quotes (`"open invoice"`) you search for the exact phrase only. This also applies to collections, the API and MCP.

**Keys:** `created_by`, `creator`, `updated_by`, `editor`, `created`, `updated`, `type`, `in` and `title` are English and ignore case. If a property has the same name, put its name in quotes: `"Type":Book`. For database records, `Property:value` first checks the record's own property of that name (e.g. `Priority:High`), then the database page's.

Searches that use the new conditions list the matching pages and records without a text snippet, most recently changed first. The server does not search end-to-end encrypted spaces.

### Commands

The same quick search also runs commands: if the input starts with `>`, only commands appear, such as `> new database`, `> tasks`, `> dark` or `> focus`; <kbd>Enter</kbd> runs the first one. Matching commands also appear above the search hits without `>`. With a page open there are page commands as well: favourite, follow, comments, export, print/PDF, version history, share and focus mode.

### Collections

A **collection** is a saved search with its own place in the sidebar. Each time you open it, Flowplan searches again. New and changed pages and records that match appear by themselves.

- **Create:** In the quick search, choose **Save as collection** (the search's kind and space become `type:` and `in:`), or run `> New collection`. {since=0.17.0} Once there is one, also **+** next to **Collections** in the sidebar; without a collection, that section is not shown.
- **What should it contain?** The name and emoji sit in one row at the top. Below, you pick the most common conditions with a click: **Tag**, **Space**, **Type**, **Last changed** (today, last 7 or 30 days, this week, this month, this year) and **Created by**. Each becomes a chip such as “Tag is Project” or “Changed in the last 7 days”; ✕ removes it again. All chips must apply. Without a condition the collection would show everything you can read, so it saves only with at least one. Next to **Save** you see right away how many pages and records match. {since=0.14.0}
- **Advanced:** Everything else is under **Advanced**. A collection that already needs more than the chips can show opens right there, and its query stays as it is. {since=0.14.0} Under **Filters**, build the query. Groups require **all conditions (AND)** or **any condition (OR)**. You can exclude any condition or group (NOT). The conditions are tag, created by, last edited by, property (by type: select, multi-select, text, number, date, checkbox, person), created and updated (relative or fixed), type, space, title contains and text contains. **Text** shows the same query in the search language. Both views stay in step: what you change in the text shows up in the filters again. If a text cannot be shown as filters (for example because of a missing parenthesis), the editor stays in text mode and says so.
- **Results:** As a **list** or a **table** with title, type, space, tags, updated and created by. Most recently changed come first; select a column heading to sort the matches loaded so far. You see 500 matches at first. If more match, the end shows “500 of N matches” and **Load more** – each click appends the next 500 until all are there. When something changes in the workspace meanwhile, every match you have loaded stays. {since=0.9.6}
- **Manage:** The **…** menu next to a collection has Edit (name, emoji, filters, sharing), Duplicate, Move up/Move down and Delete. You can also drag collections into order; the order is yours alone. After you delete a collection, **Undo** brings it back.
- **Sharing:** New collections are private. With **Share with the workspace**, all members see it under **Shared**; guests do not. Only you and the workspace's owners can change or delete it. Only you can share it or stop sharing it. Others can choose **Duplicate as my collection**.
- **Permissions:** In a collection, each person sees only what they may read themselves. This also applies to shared collections: no private spaces, no private records of others, no hidden properties, no journals behind a PIN, nothing from the trash. End-to-end encrypted spaces are left out, and the collection says so.
- **Limits:** 100 collections per person and workspace, 100 shared ones per workspace.

Saved searches from earlier versions became private collections when you updated. Searches for comments or files keep their words, but not the kind.

## Search in a database {since=0.15.0}

The search field in a database's toolbar (**Search** on a phone) filters the view as you type, across all records – including those not loaded yet while scrolling. The count and the column calculations count the matches.

- **Pick a column:** In front of the field is **All columns**; pick one there, such as **Order number**. Flowplan then searches only its text (for people and relations their names as well). The choice stays for the next search.
- **Clear:** <kbd>Esc</kbd> clears the field and keeps it open, a second <kbd>Esc</kbd> closes it. The ✕ clears it with one click.
- **Shortcut:** ++⌘ F++ (Windows/Linux ++Ctrl F++) jumps into the search field of an open database; inside the field, ++⌘ F++ finds on the page again.
- **Include in search:** Switch it off in a property's settings. The search across all columns and the quick search then skip the property; as the one column it can still be searched.

Large databases are searched through an index of their cells: a search in 65,000 records takes milliseconds on the server instead of seconds. Formulas that read only their own record are stored computed in it; rollups, progress and formulas with `today()` or `now()` are computed on every search – if such a column does not matter for searching, switch **Include in search** off. End-to-end encrypted databases never go into the index.

## Browse all pages {since=0.15.1}

**All pages** (`/#browse`) lists every page you may read as a table with **Page name**, **Created by** and **Updated** – also in workspaces with tens of thousands of pages, because Flowplan only ever loads one level, 50 entries at a time.

- **All:** Each space is a group with its top pages. **Load more** fetches the next 50. The arrow in front of a page opens its sub-pages; a database first shows the records that have pages below them. At the top you pick a space (`/#browse/all/<space>`) and the order: **As in the sidebar**, **Title** or **Last changed**.
- **Recent** (`/#browse/recents`) and **Favourites** (`/#browse/favorites`): the pages you opened last and your favourites, up to 100 each.
- **Open:** A click on a row opens the page. With the keyboard: ++↑++ and ++↓++ move between rows, ++→++ opens a row, ++←++ closes it or jumps to the row above it, ++Enter++ opens the page.
- **From the sidebar:** favourites, Recents and every space list as many entries as their [**Show**](/pages-and-spaces#tabs-in-the-sidebar) says, a space its top pages (sub-pages unfold in full). **View all** below opens this view on that tab or space. The open page, favourite records and journals' **Today** links stay listed, and the filter shows every match. Other lists unfold in place with **N more**. {since=0.15.1}

Pages in end-to-end encrypted spaces show their title only once the space is unlocked; until then a lock stands next to it. The [library](/library) is a view of its own and stays as it is.
