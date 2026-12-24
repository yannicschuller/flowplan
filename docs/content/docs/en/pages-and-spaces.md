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

Sub-pages listed below a page or record: **Settings → Appearance & language → Sub-page list** {since=0.16.0} – **Only unlinked** (the default) skips those the text links, mentions or embeds; **Always show**; **Hide**.

## Page types

- **Document**: text made of blocks – headings, lists, tasks, tables, code, formulas, diagrams, embeds. See [Documents and the editor](/documents).
- **Database**: records with properties, shown as a table, board, calendar, timeline, gallery, list, feed, chart or form. See [Databases](/databases).
- **Whiteboard**: an infinite canvas with sticky notes, shapes, connectors, pen and frames. See [Whiteboards](/whiteboards).
- **Journal**: one page per day, open tasks move along. See [Journal](/journal).
- **Dashboard**: tiles with metrics, charts, database views, tasks due and notes. See [Dashboards](/dashboards).
- **Workflow**: a flow of trigger, logic and actions that runs in the background. Guests do not see workflow pages. See [Workflows](/workflows).
- **Folder**: files and subfolders in the page tree. See [Folders](/folders). {since=0.17.0}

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

Clicking a page's icon opens the picker for an emoji, an icon or your own picture; **Add icon**, **Add cover** and **Add comment** appear when the pointer is over the title (always on a phone). **Next to the title** under **Settings → Appearance & language → Page icon** puts the icon small beside the title instead of large above it, and **Add cover** in a narrow row above. The icon size (small, medium, large) applies above the title; beside it, it matches a title line.

