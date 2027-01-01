---
keywords: due date, done, project, ticket, sprint, scrum, jira, epic, time tracking, automation
new: when-is-a-record-due 2026-11-13
---

# Projects, tickets and sprints

Tools for teams that work with tickets – all optional: a database behaves as before until you set one of them up.

Most of them sit in the **…** menu on the right of a database's toolbar: record templates, **Time report**, under **Rules** **Automations**, **Status rules and done** and **SLA (deadlines)**, under **Connections** **Git connection**. {since=0.18.0}

**More on this topic:** [Git and issues](/git-and-issues)

## Ticket numbers

A property of the type **ID (ticket number)** shows a running number for every record, such as `WEB-123`.

- You choose the **prefix** when adding the property; it is unique in the workspace. Copied databases, ones from templates and restored ones whose prefix is taken meanwhile get the next free one (`WEB2`, `WEB3`, …).
- **Without a prefix** {since=0.9.8}: clear the field and the ID just counts up (1, 2, 3 …). References like `WEB-123` in text and Git commits only work with a prefix. Setting one later keeps the numbers (3 becomes `WEB-3`), and the other way round.
- Numbers are never handed out twice, not even after deleting. A restored record keeps its number.
- **Next number** {since=0.14.3}: set in the ID property's settings, at least the highest number + 1.
- **Keeping existing numbers** {since=0.14.3}: turning a text or number property into the ID can make values like `17`, `0042` or `PRJ-17` the records' numbers. A preview counts numbers kept, invalid values and duplicates; those get new numbers after the highest, the old values stay in “Name (old)”, and a shared prefix is suggested. Changed numbers change references like `WEB-17`; linked Git commits stay put. The [version](/import-export-versions#version-history) from before brings the old numbers back; the [CSV import](/import-export-versions#import) works alike.
- **In text**, `WEB-123` is highlighted in every document: hovering shows title and status, <kbd>⌘</kbd>/<kbd>Ctrl</kbd>-click opens the record. Also in text written before the ID property existed.
- **Search** finds records by their number, and **Git commits** can refer to them (see below).

## Subtasks and epics

The type **Parent record (subtasks)** lets records sit below another record of the same database – for example epic → story → task. Flowplan refuses loops.

- **In the record**, **Subtasks** lists everything below it with its state; add new ones there.
- **Right-click → Duplicate as sub-record** (phones: `⋯`) puts a full copy below the original and opens it. {since=0.17.1}
- **In tables**, **View → Show subtasks as a tree** indents records and lets you fold them.
- **Subtask progress**, its own property, shows the share done across all levels as a bar.
- **On boards**, **Swimlanes by** with the parent property gives epic swimlanes.

## When is a record done?

Sprints, progress, overdue records and “My tasks” need to know when a record is done. Flowplan detects it:
- from a status select with an option like “Done”, “Erledigt”, “Terminé” or “已完成”,
- otherwise from a “Done” checkbox (or “Erledigt”, “Terminé” …).

Set it under **Rules → Status rules and done** when it should be different. Statuses such as “Expired”, “Expiré” or “Utilisé” do not count as done by themselves – tick them there if they should.

## When is a record due?

“My tasks”, due reminders (also the daily summary for chat apps and webhooks), the app's widgets and quick capture use a database's due date. Under **Rules → Status rules and done → Due date** you choose:
- **Automatic** (default): a date property named like a due date – such as “Due”, “Deadline” or “Échéance”, then “Termin” or “Valid until” –, else the first date property; if a calendar or timeline range starts there, its end, if set. {since=0.16.0} The option shows which one.
- **A specific date property**, e.g. “Fin de validité” rather than “Date d'achat”.
- **No due date**: records show without a date everywhere and trigger no reminders.

Deleting the chosen property restores **Automatic**.

## Status rules

In the same dialog, switch on **Set allowed changes and required properties**:

- **Allowed changes**: in the “from (row) to (column)” table, untick changes such as “Open → Done”. A record then has to be “In progress” first.
- **Required properties**: a status needs certain properties – e.g. “Done only with a solution”.
- **Owners only**: some statuses can only be set by people with the *owner* role on the database.

The rules apply everywhere: table and board, bulk edits, guests and the Git connection. A change that does not fit is refused with an explanation.

## Automations

**Rules → Automations** takes care of recurring steps in the form *When … only if … then …*:

