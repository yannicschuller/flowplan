---
keywords: page tree, sidebar, space, structure, lock page, read-only, trash, favorites, move, library, book, chapter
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

The `…` menu at the top right of every page starts like the page tree's own menu (right click, long press): favourite, share, rename, move, duplicate, export {since=0.17.0}. Below come **Appearance** (a submenu), **Edit**, **Share & export**, **View** and **Manage**, {since=0.11.3} on a phone behind **Appearance …** and **More …** {since=0.17.0}:

{{screenshot:page-menu-desktop}}

| Action | Effect |
| --- | --- |
| Change icon, change cover | **Emoji**, **Icons** (in ten colours), **Image** or **Remove icon** {since=0.12.4}; upload, choose or **Draw** a cover (**Edit drawing** reopens it {since=0.11.3}), position, [crop or rotate it](/media-and-files#images-files-and-embeds) {since=0.13.0}. |
| Full width | The content uses the whole window width, for everyone. With [Show pages at full width](/offline-and-apps#light-and-dark) under **Settings → Appearance & language → Editor** you see every page this way; it then says "Your setting". {since=0.9.6} |
| Change font | Default, serif or mono for this page. |
| Read-only | No accidental changes until someone switches it off ([details](/workspaces-and-permissions#locking-and-protecting-pages)). |
| Duplicate | A copy with sub-pages, [databases](/templates#duplicate-a-database) and files; internal links point to the copies. |
| Move | Below another page, into another space or workspace. |
| Save as template | See [Templates](/templates). |
| Export, print / PDF | See [Import, export and versions](/import-export-versions). |
| Present | Full-screen slides, see [Present](/reading-and-presenting#present). |
| Open a page beside it … | A second page in the [split view](/tabs-and-split-view#split-view). |
| Owner and review … | Who looks after the page and when to check it, see [Owner and review date](/page-tags#owner-and-review-date). |
| Version history | Compare and restore earlier states. |
| Archive | See [Archive](/archive-and-upkeep#archiving-pages). |
| Move to trash | Removes the page with its sub-pages; restorable. |

Clicking a page's icon opens the picker for an emoji, an icon or your own picture; **Add cover** appears when the pointer is over the title (always on a phone). **Next to the title** under **Settings → Appearance & language → Page icon** puts the icon small beside the title instead of large above it, and **Add cover** in a narrow row above. The icon size (small, medium, large) applies above the title; beside it, it matches a title line.

**Removing old cover images**: a replaced or removed cover stays selectable under **Change cover → Existing image**. Images nothing in the workspace uses any more carry **Not used** and a **Move to trash** button: the image goes to the [trash](#trash) under **Deleted files**, **Undo** brings it back – as in [Media](/media-and-files#deleting-media), for whoever may edit the page. [Encrypted spaces](/encrypted-spaces) have no covers. {since=0.11.0}

**Pictures from the image library**: when the [image library](/configuration-integrations#image-library) is set up, **Change cover** has an **Image library** tab for pictures (or **Random** to match the title). {since=0.13.0} Providers: Openverse, Pixabay or Pexels; the attribution shows on the cover. {since=0.15.0}

**On a phone** a page's top bar holds only ☰ (sidebar), the title (long ones wrap) and `⋯`. **Follow**, **Favourite** and **Share** head the `⋯` menu with their state, **Reading mode** below. The comments button shows in the bar only with open comments, with their count; otherwise **Comments** is in the menu. The saving cloud appears only offline, with pending changes or after an error.

### Right-click in the sidebar

Right-clicking a page in the page tree or under favourites (a long press on a phone) opens its actions directly: **Open in new tab**, **Open in split view**, **Copy link**, **Add to favourites**, **Share**, **Add sub-page**, **Change icon**, **Duplicate**, **Move**, **Move up**, **Move down** (page tree), **Export**, **Read-only** and **Move to trash**. Actions with a dialog open the page first. With several pages selected, the actions apply to all of them. {since=0.9.6}

### Filter pages

**Filter pages** hides what does not match in the page tree (parents of hits stay open); the funnel next to **Search …** opens it. {since=0.16.0} Templates, media, tags, graph, trash, settings and help sit as a toolbar at the sidebar's bottom ([your choice](/settings#symbols-at-the-bottom-of-the-sidebar) {since=0.12.1}). On a phone **More**, the sidebar's last entry right below **Add space**, lists them {since=0.12.2}; **Keyboard shortcuts** stays on iPad and computer. Theme, **About Flowplan**, legal pages and **Sign out** are in the workspace menu.

## Arrange and move

- Reorder pages in the sidebar by drag and drop, or drag them onto another page to nest them. Dropped onto a record with sub-pages or onto the sub-pages of an open record, it becomes its [sub-page](/databases#sub-pages-of-a-record). On touch screens a handle picks something up after a short hold (about 0.3 seconds), also blocks, home page widgets and records, cards and columns in databases. On a phone pages move by the handle ⠿, <kbd>Esc</kbd> cancels. {since=0.12.1} On phones and tablets the handle and the **+** appear after a long press on the page. {since=0.16.1} In the app the phone ticks at each new target and on the drop; a widget held at an edge scrolls the home page. {since=0.12.4}
- Without dragging: **Move up** and **Move down** in the page's menu or <kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd> in the page tree. {since=0.17.2}
- Dropped onto the name of a space or sub-space, a page goes to its end, even when it is empty. {since=0.16.1}
- **Select pages** (the tick icon on a space) or <kbd>⇧</kbd>-click marks pages (<kbd>Ctrl</kbd>/<kbd>⌘</kbd>-click then adds more). The selection bar offers **Move**, **Duplicate** and **Trash**; `⋯` or a right-click (long press) on a selected page also **Make read-only** and **Allow editing**, **Add to favourites** or **Remove from favourites**, and **Copy links**. If only some are read-only or starred, both actions show with their number. Pages you may not edit are skipped; sub-pages stay as they are. {since=0.9.6} Without a selection, <kbd>⇧</kbd>-click marks everything from the open page on, within a space. {since=0.16.1}
- Dragging a page that is part of a selection takes every selected page along: onto a page or record as its sub-pages, before or after it in line, onto a database as [records](/databases#move-a-page-into-a-database), after a summary of the changes. Into a database, **Move** asks: **As records** (the default) or **As sub-pages**. {since=0.13.3}
- Actions on a selection take up to **1000 pages at a time**, all or nothing; above that they are disabled. **Copy links** works for any number. {since=0.12.3}
- **Move** searches destinations and shows the five used last ([keys](/keyboard-shortcuts#move-page)). {since=0.13.3}
- **Moving** to another workspace takes sub-pages, database records and files along. Shares with groups or people who are not members there are dropped. Databases with relations to databases staying behind have to be detached first.
- **Moved to another space** (or workspace), pages keep the [tags and properties of the whole workspace](/page-tags#scope-workspace-or-space). If they (or their sub-pages and the records of their databases) carry tags or properties that apply **only in their current space**, a step **Bring tags and properties along** asks for each one:
  - **Map** to a tag or a property of the same type at the destination – the one with the same name is suggested if there is one,
  - **Copy to “destination”** – a tag or property of its own in the destination space, with all values (the default when there is nothing of the same name there; if the name is taken there, the copy gets the old space's name added, e.g. “Phase (Sales)”),
  - **Remove** – the values are lost then.

  Without this choice nothing moves, not by drag and drop, not when moving several pages, not through the API: values are never dropped silently. **Undo** brings the pages back with their tags. The originals in the old space stay.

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

**Space for new pages** {since=0.17.1}: **Settings → Spaces** sets which space your new pages preselect. **Automatic**: the open page's.

### Order of spaces

Workspace owners decide in which order the spaces appear in the sidebar, the same for every member:

- **Drag**: grab a space by its header (name and symbol) and drop it above or below another space. A blue line shows where it lands.
- **Keyboard and phone**: `…` next to the space → **Move up** or **Move down**. Screen readers announce the new position.
- **Settings → Spaces** lists the spaces in the same order, with arrows to move them.

Other members see it within a few seconds, without reloading. Wherever you choose a space (moving, sharing, the browser extension, record to page), the same order applies.

- New spaces go to the end, a **duplicated** space right after its original.
- A space restored from the **trash** returns to its old place.
- A **restore archive** keeps the order of its spaces; on import they go to the end. Older archives without an order keep their previous one.
- Spaces you cannot see (private spaces of others, encrypted spaces without the key) keep their place. Their names appear nowhere; reordering changes nothing about visibility.

### Collapse and expand the sidebar

A click on a space's name collapses its pages or expands them again, and the same works for **Favourites** and **Collections**; the arrow in front of a page shows or hides its sub-pages. Pages with sub-pages start collapsed. On a phone **Favourites** and **Collections** start collapsed too. {since=0.12.1} The small arrow to the right of the navigation at the top (Search, Home, Inbox, My tasks …) folds it into one row of icons; their names show as tooltips. {since=0.11.4}

Flowplan remembers what you expanded and collapsed, in your account, per workspace, the same on all your devices: pages, spaces, favourites, collections and the year and month folders of journals. Others do not see your choice.

- **Open page:** opening a page expands its space and the pages above it so it is visible in the sidebar; nothing else collapses. This only lasts for the visit – after a reload, only what you expanded yourself stays open (plus the way to the page that is open).
- **Expand all / Collapse all:** in a space's **…** menu, for all pages of the space.
- While filtering the page tree, everything with matches is open.
- Deleted pages and spaces drop out of what is remembered.

### Tabs in the sidebar {since=0.14.3}

With [chat](/chat), calendar or [meetings](/scheduled-meetings) on, tabs switch the sidebar: **Pages**, **Chat** (with **Unread first**) and **Calendar** ([agenda](/scheduled-meetings) {since=0.16.0}). Dots mark @mentions and live or upcoming meetings. <kbd>Alt</kbd>+<kbd>1</kbd>/<kbd>2</kbd>/… (Mac: <kbd>⌥</kbd>) choose; phones: swipe.

Right-click (or long-press) tabs to show or hide them, also **Tasks** and **Favourites**, or choose **Show everything stacked** (back: right-click a heading). Drag or <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd> reorders. {since=0.14.3}

On phones: **Meetings** and **My tasks** as chips, the filter behind the magnifier, handle ⠿ and **+** after a long press. {since=0.14.3}

### Focus a branch in the sidebar {since=0.9.8}

With many nested pages the tree gets long. Right-click a page with sub-pages (a long press on a phone) → **Focus in sidebar**, or `⋯` on the open page → **Focus in sidebar**: the page tree then shows only this page and its sub-pages, the page itself at the top and always expanded.

- Above the tree, **←** goes up one level, and the path shows where you are: a click on a page above focuses it, a click on the space shows the whole tree. **×** (or <kbd>Esc</kbd> in the tree) ends the focus.
- Opening a page outside the branch (via search, a link or back/forward) shows the whole tree again, with a short note and **Focus again**.
- Flowplan remembers the focus per workspace on this device, also after reloading. Drag and drop works within the branch.
- Browsing one place: the [document list](/tabs-and-split-view#document-list). {since=0.14.1}

## Trash

Deleted pages and spaces end up in the **Trash** at the bottom of the sidebar, deleted [database records](/databases) below them under **Deleted records**. Files deleted from [Media](/media-and-files#deleting-media) are listed under **Deleted files**. There they can be restored or deleted permanently. Publications, share links and forms are switched off when deleting and are not switched on again automatically when restoring.

- **Restore** brings a page back with the sub-pages that were deleted together with it. Sub-pages that were already in the trash before stay there – with their own retention period.
- **Delete permanently** next to a page deletes it together with its sub-pages in the trash. The dialog names the page and how many sub-pages go with it. You need the same right as for deleting it: editing the page. Sub-pages you may not edit stay in the trash on their own.
- **Empty trash** deletes everything in the trash you may delete: pages you may edit, spaces you manage and deleted records you may edit. The dialog shows the counts first. Pages from other people's private spaces and pages you can only read are left untouched.
- Deleted permanently are the page with its content, versions, comments and inline comments, for databases the properties, views and records, plus uploaded files, favorites, publications, share links, notifications and search results. Links then point to a deleted page. Only a [backup](/storage-and-backups) restores it. File names stay in the [activity log](/administration#activity-log).
- After **30 days** in the trash everything is deleted permanently by itself – pages, spaces, records, files and [templates](/templates#your-own-templates). The line at the top names the period, and every page shows how many days it has left. Admins change the period under [Limits & retention](/administration#limits-retention) (0 = never automatically).

Right after deleting, Flowplan shows a notice at the bottom such as “‘Notes’ moved to the trash” with **Undo**, for about six seconds, longer while the pointer or the focus rests on it. **Undo** or ++⌘ Z++ (outside text fields) brings the page back with its sub-pages and opens it again. The same goes for moving pages in the page tree and for several pages at once.