**Removing old cover images**: a replaced or removed cover stays selectable under **Change cover → Existing image**. Images nothing in the workspace uses any more carry **Not used** and a **Remove** button: after a confirmation the image goes to the [trash](#trash) under **Deleted files** – as in [Media](/media-and-files#deleting-media), for whoever may edit the page. [Encrypted spaces](/encrypted-spaces) have no covers. {since=0.11.0}

**Pictures from the image library**: when the [image library](/configuration-integrations#image-library) is set up, **Change cover** has an **Image library** tab for pictures (or **Random** to match the title). {since=0.13.0} Providers: Openverse, Pixabay or Pexels; the attribution shows on the cover. {since=0.15.0}

**On a phone** a page's top bar holds only ☰ (sidebar), the title (long ones wrap) and `⋯`. **Follow**, **Favourite** and **Share** head the `⋯` menu with their state, **Reading mode** below. The comments button shows in the bar only with open comments, with their count; otherwise **Comments** is in the menu. The saving cloud appears only offline, with pending changes or after an error.

### Right-click in the sidebar

Right-clicking a page in the page tree or under favourites – a long press on a phone – opens its actions directly, grouped: **Add to favourites**; **Copy link**, **Duplicate**, **Add sub-page**, **Move**, **Move to trash**; **Open in new tab**, **Open in split view**, **More** (**Share**, **Change icon**, **Export**, **Lock page**, **Archive**) and, last, when the page was edited. The **+** on a page or space makes an untitled page at once; <kbd>Alt</kbd>-click asks for the kind first. If the page is part of a selection, the actions apply to all selected pages. {since=0.9.6}

### Filter pages

**Filter pages** above the page tree (in a space's **…** menu; folded while the field is empty {since=0.16.0}) hides what does not match; parents of hits stay expanded; <kbd>Esc</kbd> clears it. Templates, media, tags, graph, trash, settings and help sit at the sidebar's bottom ([your choice](/settings#symbols-at-the-bottom-of-the-sidebar) {since=0.12.1}). On a phone **More**, the sidebar's last entry, lists them {since=0.12.2}; **Keyboard shortcuts** stays on iPad and computer. Theme, legal pages and **Sign out** are in the workspace menu.

## Arrange and move

- Reorder pages in the sidebar by drag and drop, or drag them onto another page to nest them. Dropped onto a record with sub-pages or onto an open record's sub-pages, the page becomes its [sub-page](/databases#sub-pages-of-a-record). On touch screens a handle picks something up after a short hold (about 0.3 seconds, with a vibration). On a phone pages move by the handle ⠿; <kbd>Esc</kbd> cancels. {since=0.12.1} On phones and tablets the handle and the **+** appear after a long press on the page. {since=0.16.1} In the app the phone ticks at each new target and on the drop. {since=0.12.4}
- Dropped onto the name of a space or sub-space, a page goes to its end, even when it is empty. {since=0.16.1}
- **Select pages** (in the space's **…** menu) or <kbd>⇧</kbd>-click marks pages (<kbd>Ctrl</kbd>/<kbd>⌘</kbd>-click then adds more). The selection bar offers **Move**, **Duplicate** and **Trash**; under `⋯` – or by right-clicking (long-pressing) a selected page – you also find **Lock pages** and **Unlock pages**, **Add to favourites** or **Remove from favourites**, and **Copy links**. If only part is locked or starred, both actions show with their count. Pages you may not edit are skipped when locking; sub-pages stay unlocked. {since=0.9.6} Without a selection, <kbd>⇧</kbd>-click marks everything from the open page on, within a space. {since=0.16.1}
- Dragging a page that is part of a selection takes every selected page along: onto a page or record they become its sub-pages, before or after it they line up there. Onto a database they become [records](/databases#move-a-page-into-a-database), after a dialog summing up what changes. With a database as the destination, **Move** asks: **As records** (the default) or **As sub-pages**. {since=0.13.3}
- Actions on a selection take up to **1000 pages at a time**, all or nothing; above that they are disabled. **Copy links** works for any number. {since=0.12.3}
- **Move** searches destinations and shows the five used last ([keys](/keyboard-shortcuts#move-page)). {since=0.13.3}
- **Moving** to another workspace takes sub-pages, database records and files along. Shares with groups or people who are not members there are dropped. Databases with relations to databases staying behind have to be detached first.
- **Moved to another space** (or workspace), pages keep the [tags and properties of the whole workspace](/page-tags#scope-workspace-or-space). If they (or their sub-pages and the records of their databases) carry tags or properties that apply **only in their current space**, a step **Bring tags and properties along** asks for each one:
  - **Map** to a tag or a property of the same type at the destination – the one with the same name is suggested if there is one,
  - **Copy to “destination”** – a tag or property of its own in the destination space, with all values (the default when there is nothing of the same name there; if the name is taken there, the copy gets the old space's name added, e.g. “Phase (Sales)”),
  - **Remove** – the values are lost then.

  Without this choice nothing moves – not by drag and drop, not when moving several pages, not through the API: values are never dropped silently. **Undo** brings the pages back with their tags. The originals in the old space stay.

> [!NOTE]
> Moved pages keep their address: links work as long as the reader has access in the new workspace.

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

Workspace owners set the order of spaces in the sidebar, same for all members:

- **Drag**: grab a space by its header (name and symbol) and drop it above or below another space. A blue line shows where it lands.
- **Keyboard and phone**: `…` next to the space → **Move up** or **Move down**. Screen readers announce the new position.
- **Settings → Spaces** lists the spaces in the same order, with arrows to move them.

Others see it within seconds; every list of spaces uses it.

- New spaces go to the end, a **duplicated** space right after its original.
- A space restored from the **trash** returns to its old place.
- A **restore archive** keeps its order; imported spaces go to the end.
- Spaces you cannot see keep their place; their names appear nowhere.

### Collapse and expand the sidebar

Clicking a space's name, **Favourites** or **Collections** folds or unfolds its list; the arrow in front of a page shows or hides its sub-pages. Pages with sub-pages start collapsed, on a phone **Favourites** and **Collections** too. {since=0.12.1} The small arrow to the right of the navigation at the top folds it into one row of icons. {since=0.11.4}

Flowplan remembers what you expanded and collapsed – in your account, per workspace, on all your devices: pages, spaces, favourites, collections and the year and month folders of journals. Others do not see your choice.

- **Open page:** opening a page expands its space and the pages above it to show it; nothing else collapses. This lasts for the visit only.
- **Expand all / Collapse all:** in a space's **…** menu.
- While filtering the page tree, everything with matches is open.
- Deleted pages and spaces drop out of what is remembered.

### Tabs in the sidebar {since=0.14.3}

At the top, a button closes the sidebar on the left; **Inbox** (with its count) and **New page** sit on the right; below are **Search or ask** and **Ask AI**, then tabs. **Home**: **My tasks**, **Library**, **New page** (where available; creates an untitled page at once, <kbd>Shift</kbd>-click chooses kind, space and template), favourites, collections, [chat](/chat), spaces with filter; clicking the active Home tab opens Home. **Meetings** (with calendar or [meetings](/scheduled-meetings) on): month, events, next meetings; a dot when live or soon. Phones: rows as chips, Inbox at the bottom of the sidebar. {since=0.15.1}

<kbd>Alt</kbd>+<kbd>1</kbd>/<kbd>2</kbd>/<kbd>3</kbd> (Mac: <kbd>⌥</kbd>) choose; phones: swipe. **+** after the tabs: **Blank tab**, Meetings or Chat, up to 12; from four, icons only. Tab right-click (long-press): **Rename**, **Change icon**, **Delete tab** with its rows, **Reset tab**, **Hide tab names**, **Show everything stacked**, **Customize sidebar**. Drag or <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd> reorders, on all your devices. Section menu (**…** on the heading, or right-click): favourites **Sort**, **Show** 3, 5, 10 or all, **Move up**/**Move down** (<kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd>), **Move to tab** (also **New tab**), **Remove section**, **Customize sidebar** (also at the bottom): one row per section with ⠿, settings and ×, **Done** ends. There **Add shortcut** (a place or page) and **Add section** (favourites, Recents, collections, spaces, a database view, Upcoming, chat) each open a popover at the row. {since=0.15.1}

### Focus a branch in the sidebar {since=0.9.8}

With many nested pages the tree gets long. Right-click a page with sub-pages (a long press on a phone) → **Focus in sidebar**, or `⋯` on the open page → **Focus in sidebar**: the page tree then shows only this page and its sub-pages, the page itself at the top and always expanded.

- Above the tree, **←** goes up one level, and the path shows where you are: a click on a page above focuses it, a click on the space shows the whole tree. **×** (or <kbd>Esc</kbd> in the tree) ends the focus.
- Opening a page outside the branch – via search, a link or back/forward – shows the whole tree again, with a short note and **Focus again**.
- Flowplan remembers the focus per workspace on this device, also after reloading. Drag and drop works within the branch.
- Browsing one place: the [document list](/tabs-and-split-view#document-list). {since=0.14.1}

## Trash

**Trash** in the toolbar at the sidebar's bottom opens a popover {since=0.15.1}: search the deleted pages, then use the icons on a row to restore a page or delete it permanently. **Open all** (on a phone **More → Trash**) shows the full page with deleted spaces, [database records](/databases) under **Deleted records** and files from [Media](/media-and-files#deleting-media) under **Deleted files**. Publications, share links and forms are switched off when deleting and stay off when restoring.

- **Restore** brings a page back with the sub-pages that were deleted together with it. Sub-pages that were already in the trash before stay there – with their own retention period.
- **Delete permanently** deletes a page together with its sub-pages in the trash; the dialog says how many go with it. You need the right to edit the page. Sub-pages you may not edit stay in the trash on their own.
- **Empty trash** (full page) deletes everything you may delete: pages and records you may edit, spaces you manage. The dialog shows the counts first. Other people's private pages and pages you can only read stay.
- Deleted permanently are the page with its content, versions, comments and inline comments, for databases the properties, views and records, plus uploaded files, favorites, publications, share links, notifications and search results. Links from other pages then point to a deleted page. Only a [backup](/storage-and-backups) brings it back.
- After **30 days** in the trash everything is deleted permanently by itself – pages, spaces, records, files and [templates](/templates#your-own-templates). The trash names the period; the full page shows the days left per item. Admins change the period under [Limits & retention](/administration#limits-retention) (0 = never automatically).

Right after deleting, a notice such as “‘Notes’ moved to the trash” with **Undo** shows for about six seconds, longer while the pointer or focus rests on it. **Undo** or ++⌘ Z++ (outside text fields) brings the page back with its sub-pages and opens it again. The same goes for moving pages in the page tree and for several pages at once.
