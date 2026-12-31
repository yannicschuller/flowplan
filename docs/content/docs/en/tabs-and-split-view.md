---
keywords: tabs, tab sets, saved tabs, session, split view, document list, page list, notes list, three panes, three columns, side by side, stacked, horizontal split, top and bottom, four views, split a view, divider, history, middle mouse button, open centred, open beside, open full, peek
---

# Tabs and split view

Keep several pages open: in tabs above the page, in up to four views side by side and stacked, and in a window in the middle – and browse many pages with the document list beside the page tree.

## Tabs {since=0.9.6}

On computers and tablets you open pages in **tabs**, as in a code editor. <kbd>⌘</kbd>-click (Windows/Linux: <kbd>Ctrl</kbd>-click) or the middle mouse button on a page in the page tree, under favourites, on a page link, or on Home, Inbox or My tasks opens a new tab, in the quick search ++⌘ Enter++; if the place is already open in a tab, you switch to it. A plain click opens the page in the active tab. From two tabs on, the tab bar appears above the page, with each page's icon and title. Only the tabs you can see count: when a narrow window (such as an iPad in portrait) hides the right view, a single tab on the left gets no tab bar. {since=0.9.7}

- **Reorder:** drag a tab, or press ++⌥ ⇧ ←++/++⌥ ⇧ →++ while a tab is focused.
- **Close:** **×**, the middle mouse button, ++⌥ W++, or <kbd>Delete</kbd> on the focused tab; in the desktop app also ++⌘ W++.
- **New tab** {since=0.11.3}: ++⌥ T++ (in the desktop app also ++⌘ T++) or **+** at the end of the tab bar opens the quick search; the page you pick opens in a new tab of the view you are working in. If it's already open, Flowplan switches to its tab. <kbd>Esc</kbd> cancels without creating a tab.
- **Pin** {since=0.11.3}: right-click a tab → **Pin tab**. Pinned tabs sit at the left, show only their icon and are protected from accidental closing: ++⌥ W++, ++⌘ W++, the middle mouse button and **Close other tabs** leave them. Close one with **Close tab** in its menu; **Unpin tab** makes it a normal tab again. A pinned tab keeps its page {since=0.11.5}: clicking a link in it, creating a sub-page with `/page`, opening a page from the search, the page tree or a record, or going back/forward opens the destination in a new tab right after the pinned tabs.
- **Tab groups** {since=0.11.3}: right-click a tab → **Add to new group** (type the name right away), **Add to group** or **Remove from group**. A group shows as a coloured label before its tabs; a click collapses or expands it (collapsed with the number of tabs; the active tab stays visible). Right-click the label: Rename (also <kbd>F2</kbd>), Colour, Collapse/Expand, Move group left/right, Ungroup, Close group. Dragging a tab between two tabs of a group puts it in; dragging it out takes it out. Groups belong to one view; pinned tabs are in no group.
- **Switch:** click, or ++⌘ ⌥ PageDown++/++⌘ ⌥ PageUp++; in the desktop app also ++⌃ Tab++ and ++⌘ 1++ … ++⌘ 9++. All shortcuts are listed under [Keyboard shortcuts](/keyboard-shortcuts#tabs).
- **By touch** {since=0.17.1}: a long press on a tab or a group's label opens the same menu as a right-click.
- **Right-click a tab:** move it to the other view, open it there again, close the tab, close other tabs, under **More** {since=0.17.2} stack the views or show them side by side {since=0.13.2}, close the view. With more than two views, **Move to another view** and **Open again in another view** let you pick the view; **Move to a new view on the right** and **Move to a new view below** under **More** split the tab's view without a mouse. {since=0.14.0}
- **History:** every tab has its own history. The arrows at the top left and ++⌘ [++/++⌘ ]++ go through the history of the active tab in the view you are in; the browser's back and forward through the main view's. The address shows the active tab of the main view – the left one, or with more views the one you started with (see [Splitting views further](#splitting-views-further)). {since=0.14.0}
- **Remembered:** your device remembers the tabs and views per workspace and restores them after a reload; a new window on the start address takes them over, a link to a specific page starts with one tab. Pages moved to the trash or no longer readable for you are left out.
- **Browser tab** {since=0.14.2}: the browser's tab (and the desktop app's window) is titled with what is open – a page's or record's title, otherwise the view's name – followed by the workspace, or “Flowplan” if you have only one. In [encrypted spaces](/encrypted-spaces) it shows only the space's name, because browsers keep tab titles in their history.
- Phones have no tabs – everything stays as before.

### Tab sets {since=0.17.2}

Save the open tabs under a name and switch between such **tab sets** later, for example “Development” and “Design”. A set keeps all views with their tabs in order, pinned tabs, tab groups and the active tab. It is not a [tab group](#tabs): a group sorts the tabs that are open, a set replaces them.

The **Tab sets** button at the end of the main view's tab bar opens the menu; the set in use has a tick. With a single tab there is no tab bar: type “tab set” in the quick search. It saves and opens tab sets and updates the one in use.

- **Save:** **Save open tabs as a tab set …** and enter a name.
- **Open:** click a set. It replaces the open tabs. If they are in no set, **Undo** brings them back.
- **Update:** changes to your tabs do not change the set by themselves. **Update with open tabs** and the set's name put what is open now into it.
- **Rename** and **Delete** a set in the same menu. Deleting a set deletes no pages, and **Undo** brings it back.

Tab sets belong to you alone and to one workspace, and are there on all your computers and tablets (up to 30 per workspace). Pages in the trash or no longer readable for you are left out when a set opens. A tab's history is not part of a set.

## Split view

Two views side by side – say notes on the left and the task database on the right – or stacked top and bottom {since=0.13.2}, each with its own [tabs](#tabs). Each view can be split again, up to four views {since=0.14.0}. A page opens in the other view with:

- **Open in split view** in the right-click menu of a page in the page tree,
- <kbd>⌘</kbd> <kbd>⇧</kbd>-click (Windows/Linux: <kbd>Ctrl</kbd> <kbd>⇧</kbd>-click) on a page in the page tree, under favourites or on a page link in the text {since=0.9.6},
- dragging a page from the page tree or a tab to the **right edge of the window** (a drop area appears there) – or to the **bottom edge** to open it below {since=0.13.2},
- ++⌘ ⌥ S++ or **Open a page beside it …** in the `…` menu: the quick search opens the chosen page on the right.

Each view has its own tab bar. You can drag tabs between the views; closing a view's last tab closes the view. The same page may be open in both views. Home, Inbox, My tasks, Settings and similar areas only show in the left view – on the right you get **Open in the left view** instead (when stacked, at the bottom: **Open in the top view**). {since=0.9.6} With more views this applies to the main view; the button moves the tab there. {since=0.14.0} Documents can be edited in both halves; databases, whiteboards and dashboards work as usual.

Drag the **divider** between the halves with the mouse; with the keyboard, tab to it, then <kbd>←</kbd> / <kbd>→</kbd> – when stacked <kbd>↑</kbd> / <kbd>↓</kbd> {since=0.13.2} – (with <kbd>⇧</kbd> in large steps), <kbd>Home</kbd> / <kbd>End</kbd> for the smallest and largest first view, <kbd>Enter</kbd> for half and half. A double-click on a divider makes all views of its row (or column) the same size. No view gets narrower than 240 or lower than 160 pixels. The device remembers the split together with the tabs. {since=0.14.0}

Dragging a page from the page tree into a document in the other half inserts a **link** to it there; selected text and blocks can be dragged between the two documents (they are copied).

The active page of the right view is part of the address (`?split=…`): reloading and bookmarks keep the split view. Windows up to 1024 pixels wide and phones do not have it – there, the same ways open the page as usual.

### Splitting views further {since=0.14.0}

When you drag a tab over a view, it shows where the tab will land: on its **left, right, top or bottom edge** you split just that view – the tab opens in the new half –, in its **middle** the tab joins its tabs. That way your notes can keep the full height on the left, with a database at the top right and a document below it: drag a tab of the right view to its bottom edge.

- **At most four views.** With four open, the drop area says “At most 4 views – close one first.” and nothing changes. When a view is too small to halve, Flowplan says so as well.
- **Dividers** sit between all views side by side or on top of each other and work as described above.
- **Closing:** **More → Close this view** in the tab menu, or closing a view's last tab, closes it; its room goes to the views next to it.
- **The main view** shows the address, Home, Inbox and Settings. It stays the same wherever you split it – also when a new view sits to its left or above it. When you close it, the first view in reading order (from the top left) becomes the main view.
- With three or four views, screen readers call the tab bars “Tabs of view 2 of 3” and so on, in reading order.

### Stacked {since=0.13.2}

Right-click a tab in either view → **More → Stack top and bottom**: the first view sits at the top, the second below it, both at full width – handy on wide, tall screens or for a long table above your notes. **Show side by side** in the same menu puts them next to each other again. With more views, the command turns the tab's view together with its direct neighbours. {since=0.14.0} With the keyboard, ++⇧ F10++ (or the context menu key) on a focused tab opens the same menu.

- Each view scrolls on its own; whiteboards and notebooks fit their height to the view.
- Stacking needs a window at least 600 pixels high. In a lower window the views sit side by side until there is room again – your choice stays.
- The device remembers the direction and the split, also after a reload.

## Open in the middle {since=0.13.2}

To read or change something quickly and then go back to the page you are working on, open a page **in the middle**: it appears as a large window over the current page. Right-click (or long-press) a page in a sub-space's overview (wiki, cards or list) → **Open centred**; the same menu has **Open beside** (the split view) and **Open full**. The right-click menu of the page tree has **Open centred** too, and a database record's menu offers all three ways (beside means the [side peek](/databases)).

- Edit as usual – changes save as on the page itself.
- **Open full** (the arrows at the top right) goes to the page; **Open beside** moves it into the split view.
- <kbd>Esc</kbd>, **×** or a click beside the window closes it; the focus goes back to where you were.
- The address keeps it (`?center=…`), so a reload shows it again. A link you follow inside it opens full.
- On phones the window fills the screen.

**Settings → Appearance & language → Sidebar & opening → Open pages** {since=0.14.1} chooses how a plain click in overviews, database views and search results opens: **Full** (the default), **Centred** or **Beside**. With **Full**, records open as their view says; with **Centred** or **Beside** your choice applies to every database. The page tree in the sidebar always opens pages full, and <kbd>⌘</kbd>/<kbd>Ctrl</kbd>-click still opens a new tab. Your choice applies on all your devices.

> [!NOTE]
> <kbd>⌘</kbd>/<kbd>Ctrl</kbd>-click now opens a new tab instead of the split view; use <kbd>⌘</kbd> <kbd>⇧</kbd>-click for the split view. {since=0.9.6} A multiple selection in the page tree starts with <kbd>⇧</kbd>-click or the tick icon of the space; after that, <kbd>⌘</kbd>/<kbd>Ctrl</kbd>-click adds more pages too.

## Document list {since=0.14.1}

For many notes in one place: the **document list** is a column between the page tree and the page. You choose *where* to look – a space or a page with sub-pages –, the list shows *what* is there, and a click opens the page beside it. The list stays where it is.

- **Show and hide:** the list icon at the top left next to the sidebar button, ++⌘ ⌥ V++ or **Show the document list** in the quick search. In the `⋯` menu of a page with sub-pages, **Sub-pages in the document list** shows exactly those. Your device remembers whether the list is on and how wide you dragged it.
- **Choosing the place:** **Show all pages** in a space's `⋯` menu in the page tree opens the list with its pages, **Sub-pages in the document list** in a page's `⋯` menu with its sub-pages. Clicks in the page tree open pages and expand or collapse spaces as without the list; the list never opens by itself. {since=0.16.0} Opening pages from the list – including ones with sub-pages – keeps the place. Without a choice the list shows the open page's space; the window remembers the place.
- **What it shows:** the pages right below the place, with **Include sub-pages** every page below it as well (with the way there in a small line). Each row has the icon, the title, the start of the text and the date of the last change. A database shows as one entry, its records do not. Locked and protected pages carry their lock; for protected pages, pages in journals with a PIN and pages in [encrypted spaces](/encrypted-spaces) the list shows no text. Archive and trash are left out, and you only see what you see in the page tree.
- **Filter and sort:** the field at the top filters by title and text. Sort by **Last updated** (the default), **Least recently updated** or by title A–Z and Z–A. <kbd>↓</kbd> moves from the field into the list, <kbd>↑</kbd> / <kbd>↓</kbd> move through it, <kbd>Enter</kbd> opens. The open page is marked and stays in view.
- **Tabs:** the list belongs to the window. A click opens in the view you are working in, <kbd>⌘</kbd>/<kbd>Ctrl</kbd>-click or the middle mouse button in a new [tab](#tabs).
- **Width:** drag its right edge, a double-click resets it. In windows narrower than 1024 pixels and in focus mode the list hides; your choice stays.
- **Phones:** there the list is a screen of its own between the navigation and the page. While it is on, tapping a space or a page with sub-pages in the navigation shows its list (the arrow in front still expands and collapses); **←** leads back to the page tree, the list icon at the top of a page back to the list.
