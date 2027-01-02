---
keywords: checklist, shopping list, packing list, tick off, phone, smartphone, iPhone, Android, mobile, cards, card view, swipe, swipe gesture, quick add, multi-select, long press, database on the phone
---

# Databases on phones

On phones Flowplan shows table views as a list of cards instead of a wide grid. That goes for the browser and for the iPhone and Android apps, which show the web app. On tablets and larger screens everything stays as it is.

## Cards instead of the table {since=0.14.0}

- Every card shows the title and, below it, up to four properties as small chips – status, due date, person and the like.
- Flowplan picks them itself, in this order: status or select, date, person, checkbox, tags. Properties the view hides, or that have no value in any record, are left out.
- To choose them yourself: **View and properties** → **Display** → **Show on phones**. Turn off **Choose automatically** and tick up to four properties. The choice belongs to the view and applies to everyone.
- The table symbol in the tools row (**Show as a table**) shows the real table; in the same place **Show as cards** goes back. The table keeps the views as chips, the same tools row and the **+** in the bar at the bottom. Flowplan remembers this per view on this device. {since=0.14.1}
- Linked databases in documents stay tables.
- Large databases load their cards bit by bit while you scroll, like the table.

## Views and tools {since=0.14.0}

- At the top the views are chips you swipe sideways. Below them **Search**, **Filter**, **Sort** and **Group** – each opens a sheet from the bottom of the screen. Further right in the same row: export, import and the database's tools.
- The open view's chip shows a **⋯**: tapping it opens the view's menu from the bottom – **Rename**, **Duplicate**, **Settings …**, **Set as default view**, **Move left**, **Move right** and **Delete view** (it asks first), like a tab's menu on a computer. A long press on any chip opens that view's menu. People who may only read the database get no menu. {since=0.14.1}
- Board, calendar, list and every other view have the same chips and the same tools row as the table. **Group** is there only where the view can group. {since=0.16.1}
- In the filter sheet each condition reads as a sentence above its fields, such as “Status is not Done”. **Add condition** adds another, **Remove all** empties the filter, **Done** closes the sheet; beside them you see how many records remain. A condition without a value goes when you close it. {since=0.17.0} Sort has the same buttons at the bottom, Group has **Reset** and **Done**.
- Active filters are chips below the bar; a chip's ✕ removes its filter.
- Scrolling down folds the bar away, scrolling up brings it back.
- A database **inside a page or record** has a single row: the views' tabs on the left, beside them **Search**, **View**, **New** and **⋯**. **View** holds **Sort**, **Filter**, **Group** and **Properties**; import and export are under **⋯**. {since=0.18.0}

## Opening and paging through records {since=0.14.0}

- A record always opens full screen – from every view, linked databases, **My tasks**, the search and links {since=0.17.0}: a slim bar at the top, then the title in large type and the properties as rows of one group – the name on the left, the value on the right. A tap on a row opens its editor as a sheet from the bottom (status, person, tags …). The content follows below; the formatting bar only appears while you write in the text.
- The bar says where the record stands in the view, e.g. **3 of 24**. Swiping sideways, or the arrows next to it, opens the previous or next record – in the view's order and with its filters. If you came from elsewhere, back leads there again, and **Go to database** to the other records. {since=0.17.0}
- **⋯** at the top right gathers everything else: favourite, copy link and share, **Reading mode** (while reading **Edit** stands there), **Duplicate**, **Remind me …**, **Move to …** and **Copy to …**, with **Move to trash** at the very bottom. **More …** has export and printing, icon and cover, permissions, **Arrange properties** and **Adjust layout**. A card's **⋯** opens the same menu. {since=0.18.0}
- **Arrange properties** shows a handle in front of each property; a tap on it offers **Move up** and **Move down**. **Done** hides the handles again.
- **Dates:** a tap on a date opens a sheet of its own with **Today**, **Tomorrow**, **Next week** and **No date**, a calendar, the **Time** switch with hour and minute (in the 24- or 12-hour format of your setting) and the **Reminder**. Every choice applies at once; **Done** closes the sheet. A reminder that is set shows in small type below the date. The same sheet opens for a date in a table's cell and for a [date in the text](/links-and-mentions). {since=0.18.0}
- Whoever may only read sees the values without an editor; locked pages and locked properties cannot be changed here either.

