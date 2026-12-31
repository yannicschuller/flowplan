---
keywords: ai action, ai property, autofill, ai node, agent
---

# AI actions, databases and workflows

An AI answer becomes tasks, records and pages; plus AI properties in databases, AI on whiteboards and AI nodes in workflows.

## AI actions

From an answer of **Ask AI**, from the writing assistant (**Propose actions** below the answer) or from the transcript of a [meeting](/media-and-files#voice-notes-and-meetings), the AI proposes actions:

| Action | What happens |
| --- | --- |
| **Create page** | A new page with title and content in a space where you may create pages. |
| **Create tasks** | Tasks at the end of a document, optionally with an assignee (@mention) and due date – they appear in **My tasks** like ones you wrote. |
| **Append text** | A summary, for example, at the end of a document. |
| **Create record** / **Change record** | In a database, only in properties you may change and only with valid values (existing options, members, dates). |

**Nothing happens without you:** the proposals appear as a **preview with checkboxes**. What is not possible – a space without write access, a restricted property or a database closed to the AI – is greyed out with the reason. Only **Run** creates the chosen actions.

- Actions run **in your name and with your permissions**; the server checks each action again when running it. Version history, notifications, automations and webhooks work as for your own change; the audit log records `ai.action`.
- **Undo:** created pages and records can be taken back right in the result (they go to the trash); appended text and changed records are in the version history.
- **From the writing assistant:** while the proposals are open, the writing assistant steps aside so it doesn't cover them. After **Run** and **Done** – or opening a created page – it closes as well; **Cancel** brings it back with its answer. {since=0.11.0}
- The AI only sees a catalogue of the spaces, databases, properties and members you may write to and the AI may read – no content beyond that. The AI's answer is plain JSON and is never executed directly.
- Like every other feature, **AI actions** can be switched off by the administration and under **Settings → AI**.

### Using data from databases

When you name a database in your request, the AI reads its records and works with the real values instead of a template full of placeholders. Example: "Create documentation from the Server table" gives you a table of your servers with their IP addresses and URLs.

The AI reads a database when
- you name its title in the request (case does not matter, quotes are fine, e.g. "Server"),
- you link it in the request or the text (page link with `[[`),
- it is linked or embedded as a view in the open document and your request speaks of a table or database ("Summarise the linked table") – in the writing assistant only with "Page as context",
- in "Ask AI" the question is limited to the open database, or a source found is the database itself.

This applies to AI actions, the writing assistant (free prompt with `/ai` and a custom instruction for a selection) and "Ask AI". Below the answer or above the proposed actions you see which data was read, e.g. "Data from: Server (12 records)". In "Ask AI" the database is listed as a source.

What the AI sees:
- only records you may see and the AI may read – no private records of others, nothing from journals with a PIN, from pages and spaces [closed to AI](/ai#close-pages-and-spaces-to-ai), from end-to-end encrypted spaces, from the trash, or from places you excluded in your AI settings,
- only properties visible to you (per-property read permissions apply); relations, formulas, rollups, files, progress, time and sprints are not sent, nor the text of the records' documents,
- the records in the database's order.

When the AI reads a page with database tables as context, relation, rollup and formula columns say "Not available". {since=0.11.5}

Limits: at most 3 databases and 200 records per request and about 40,000 characters (about 8,000 in the writing assistant with a model on your own server). If not everything fits, the data says so ("… and 57 more records") and the AI points it out. Apple's on-device AI does not read databases.

## Results from transcripts and texts {since=0.16.0}

**Results** turns a meeting, a call recording, a voice note, a page or a selection into suggestions: tasks (with assignee and due date), decisions, records in databases, follow-up meetings, pages and new databases. They appear as cards – **Tasks**, **Decisions**, **Records**, **Follow-ups**, **Pages** – each with its place in the source (such as `03:21`).

- **Opening:** in the [meeting block](/meetings) through the gear → **Results …** or **Review results**, on a page (also the page of a call recording) through the page menu **⋯ → More → Extract results**, for selected text through **Results** in the text menu, and after a voice note with a transcript.
- **Reviewing:** you can edit every suggestion, accept or discard it on its own or per card. Only **Accept** writes anything – in your name, with your permissions, each action checked again. What was created can be undone right there; the log records `ai.results`.
- **One task list:** in a meeting, tasks and decisions come from the summary, never twice. **Keep in the summary** notifies the assignees on accepting; when the tasks go to a database, they leave the summary and a sentence says where they are now.
- **Target:** for tasks and decisions you choose the summary, a list on the page or a database with its properties (title, assignee, due, reason, date). **Remember for this source** applies to the meeting series, the page or all recordings of that person.
- **Dates and people:** the AI counts “next Friday” from the day of the meeting or recording, not from today. Unknown people stay unassigned.
- **Nothing twice:** what you took from a source before shows as **Already added** the next time.

Under **Settings → Workspace → Meetings → Results**, owners switch on **Suggest results from transcripts** (default: off). **On a button** shows the buttons in meetings and on recordings; **Automatically after processing** prepares the suggestions and tells the person who recorded in the inbox – nothing is written then either. There you also set the kinds of results allowed and a database tasks go to by default.

The AI feature **AI actions**, [AI quotas](/ai-quotas) and the model policy apply. Pages [closed to the AI](/ai#close-pages-and-spaces-to-ai) and end-to-end encrypted spaces stay out.

## Plans from Ask AI {since=0.11.5}

When you give an instruction in [Ask AI](/ask-ai#giving-instructions), the AI proposes a plan of several steps that build on each other. In addition to the actions above there are:

| Step | What happens |
| --- | --- |
| **Create sub-page** | A new page below a document – also below a page the plan is creating. |
| **Create database** | As in [Create a database with AI](#create-a-database-with-ai). |
| **Insert link** | A link to a page or record – at the end of a section or of the page. |
| **Link records** | Adds records to a relation; existing links stay. |
| **Rename** / **Move** | A new title; another space or parent page. |
| **Tags and properties** | Adds or removes tags, sets values of [page properties](/page-tags#tags-and-properties). |
| **Change text (as suggestions)** | Never directly: as [suggested changes](/collaboration#suggest-changes) in the page. |

Nothing is deleted.

- **Building on each other:** Untick a step and the steps depending on it are unticked too. What is not possible is greyed out with the reason.
- **Pages you did not name:** steps that change a page your instruction does not mention are highlighted.
- **Run** goes in your name; the server checks every step again, and the audit log records `ai.plan` per step without contents. **Undo all** reverts everything; what was created goes to the trash.
- **Injected instructions:** text the AI reads reaches it as data and cannot add steps; you see each step before it runs.
- **Limits:** at most 30 steps and 8 reading rounds per plan. It works with every provider, also locally.

## AI on whiteboards

On [whiteboards](/whiteboard-collaboration#ai-on-the-whiteboard), **AI** in the toolbar opens three features:

- **Group by theme (AI):** arrange the selected notes – or all in view – by theme in labelled columns.
- **Summarise as a page:** a new page next to the board with summary, themes, decisions, open questions and action items (optionally as real tasks with person and due date), linking back.
- **Create with AI …:** a mind map or a flowchart from a description.

When [creating database records from notes](/whiteboard-collaboration#sticky-notes-as-database-records) there is also **Split with AI**: the AI fills further properties from the note's text, with a preview before anything is created. Creating the records itself needs no AI.

- People who may edit the board can use it. The AI's answer is strictly checked (only known notes, shapes and properties, limits) and then applied like your own edit – live for everyone, undone in one step.
- Only the text of the elements concerned goes to the provider – without hidden notes and without linked pages or records the AI may not read. When creating, only your description goes there, nothing from the board. The audit log records `ai.whiteboard`.
- The **AI on whiteboards** feature can be switched off like all others by administrators and under **Settings → AI**; it is on as soon as AI is on.

## AI in databases

### AI property

When adding a property, choose **AI property** and write an instruction naming other properties in curly braces:

- `Summarise {Description} in one sentence`
- `Category from {Title}: one of Novel, Non-fiction, Crime`
- `{Content}` stands for the record's page content.

The **output** is text, select, multi-select (existing options only – invented ones are dropped) or number. Since an AI property is a normal property, filters, sorting, grouping, forms and exports work as usual.

- **Fill in for all** in the property dialog computes all records in the background; an indicator shows how many values are still being computed.
- In a record, **Recompute** computes one value right away and shows when and with which model it was made.
- **Recompute automatically when the properties used change:** values follow changes with a short delay and within the AI limits. This runs in the name of the person who switched it on or last changed the instruction. If they lose access, it stops; if AI is off on the instance, it pauses.
- Values are written like edits: with version history, automations and webhooks. Freshly computed cells light up briefly.
- Viewers, guests and API tokens cannot write AI values. Private records and databases closed to AI are skipped.
- Of linked records, the AI only sees titles that every reader of the database may see – as with **Fill in with AI**. {since=0.11.5}

### Fill in fields with AI

Select records in the table → **Fill in with AI** → choose a property (e.g. tags). The AI fills only **empty** cells – from the title, the other properties and the content; for selects only with existing options.

### Create a database with AI

New page → Database → **Create with AI** and describe it, e.g. "Reading list with author, genre, status, rating". The AI proposes properties with types, select options and a few example records. You rename, remove properties or leave out the examples – only **Create page** creates the database. The proposal is checked strictly (allowed types, at most 25 properties and 30 options, matching example values); nothing from the AI's answer is executed.

## AI in workflows

[Workflows](/workflows) have four AI nodes: **Summarise**, **Classify** (into categories or the options of a select, with an “unclear” port), **Extract fields** and **Custom prompt** (text or JSON). They use the AI feature **AI in workflows** – admins switch it off under Settings → Instance → AI, everyone for themselves in their own AI settings.

- **Budget**: at most 100,000 tokens per workflow and day (`FLOWPLAN_WORKFLOW_AI_TOKENS_PER_DAY`); when it is used up, the node fails with a message.
- **What the AI reads**: only pages and records the person the workflow runs as may see and that are open to the AI; blocked pages and journals with a PIN stay out.
- **Prompt injection**: foreign text (e-mails, webhooks, page contents) is marked in the prompt as data. The AI only returns data, never actions – its answer is checked (categories from the list, typed fields). Where an AI output decides recipients, an address or a target, the check reports an error – allowed only with the [workflow setting](/workflows#workflow-settings) for it. {since=0.10.0} An AI answer in the path or query of an HTTP request gets a warning.
- **AI builder**: “Draft with AI” builds a draft from one sentence; the AI only sees names of databases, properties and pages, no contents, and it counts against your personal AI allowance.

{since=0.14.2} Admins set the budget under **Settings → Instance → Limits & retention → Workflows** at **AI tokens per workflow per day**; it also shows the limit in force, and **Reset to server default** goes back to the value from the environment. 0 switches AI nodes off. It is separate from the personal [AI quotas](/ai-quotas): a workflow can use up its budget even when the person it runs as may use AI without limit. Further AI steps then fail until the next day, and whoever the workflow runs as gets one notification.
