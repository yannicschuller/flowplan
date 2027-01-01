---
keywords: task, to-do, todo, checklist, check off, assign, due date, my tasks, recurring, repeat, reminder, remind me
---

# Tasks in documents

Tasks right in the text: tick them off, assign them to a person, give them a due date and one of five statuses as in Obsidian.

## Tasks with assignee and date

To give a task (`/todo` or `[]` + space) to someone, type `@` in its line – people come first, you at the top. {since=0.17.1} When someone can't see the page, Flowplan says so: share it first. They show as a profile picture before the date; click it to **Remove assignee**. {since=0.14.0} They are notified and find it under **My tasks**. Older tasks with `@Anna` in the text stay assigned to her. Set a date with the calendar button in the toolbar or the text menu (select text or right-click → **Due date**). It shows as a chip at the end of the line (highlighted today, red when overdue); click it to change it or **Remove date**. A new task made with <kbd>Enter</kbd> starts without a date.

**Dates while typing:** {since=0.14.0} End a task with a date – "Report tomorrow", "in 3 days", "every Monday" – and a chip offers it: <kbd>Enter</kbd>, <kbd>Tab</kbd> or a click set the due date (or repeat) and remove the words, <kbd>Esc</kbd> keeps them. Same words as **Add a task …**, without times.

**My tasks** shows everything in one list, grouped by due date (Overdue, Today, Next 7 days, Later, No date): tasks from documents, journals and your page "Tasks", plus records from databases that have a status or a done checkbox. {since=0.9.8} **From other workspaces** below lists the rest, per workspace; clicking the page switches there. Ticking off and changing the date take effect right in the document, also for others who have it open. Tasks in a record name it too (“Projects › Website relaunch”, a click opens it). {since=0.14.1} On the due date a reminder arrives in the morning.

{{screenshot:tasks-desktop}}

**All workspaces:** With several workspaces, **All workspaces** (under **Filters**) lists the tasks and records of all of them, grouped by due date and labelled with their workspace; the workspace chips narrow the list, a click opens the task in its workspace. With **Board** instead of **List**, the due groups become columns; drag a card to another column (Next 7 days → tomorrow, Later → in 8 days) or use **Move to …** (the way on phones). Records move only if you may edit their due date. Remembered on this device. {since=0.12.0}

**Moving in the list:** {since=0.13.2} In the **List** too, drag a task or record into another group, by the row or its `⋮⋮` handle. The date follows the board's rules; within a group nothing changes (sorted by date; on a day untimed first, then by time {since=0.14.1}), and **Overdue** and **Completed** take nothing. Keyboard and phones: **Move to …** at the end of the row.