## Swiping cards {since=0.14.0}

- **To the right:** the record is done – its "Done" checkbox is ticked (or unticked when it already is). Without a checkbox the status moves on to the next option. **Undo** in the message takes it back.
- **To the left:** **Move**, **Duplicate** and **Move to trash** appear behind the card. **Undo** brings deleted records back.
- Only sideways swipes count: scrolling up or down never triggers anything. In the apps a short vibration confirms it.
- Without swiping, the card's **⋯** menu offers the same; **Change status …** there lets you choose any other status. {since=0.17.0}

## Quick add {since=0.14.0}

- On a database, the round **+** in the middle of the bar at the bottom opens a small sheet: the title in large type, below it the two or three most important properties as rows, chosen as on the cards. A tap on a row opens a sheet of its own – for a date with **Today**, **Tomorrow** and a calendar.
- **Save** adds the record and closes the sheet. **Save & next** empties it for the next record – handy for several in a row.
- There is only this one **+**, in every view, and it covers no record. On other pages it makes a new page. {since=0.16.1}
- When the view is filtered, the new record gets the filters' values so it stays in sight – like **New** in the table.

## Selecting several records {since=0.14.0}

- A long press on a card selects it; after that a tap selects or deselects further cards.
- A bar appears at the bottom: **Status**, **Person** and **Date** set a value for all selected records, **Move** takes them to another database, **Move to trash** deletes them. The ✕ clears the selection.

## Folding groups {since=0.14.0}

- Grouped views show sections with the number of their records. A tap on the heading folds a section and opens it again.
- What you fold is remembered for you – on all your phones. The view's folded groups for everyone are left as they are.

## Checklist {since=0.14.2}

The **Checklist** view turns a task database – one with a done checkbox or a status – into a list to tick off: for shopping, packing or next actions. It is under **+** next to the views, only for such databases; on large screens it works the same.

- Every record is one line with a large box; tapping the title opens it. Up to three small details below it – quantity, due date, assignee – are chosen under **Configure view** in **Show below the title**.
- **Group by** (also there) takes a select property, such as the aisle in the shop or a context like @errands; groups follow the order of its options. **Hide empty groups** leaves out options without records.
- Ticked records fold into **Completed (n)** at the end of their group – or, with **Completed records → Folded at the end of the list**, at the end of the whole list. Unticked, a record moves back up. What you fold or open is kept per view for you, on every device.
- **+ Add** below each group: type, <kbd>Enter</kbd> – the record gets the group's value and the values the view's filters ask for. A view filtered on *Location = Chalet* adds to the chalet. Several pasted lines become one record each.
- **Move completed to trash** moves the ticked records to the trash, **Mark all as open** unticks them for the next trip. Both ask first and offer **Undo**.
- Ticking, adding and deleting work offline too and are sent once the device is online again. People who may only read see the boxes greyed out, without **+ Add** and the buttons above.
- Published, the checklist shows read-only, ticked and open, when its done property is public.

## Reloading and menus {since=0.16.0}

- Pull the cards, the table or the list down at the very top: a round arrow comes along, and if you let go past the threshold the database reloads. The inbox and **My tasks** work the same way. With reduced motion the arrow does not follow the finger.
- A card's **⋯** and the menu after a long press open as a sheet from the bottom with a handle, title and **Close**; swipe down to close it.
- In the table a date opens its editor as a sheet from the bottom with the property's name, no longer as a small box beside the cell.
- **Save** in quick add and **Done** and **Move to trash** in a card's **⋯** give the same short vibration as swiping.

More about views: [Views](/views). About the apps: [Apps for iPhone, iPad and Android](/mobile-apps).