- **When**: a record is created, a record arrives through a form, a property changes (optionally to a certain value), a date has passed, an [SLA](#sla) deadline is at risk or missed, or it is time according to a schedule (see [Scheduled automations](#scheduled-automations)).
- **Only if** (optional): conditions such as “Priority is High”, “Assignee is empty” or “Due before [Today](/databases#filter-sort-group)”. {since=0.17.1}
- **Then**: set properties, notify, **apply a template** or **create a task** (see [Creating tasks](#creating-tasks)).
  - Values for properties can be fixed, or *today*, *now*, *the person who triggered it* or *the creator*.
  - You can notify the person in a person property, the creator, the person who triggered it or a specific member.
  - **Apply template** puts a [record template](/templates#record-templates) on the triggering record – with its [placeholders](/templates#placeholders) filled in. Either **only if the content is empty** (existing text then stays untouched) or **append below**. Empty properties get the template's values. Each rule applies a template to a record only once – even if the status later goes back and forth.

Suggestions add the usual rules in one click:
- “When Status → Done, set a date”,
- “When the due date has passed, notify”,
- “Assign new form records”,
- “When Status → Approved, apply a template” (when the database has record templates).

Example: *When* Status changes to “Approved”, *only if* Company is not empty, *then* apply the template “Kickoff”. Applied templates are recorded in the [activity log](/administration#activity-log) (`row.template.applied`).

You format the **message** of a notification like that of a workflow: formatting, links, new lines, `@` mentions (shown only, nobody is notified) and formulas like `$x^2$`. The record's title always stays text. What the inbox, e-mail and push show is described under [Notify person](/workflow-nodes#notify). {since=0.10.0}

Each rule can be switched off on its own.

### Creating tasks {since=0.11.0}

**Create task** turns an event into a task someone can tick off – in one of two places:

- **into the record’s document**: a task with a person and a due date at the end of the record’s text or below a heading you name (made at the end if it is missing). It shows in [My tasks](/tasks-in-documents#tasks-with-assignee-and-date) like any task.
- **as a record in a database**: a new record in a task database of your workspace. You choose the person and date properties for the person and the due date, can preset select properties such as priority or status and – given a relation to this database – link the new record to the triggering one. With a status or done checkbox it shows in My tasks too.

The **text** takes [placeholders](/templates#placeholders) as record templates do: “Follow up: {{Title}} ({{Status}})” is filled in with the record’s values. The **person** is nobody, one in a person property of the record, whoever triggered it, the record’s creator or a specific member. **Due** counts days from the trigger (“+3”); empty means no due date.

The **{}** button beside **Task** and **Below the heading** – or typing `{{` – lists the properties and built-in placeholders to insert; the heading takes placeholders too. {since=0.11.1}

Example: *When* Status changes to “Done”, *then* create the task “Write the invoice for {{Title}}” in the database “Accounting”, person “Anna”, due +2 days, linked through “Project”.

> [!NOTE]
> A rule creates its task once per record, even if the status goes back and forth. It acts with the rights of whoever saved it, who must be able to create records in the task database (forms and guests still trigger it); if that right lapses, the triggering change is refused, naming the rule. Records they may not see get no task, and linked titles in the task text follow their rights. {since=0.11.5} Its records run through their database’s rules once, without further tasks. “Create task” rules can't be opened in the canvas yet.

### Open in canvas: a rule becomes a workflow

For more than a rule can do – several steps, waits, approvals, AI, e-mails or other services –, the **Open in canvas** icon next to the rule opens it as a [workflow](/workflows) draft on a page next to the database. The rule runs until you activate the workflow, which replaces it in the same change (“Extended as a workflow”): never both, never neither.

The difference: a rule acts for the database, a workflow runs as the person who activates it – the activate dialog says so.

> [!NOTE]
> Rules run on the server; what they change triggers no further rules, so they cannot loop. Overdue records are checked every few minutes; each rule fires once per record and date. If one fails, its creator (else the owners) gets one message. {since=0.18.0} Notifications appear as “Database automations” (can be switched off in the settings).

### Scheduled automations

With the trigger **it is time (schedule)** a rule creates a new record regularly, e.g. for weekly reports:

- **When**: every N days, every N weeks on a weekday or every N months on a day (the 31st becomes the last day of shorter months), at a time in your time zone. E.g. “Every Monday at 09:00”, “Every 3 days”.
- **Then**: **Create a record** from a record template (properties and text) or empty. Dates relative to the run, e.g. “Due: +3 days”. Or **create a task** as a record in a task database, such as “Standup {{Today}}” for the person who saves the rule {since=0.11.0}. If that fails, the date counts as done and the message goes to your inbox.

A suggestion sets up “every Monday at 09:00” with the default template.

> [!NOTE]
> A scheduled rule runs once per date – also after a restart – and only from when it was saved. Of dates the server missed, only the latest runs. It creates records on behalf of whoever last changed it; without edit rights or while the database is locked, it rests. Switching it on or off keeps that person.

Repeating tasks (the next record once the previous one is done) are set in the record, see [Repeating tasks](/databases#repeating-tasks).

## WIP limits

On a board, **View → WIP limits** sets a maximum per column, e.g. “In progress: 3”.

- The column header then shows `2/3`.
- When it holds more, the column is marked.
- With **lock**, the column takes no further records – wherever they come from.

## SLA {since=0.16.0}

**Rules → SLA (deadlines)** gives new records deadlines for the **first response** and the **resolution**, in **working time** (working days, hours, time zone, holidays).

- **Targets**: one for all or per value of a select (e.g. priority).
- **First response**: the first status change or a comment by a member who didn't create the record. **Resolution**: the record is [done](#when-is-a-record-done).
- **Pause**: in chosen statuses such as “Waiting for customer” the clock stops.
- **Traffic light**: the “SLA” property shows the time left – green on track, amber at risk, red missed, grey paused, ✓ met – and is filterable, e.g. for dashboard tiles.
- **At risk** (adjustable) and **missed** notify the record's people and the owners and trigger automations and [workflows](/workflow-nodes).

## Sprints

A view of the type **Sprints (backlog and planning)** plans work in time boxes. **Set up sprints** adds the “Sprint” property and the first sprint the first time.

- **Planning**: drag records from the **backlog** into a sprint (on touch devices, hold the ⋮⋮ handle briefly first) or use **Move to**. With the keyboard: focus the handle, press <kbd>Space</kbd>, choose the section with <kbd>↑</kbd>/<kbd>↓</kbd>, <kbd>Space</kbd> or <kbd>Enter</kbd> drops, <kbd>Esc</kbd> cancels.
- **A sprint** has a name, start, end and goal; **+ Sprint** adds the next one.
- **Start** and **Complete**: when completing, choose where unfinished records go – the next sprint or back to the backlog.
- **Measure size in**: number of records or a number property such as story points.
- **Burndown**: the running sprint shows the work left per day against the ideal line.
- **Velocity**: closed sprints show what was committed and what was completed.

## Time tracking

A property of the type **Time tracking** adds up the time worked on a record. Optionally it shows an estimate from a number property in hours next to it.

- **In the record**: **Start** and **Stop** – one running timer per person; a new one stops the old one.
- **In the view**: **Configure view → Show time tracking button** (table, list, board, gallery; off by default) puts ▶️ on every record to start your timer; the running one shows ⏹️ and the time. {since=0.14.0}
- **Add time**: a duration as `45m`, `1h 30m` or `1.5h`, with a date and a note. Owners can also add another member's time. {since=0.17.0}
- **Correcting**: you delete your own entries, owners everyone's.
- **… → Time report**: this database's [time report](#time-reports-and-billing), switchable to the whole workspace. All databases: **Settings → Time**.

Wrong record? **Undo** in the **Timer started: …** notice (or ⌘Z / Ctrl+Z) deletes the entry and resumes the previous timer. {since=0.14.2}

### Time reports and billing

The time report sums up the time entries of a database or of the whole workspace.

- **Period**: This week (from Monday), This month, Last month or a custom period with start and end date (at most three years). The server's time zone applies.
- **Filters**: person, database (in the workspace), project, billing status and billable yes/no. **Project** is the record a record's first relation points to (not the parent of subtasks). Records without a relation are listed under **No project**.
- **Group** by person, project, record, database, day or week. The totals come first (total, open, billed, not billable and – with hourly rates – the amount), then a bar chart and a table per group. Clicking a bar filters by it.
- **Time entries**: the single entries with date, person, record, project, note, duration and billing status (the first 1000; the export contains all).
- **Export**: **CSV** (commas, decimal points), **CSV for Excel** with semicolons, decimal commas and a BOM for a German Excel. Formula-like cells start with an apostrophe.
- **Print** outputs totals, chart and table (also as PDF); expanded time entries come along.

**Who sees what**: everyone sees their own time entries and the entries of others on records they may read. If the [property's visibility](/properties-and-formulas#property-visibility) hides the time property from someone, they only see their own time there. Own time on a record made private since shows as “Record without access”.

**Billing status**: every time entry is **open**, **billed** or **not billable**. Whoever may edit the record and the time property changes the status – one by one in the list of time entries, or with **Mark as billed** for all open entries of the current selection. Not billable entries and running timers stay as they are. Every change is in the activity log (`time.billing`).

**Hourly rates** (optional): workspace owners set a rate per person and/or per project under **Hourly rates**, plus the currency (e.g. EUR, CHF). A project's rate wins over the person's. Members with edit rights see amounts; readers and guests hours only.

## Records from all databases

**My tasks** lists the records of every database with a status or done checkbox, together with the tasks from documents ([My tasks](/tasks-in-documents#tasks-with-assignee-and-date)). {since=0.9.8} By default these are the open ones assigned to you – through any person property.

- You can filter by due date and person; **Source: Databases** shows only records, and under **Databases only:** you pick databases and search text. {since=0.9.8}
- Which date counts as the due date is set per database – see [When is a record due?](#when-is-a-record-due)
- **Save as view** turns a filter into a personal view of its own, e.g. “All my open tickets in all projects”.

## Import from Jira and Trello

**Import** (or drop the file in) takes a Jira CSV export (all fields) or a Trello JSON export. {since=0.14.1}

It becomes a new database with a table and a board. It brings over:
- status or list, priority, type, labels, dates and story points,
- assignees – as a person property when they are all members,
- checklists, and parent issues as subtasks,
- descriptions as content and comments as comments,
- attachments as links (the files stay at Jira or Trello).