**A task's menu:** {since=0.13.2} Right-click a task in the list or on the board (++Shift+F10++, a long press on phones): a task from a document offers the editor's [states](#task-status), a record its status options; then **Move to …**, **Open**, and **Delete task** (with its subtasks) or **Move to trash**, both with **Undo**. Read-only: **Open**.

**Move to …:** {since=0.14.2} It offers **Today**, the options you switch on under Settings → Appearance & language → Editor → **Postponing tasks** – later today, this evening, tomorrow, tomorrow evening, later this week, weekend, next week, in a week, each with its time – then **Pick a date …** and **No date**. Each shows its target ("Fri, 09:00"); past ones are hidden. Tasks in documents get only a date; all-day records stay all-day unless the option is later today, this evening or tomorrow evening. If a record has a start and an end (from a calendar or timeline view), the whole range moves; **Remove date** clears both. {since=0.17.0}

**Search:** {since=0.13.2} **Search …** next to **Filters** keeps what has every word you type in its title or its page's or database's name. `/` jumps into the field, `Esc` clears it; on phones, the magnifying glass opens it.

**Already open?** {since=0.13.2} Typing in **Add a task …** lists up to five similar open tasks below; a click or `↓` and `Enter` shows one in the list, `Enter` alone adds the new one.

**At the top** {since=0.12.1} are only **Add a task …**, **Filters** ("Filters (2)": two are set), **Search …** and **List / Board**. Set filters show as chips below the row ("Due: Today ×"); a click removes one, **Reset** all.

**Properties of records:** {since=0.13.0} Records show below their title (list and board) the properties their database's board shows on its cards, such as a type, tags or the linked project. **Properties** next to **Filters** chooses per database which ones appear; **As on the board** goes back to the board's. Saved for you, on all devices.

**Tasks without @name:** A task without a person appears under **My tasks** when it is in a day of your journal, on your page **Tasks** or – with a date – in a page you created. The switch **Also unassigned tasks from my pages** under **Filters** adds all open tasks without a person from your pages, also without a date. Off at first; saved for you on all devices. {since=0.11.5}

**Tasks of your own, without a document:** **Add a task …** at the top of **My tasks** adds a task with <kbd>Enter</kbd> to your own page **Tasks**, created the first time in your private space. Quick capture's shorthand sets the date ("Pay taxes tomorrow"). A 📅 chip shows it as you type. {since=0.14.1} "Call back in 30 min" or "in 2 hours" set the day and time from now. {since=0.16.0} `@name` gives the task only to someone who can open the page – your page is private, so otherwise the name stays in the text with a note why; write tasks for others in a document you both see. Guests and read-only members do not see the field.

**Where new tasks go:** The button at the end of **Add a task …** picks your page **Tasks** or a task database (with a status or done checkbox) you may add records to. The task then becomes a record as with **Move tasks to a database …**: text → title, date → due date, `@name` → person (if they can open the database), plus `#tag` and `!priority`; without `@name` it is you, the status gets the first open value. A database in the trash, closed to you or without a status sends it to your page **Tasks**, with a note why. Per workspace, only yours, also for quick capture and the apps' widgets. {since=0.11.5} <kbd>Tab</kbd> in the field opens the destination search as in [quick capture](/desktop-capture); ++Alt ↑++ / <kbd>↓</kbd> switches directly. {since=0.14.1}

**Into today's journal day:** {since=0.12.5} The same button lists the journals you may write in, as **Journal · today**: each new task then goes into today's day of that journal (in your time zone). The task gets the date from its text ("tomorrow"), else today, and shows in **My tasks** at once. A journal behind a PIN not entered yet, read-only, in the trash or encrypted sends it to your page **Tasks**, with a note why – the choice stays.

**Filters** {since=0.9.8}: under **Filters** you find

- **Source:** All, Documents or Databases.
- **Person:** **Assigned to me** shows tasks given to you with @, your own, those from your journals (even without @name and without a date) and records that list you in a person property. **All** adds every record you can see. **My own** shows only your page "Tasks".
- **Due:** Any date, Overdue, Today, Next 7 days, With a date or No date. "Today" and "Next 7 days" also include everything overdue.
- **Show completed.**

Filters are kept per device. The database picker, search and **Save as view** sit there under **Databases only:** and apply only to records; saved views show as chips above the list. {since=0.9.8} **Open the page "Tasks"** (under **Filters**) takes you there.

**New tasks:** Tasks given to you show a blue number next to "My tasks" and a **New** badge until you open it. {since=0.14.3} The light number counts what's due today (device time) or overdue; red when overdue, split in its tooltip.

**A chime when ticking off:** {since=0.14.0} Ticking off a task in **My tasks** or the start page's widget bounces the box and plays a quiet chime (not when unticking). Turn it off under **Settings → Notifications → Sound**.

**Fold groups:** {since=0.14.0} Click a group's heading to fold or unfold it; the count stays, on all devices.

**Edit titles:** {since=0.14.0} Double-click a title to edit it: `Enter` saves, `Esc` cancels; on phones, **Edit title** in the task's menu. A task changes its line in the document, a record its title, only where you may edit.

**Move to another page:** {since=0.14.0} A click or right click on a task's page – or **Move to page …** in its menu – moves it with status, date, person and subtasks to another document or task database; records become a task in a document. **Undo** brings it back.

**Several at once:** {since=0.14.0} ++Ctrl/⌘++-click selects tasks, ++Shift++-click a range; on phones, **Select** in a task's menu. The bar below sets the due date, ticks off, assigns, moves or deletes them all; dragging one moves all. Locked ones are skipped; **Undo** reverts all.

**Assign:** {since=0.14.3} **Assign …** in the menu gives a task to people who may see it, replacing the previous ones; they are notified as in the editor. {since=0.17.1} The others are listed below with “can't see this page”: share the page first. Records set their first person property, several only with [Several people](/database-properties#several-people). A task you give away leaves your list; **Undo** brings it back. For records, clicking the people in the row opens **Assign …** too, if you may change them. {since=0.15.0}

**Ticked off too soon?** {since=0.14.1} **Undo** or ++⌘ Z++ (++Ctrl Z++) brings back the last one ticked off, again the one before – records with their previous status. Not while typing.

## Task status

A task has one of five statuses, as in Obsidian: **Open** `[ ]`, **In progress** `[/]` (a half-filled box), **Done** `[x]`, **Cancelled** `[-]` (a grey box with ×, struck through) and **Deferred** `[>]` (a box with →).

- Clicking the box ticks the task off or opens it again, as before; a task **in progress** is done with one click.
- **Right-click** the box (on tablets and phones: **long-press** it) to open a small menu with all five statuses.
- ++⌘/Ctrl L++ turns the line with the cursor into a task; on a task it changes the status: open → in progress → done → open. Cancelled and deferred tasks become open again. With several lines selected, all of them get the next status of the first one.
- **Reset a whole checklist** {since=0.9.8}: in a task's [block menu](/blocks#block-menu) (the `⋮⋮` handle; on a phone tap the task first), **Mark all as open** sets every task of that list, subtasks included, back to **Open** – handy for reusable packing lists. **Check all** marks them all done; cancelled ones stay cancelled. One undo restores it. With [several blocks selected](/blocks#selecting-several-blocks) it applies only to the chosen tasks; on a computer also in a checklist's right-click menu.
- **In progress** and **Deferred** count as open: they are listed under **My tasks** (with their status) and in the app's widgets, get the reminder on their due date and move on to the next day in a journal. **Cancelled** counts as closed but not as done: the task leaves "My tasks", does not move to the next day and is not counted as completed in the journal review.
- Ticking off a task in progress under **My tasks** or in a widget makes it done.

**Delete checked items:** {since=0.14.2} Next to **Check all**, **Delete checked items** removes the ticked tasks of that list (done or cancelled, with subtasks) after asking with the count – handy for shopping lists. Open subtasks of a ticked task stay and move up a level. One undo restores everything. Not in read-only or locked pages.

## Recurring tasks {since=0.13.0}

A task can repeat: click its date chip (or the calendar button in the toolbar) and choose under **🔁** **Daily**, **Every weekday (Mon–Fri)**, **Weekly**, **Monthly** or **Yearly**. **every** sets the step (every 2 weeks, every 3 days); a weekly rule takes the days (Mo, Tu …), a monthly one the day of its date or **on the last day**. A task without a date gets its first day; the chip shows 🔁, its tooltip the rule.

When you tick a recurring task off, it stays done and the next one appears right after it – the same text and subtasks, open, with the next due date. The rule moves to the new task, so re-ticking the old one adds nothing. The next date counts from the due date (weekly, due Monday, done Wednesday: next Monday); with **Count from completion** it counts from the day you ticked it off. One undo takes both back. Also under **My tasks**, in widgets and notifications. Cancelling a recurring task makes no next one.

**Under My tasks:** {since=0.14.0} **Repeat …** in a task's menu sets, changes or removes the rule; records get their [repeat](/databases#repeating-tasks) on their due date.

**When adding a task** under **My tasks**, the rule can be part of the text: "Take out the bins every monday", "Rent monthly on the last day", "Water plants every 3 days when done" – in German and French too. The words leave the text; without a date the task is due on the rule's first day. A 🔁 chip shows it while you type. {since=0.14.0} Into a task database the record gets its [repeat](/databases#repeating-tasks) instead (records always count from their date).

In Markdown a rule is written as in Obsidian Tasks, before the date: `- [ ] Bins 🔁 every week on Monday 📅 2026-12-07`; importing such a line keeps it.

## Reminders for pages {since=0.13.0}

**⋯ → More → Remind me …** in a page's menu (for a record: in its **⋯** menu or the right-click menu in the table) reminds you of the page at a time you choose: **In 1 hour**, **Tomorrow, 9:00**, **Next Monday, 9:00** or **Custom …** with date and time, in your device's time zone. At that minute a **Page reminders** notification arrives with your optional note (as set under [notifications](/notifications)); a click opens the page.

Reminders are private: not seen by others, not in the page's activity. **My reminders** at the top of **My tasks** lists your open ones, soonest first – change the time or note, open the page or delete one. Without read access by then, or with the page in the trash, it lapses unseen; reminders of [archived pages](/archive-and-upkeep) still arrive. Deleting the page for good removes them.

**A task's reminder:** {since=0.14.0} The bell at the end of a row in **My tasks** (on phones in the task's menu) reminds you at the due time, 10 min, 1 hour or 1 day before, or at a time of your own; without a time, 9:00 counts. In **Add a task …** a single `!` reminds at the due time (`Meeting tomorrow 9:00 !`), `!30m`, `!1h` or `!1d` that long before. {since=0.14.1} Tick a task off early – also a record by status or checkbox – and its reminder does not come; it stays, struck through ("Done – reminder paused"), until the task is open again. Recurring tasks pass it on.

## Moving tasks to a database {since=0.11.1}

To move a document's tasks into a task database: **⋯ → More** → **Move tasks to a database …** (only for documents with tasks that you may edit). Choose a database you may add records to and map the fields:

- The task's text becomes the title, further paragraphs below it the record's content.
- **Done** goes into a status (you pick the option for done and for open tasks) or a checkbox. Cancelled tasks count as done, "In progress" and "Deferred" as open.
- The due date goes into a date property, the mentioned person into a person property. The database's default values apply to everything else.
- Sub-tasks become records of their own – linked to their parent task if the database has a property for parent records.

In the document each task becomes a link to its record, or is removed or kept, as you choose. **Undo** in the message brings the tasks back and moves the new records to the trash. Not available in encrypted spaces.
