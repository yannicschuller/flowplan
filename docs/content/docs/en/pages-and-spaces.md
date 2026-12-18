---
keywords: page tree, sidebar, space, structure, lock page, trash, favorites, move, library, book, chapter
---

# Pages and spaces

Everything in Flowplan is a page in a tree. Spaces structure the tree, workspaces keep teams apart.

**More on this topic:** [Sub-spaces](/subspaces) · [Library: spaces as shelves of books](/library) · [Tags, properties and aliases](/page-tags) · [Links, mentions and the graph](/links-and-mentions)

## Structure

| Level | What it is |
| --- | --- |
| **Workspace** | A separate world with its own members, groups, templates and storage quota. Switch with the name at the top of the sidebar. |
| **Space** | A section in the sidebar, e.g. "Teamspace" or "Private". Open to all members or private. |
| **Page** | Document, database, whiteboard, journal or dashboard. Pages can have sub-pages at any depth. |

Which level for what: [Workspace, space or sub-page?](/workspaces-and-permissions#workspace-space-or-sub-page)

Sub-pages listed below a page or record: **Settings → Appearance & language → Sub-page list** {since=0.15.1} – **Only unlinked** (the default) skips those the text links, mentions or embeds; **Always show**; **Hide**.

## Page types

- **Document**: text made of blocks – headings, lists, tasks, tables, code, formulas, diagrams, embeds. See [Documents and the editor](/documents).
- **Database**: records with properties, shown as a table, board, calendar, timeline, gallery, list, feed, chart or form. See [Databases](/databases).
- **Whiteboard**: an infinite canvas with sticky notes, shapes, connectors, pen and frames. See [Whiteboards](/whiteboards).
- **Journal**: one page per day, open tasks move along. See [Journal](/journal).
- **Dashboard**: tiles with metrics, charts, database views, tasks due and notes. See [Dashboards](/dashboards).
- **Workflow**: a flow of trigger, logic and actions that runs in the background. Guests do not see workflow pages. See [Workflows](/workflows).

## Page actions

The `…` menu at the top right of every page is grouped in sections – **Appearance** (a submenu; on a phone a section of its own), **Edit**, **Share & export**, **View** and **Manage** – and offers: {since=0.11.3}

{{screenshot:page-menu-desktop}}

| Action | Effect |
| --- | --- |
| Change icon, change cover | The tabs **Emoji**, **Icons** (the icon library in ten colours) and **Image**, or **Remove icon** {since=0.12.4}; upload, choose or **Draw** a cover (**Edit drawing** reopens it {since=0.11.3}), position, [crop or rotate it](/media-and-files#images-files-and-embeds) {since=0.13.0}. |
| Full width | The content uses the whole window width – for everyone who opens the page. If you turned on [Show pages at full width](/offline-and-apps#light-and-dark) under **Settings → Appearance & language → Editor**, you see every page this way; the entry then says "Your setting". {since=0.9.6} |
| Change font | Default, serif or mono for this page. |
| Lock page | Protects against accidental changes until someone unlocks it ([details](/workspaces-and-permissions#locking-and-protecting-pages)). |
| Duplicate | A copy including sub-pages, databases and files; internal links point to the copies. |
| Move | Below another page, into another space or workspace. |
| Save as template | See [Templates](/templates). |
| Export, print / PDF | See [Import, export and versions](/import-export-versions). |
| Present | Show a document as full-screen slides, see [Present](/reading-and-presenting#present). |
| Open a page beside it … | Open a second page on the right in the [split view](/tabs-and-split-view#split-view). |
| Owner and review … | Who looks after the page and when it should be checked again, see [Owner and review date](/page-tags#owner-and-review-date). |
| Version history | Compare and restore earlier states. |
| Archive | See [Archive](/archive-and-upkeep#archiving-pages). |
| Move to trash | Removes the page with its sub-pages; restorable. |

Clicking a page's icon opens the picker for an emoji, an icon or your own picture; **Add cover** appears when the pointer is over the title (always on a phone). **Next to the title** under **Settings → Appearance & language → Page icon** puts the icon small beside the title instead of large above it, and **Add cover** in a narrow row above. The icon size (small, medium, large) applies above the title; beside it, it matches a title line.

**Removing old cover images**: a replaced or removed cover stays selectable under **Change cover → Existing image**. Images nothing in the workspace uses any more carry **Not used** and a **Remove** button: after a confirmation the image goes to the [trash](#trash) under **Deleted files** – as in [Media](/media-and-files#deleting-media), for whoever may edit the page. [Encrypted spaces](/encrypted-spaces) have no covers. {since=0.11.0}

**Pictures from the image library**: when the [image library](/configuration-integrations#image-library) is set up, **Change cover** has an **Image library** tab for pictures (or **Random** to match the title). {since=0.13.0} Providers: Openverse, Pixabay or Pexels; the attribution shows on the cover. {since=0.15.0}

**On a phone** a page's top bar holds only ☰ (sidebar), the title – fully readable, long titles wrap – and `⋯`. **Follow**, **Favourite** and **Share** head the `⋯` menu with their state, **Reading mode** below. The comments button shows in the bar only with open comments, with their count; otherwise **Comments** is in the menu. The saving cloud appears only offline, while changes are on their way, or after an error.

### Right-click in the sidebar

Right-clicking a page in the page tree or under favourites – a long press on a phone – opens its actions directly: **Open in new tab**, **Open in split view**, **Copy link**, **Add to favourites**, **Share**, **Add sub-page**, **Change icon**, **Duplicate**, **Move**, **Export**, **Lock page** and **Move to trash**. Actions with a dialog open the page first. If the page is part of a selection of several pages, the actions apply to all selected pages. {since=0.9.6}

### Filter pages

**Filter pages** above the page tree (always shown {since=0.15.1}) hides what does not match; parents of hits stay expanded. <kbd>Esc</kbd> clears the filter. Templates, media, tags, graph, trash, settings and help sit as a toolbar at the sidebar's bottom ([your choice](/settings#symbols-at-the-bottom-of-the-sidebar) {since=0.12.1}). On a phone **More**, the sidebar's last entry right below **Add space**, lists them {since=0.12.2}; **Keyboard shortcuts** stays on iPad and computer. Theme, **About Flowplan**, legal pages and **Sign out** are in the workspace menu.

## Arrange and move

- Reorder pages in the sidebar by drag and drop, or drag them onto another page to nest them. Dropped onto a record with sub-pages (below its database) or onto the sub-pages of an open record, the page becomes its [sub-page](/databases#sub-pages-of-a-record). On touch screens a handle picks something up after a short hold (about 0.3 seconds, with a vibration) – also for blocks, home page widgets and records, cards and columns in databases. On a phone pages move by the handle ⠿; <kbd>Esc</kbd> cancels. {since=0.12.1} In the app the phone ticks at each new target and on the drop; a widget held at the home page's top or bottom edge scrolls it. {since=0.12.4}
- **Select pages** (the tick icon on a space) or <kbd>⇧</kbd>-click marks pages (<kbd>Ctrl</kbd>/<kbd>⌘</kbd>-click then adds more). The selection bar offers **Move**, **Duplicate** and **Trash**; under `⋯` – or by right-clicking (long-pressing) a selected page – you also find **Lock pages** and **Unlock pages**, **Add to favourites** or **Remove from favourites**, and **Copy links**. If only part is locked or starred, both actions show with their count ("Lock 2 pages"). Pages you may not edit are skipped when locking (the message gives the number); sub-pages stay unlocked. {since=0.9.6}
- Dragging a page that is part of a selection takes every selected page along: onto a page or record they become its sub-pages, before or after it they line up there. Onto a database they become [records](/databases#move-a-page-into-a-database), after a dialog summing up what changes. With a database as the destination, **Move** asks: **As records** (the default) or **As sub-pages**. {since=0.13.3}
- Actions on a selection take up to **1000 pages at a time**, all or nothing; above that they are disabled. **Copy links** works for any number. {since=0.12.3}
- **Move** searches destinations and shows the five used last ([keys](/keyboard-shortcuts#move-page)). {since=0.13.3}
- **Moving** to another workspace takes sub-pages, database records and files along. Shares with groups or people who are not members there are dropped. Databases with relations to databases staying behind have to be detached first.
- **Moved to another space** (or workspace), pages keep the [tags and properties of the whole workspace](/page-tags#scope-workspace-or-space). If they (or their sub-pages and the records of their databases) carry tags or properties that apply **only in their current space**, a step **Bring tags and properties along** asks for each one:
  - **Map** to a tag or a property of the same type at the destination – the one with the same name is suggested if there is one,
  - **Copy to “destination”** – a tag or property of its own in the destination space, with all values (the default when there is nothing of the same name there; if the name is taken there, the copy gets the old space's name added, e.g. “Phase (Sales)”),
  - **Remove** – the values are lost then.

  Without this choice nothing moves – not by drag and drop, not when moving several pages, not through the API: values are never dropped silently. **Undo** brings the pages back and maps their tags to the ones of the same name in the old space again. The originals in the old space stay.

> [!NOTE]
> Pages keep their address when moved. Links to the page keep working as long as the reader has access in the new workspace.

## Favourites and "Linked from"

The star in the header (on a phone **Favourite** in the `⋯` menu) puts a page under your personal **Favourites** in the sidebar; a journal's **Add today to favourites** adds "<journal> – Today", which always opens the current day {since=0.11.6}. **Linked from** below a page lists what links to it.

## Manage spaces

{{screenshot:space-manager-desktop}}

Via `…` next to a space → **Edit space …** or **Settings → Spaces**:

- rename it, give it an emoji or an icon from the icon library {since=0.12.4} and one of nine colours, or an image of your own: **Upload image** next to **Choose icon** crops a PNG, JPEG, WebP or GIF to a small square; only people who can see the space receive it, and **Remove** goes back to the default folder icon,
- switch the visibility between open (all members) and private,
- **Who has access** (workspace owners): add, change or remove the permissions of [groups](/workspaces-and-permissions#groups) and people, {since=0.13.0}
- **Duplicate space**: an independent copy of all active pages, records and attachments; comments, versions and shares are not copied,
- **Git export** (only for the owner of the space, when the administration has switched it on): push the space into a Git repository daily or weekly, see [Git export of a space](/markdown-git-export#git-export-of-a-space),
- move it to the trash. The last active space stays until there is another one.

### Order of spaces

Workspace owners set the order of spaces in the sidebar, the same for every member:

- **Drag**: grab a space by its header (name and symbol) and drop it above or below another space. A blue line shows where it lands.
- **Keyboard and phone**: `…` next to the space → **Move up** or **Move down**. Screen readers announce the new position.
- **Settings → Spaces** lists the spaces in the same order, with arrows to move them.

Others see the new order within seconds; every list of spaces uses it.

- New spaces go to the end, a **duplicated** space right after its original.
- A space restored from the **trash** returns to its old place.
- A **restore archive** keeps its order; imported spaces go to the end.
- Spaces you cannot see keep their place; their names appear nowhere.

### Collapse and expand the sidebar

Clicking a space's name, **Favourites** or **Collections** folds or unfolds its list; the arrow in front of a page shows or hides its sub-pages. Pages with sub-pages start collapsed. On a phone **Favourites** and **Collections** start collapsed too. {since=0.12.1} The small arrow to the right of the navigation at the top (Search, Home, Inbox, My tasks …) folds it into one row of icons; their names show as tooltips. {since=0.11.4}

Flowplan remembers what you expanded and collapsed – in your account, per workspace, on all your devices: pages, spaces, favourites, collections and the year and month folders of journals. Others do not see your choice.

- **Open page:** opening a page expands its space and the pages above it to show it; nothing else collapses. This lasts for the visit only.
- **Expand all / Collapse all:** in a space's **…** menu.
- While filtering the page tree, everything with matches is open.
- Deleted pages and spaces drop out of what is remembered.

### Tabs in the sidebar {since=0.14.3}

At the top stay **Search** and **Ask AI**, below them the tabs. **Home**: rows as in Notion (**Inbox**, **My tasks**, **Library**, **New page**, where available), then favourites, collections, [chat](/chat) and the spaces with the filter; clicking the chosen Home tab opens the home page. **Meetings** (with calendar or [meetings](/scheduled-meetings) on): month, events, next meetings; a dot for one on now or soon. On phones the rows are chips, without Inbox. {since=0.15.1}

<kbd>Alt</kbd>+<kbd>1</kbd>/<kbd>2</kbd>/<kbd>3</kbd> (Mac: <kbd>⌥</kbd>) choose; phones: swipe. **+** after the tabs: **Blank tab** (named right away), Meetings or Chat, up to 12; from four on, tabs show only their icon. Right-click (long-press) a tab: **Rename**, **Change icon**, **Delete tab** with its rows, **Show everything stacked**. Drag or <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd> reorders, on all your devices. {since=0.15.1}

Point at a row (phones: long-press): ⠿ drags it, the sliders open its menu, × removes it. The menu (also right-click) has **Show** 3, 5, 10 or all for lists, **Move up**/**Move down** (<kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd>) and **Move to tab**. **Add shortcut**: a place or a page; **Add section**: favourites, Recents, collections, all, private or shared spaces, one space, a database view, Upcoming (meetings, events), chat; on Meetings below the calendar. {since=0.15.1}

### Focus a branch in the sidebar {since=0.9.8}

With many nested pages the tree gets long. Right-click a page with sub-pages (a long press on a phone) → **Focus in sidebar**, or `⋯` on the open page → **Focus in sidebar**: the page tree then shows only this page and its sub-pages, the page itself at the top and always expanded.

- Above the tree, **←** goes up one level, and the path shows where you are: a click on a page above focuses it, a click on the space shows the whole tree. **×** (or <kbd>Esc</kbd> in the tree) ends the focus.
- Opening a page outside the branch – via search, a link or back/forward – shows the whole tree again, with a short note and **Focus again**.
- Flowplan remembers the focus per workspace on this device, also after reloading. Drag and drop works within the branch.
- Browsing one place: the [document list](/tabs-and-split-view#document-list). {since=0.14.1}

## Trash

Deleted pages and spaces end up in the **Trash** at the bottom of the sidebar, deleted [database records](/databases) below them under **Deleted records**. Files deleted from [Media](/media-and-files#deleting-media) are listed under **Deleted files**. There they can be restored or deleted permanently. Publications, share links and forms are switched off when deleting and are not switched on again automatically when restoring.

- **Restore** brings a page back with the sub-pages that were deleted together with it. Sub-pages that were already in the trash before stay there – with their own retention period.
- **Delete permanently** next to a page deletes it together with its sub-pages in the trash. The dialog names the page and how many sub-pages go with it. You need the same right as for deleting it: editing the page. Sub-pages you may not edit stay in the trash on their own.
- **Empty trash** deletes everything in the trash you may delete: pages you may edit, spaces you manage and deleted records you may edit. The dialog shows the counts first. Pages from other people's private spaces and pages you can only read are left untouched.
- Deleted permanently are the page with its content, versions, comments and inline comments, for databases the properties, views and records, plus uploaded files, favorites, publications, share links, notifications and search results. Links from other pages then point to a deleted page. This cannot be undone; a [backup](/storage-and-backups) is the only way back.
- After **30 days** in the trash everything is deleted permanently by itself – pages, spaces, records, files and [templates](/templates#your-own-templates). The line at the top names the period, and every page shows how many days it has left. Admins change the period under [Limits & retention](/administration#limits-retention) (0 = never automatically).

Right after deleting, Flowplan shows a notice at the bottom such as “‘Notes’ moved to the trash” with **Undo** – for about six seconds, longer while the pointer or the focus rests on it. **Undo** or ++⌘ Z++ (outside text fields) brings the page back with its sub-pages and opens it again. The same goes for moving pages in the page tree and for several pages at once.
