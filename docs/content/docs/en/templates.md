---
keywords: document template, page template, record template, edit template, template, daily template, placeholder
---

# Templates

Templates are saved pages – documents, databases or whole page trees – from which new pages are created. On top of that there are record templates within a database.

You'll find more templates – from the community and official ones from Flowplan, also for workflows, whiteboards, appearances and automatic links – in the [Flowplan Marketplace](https://marketplace.flowplan.org).

## Starter templates

**Templates** in the sidebar – or **From a template** in the **New page** dialog – shows {{facts.templates}} built-in templates in {{facts.templateCategories|word}} categories, each with example records and fitting views:

| Category | Templates |
| --- | --- |
| Projects | Project planning, product roadmap, sprint board, project brief, novel / book project |
| Meetings | Meeting notes, meeting note, 1:1 conversation, retrospective, meeting minutes |
| Knowledge & documentation | Team wiki, how-to guide, diagram page, decision log, FAQ |
| Planning & goals | OKRs, quarterly planning, content calendar, budget planning |
| Personal | To-do list, reading list, habit tracker, travel planning |
| Other | Contacts & customers, job applications, inventory, event planning, service desk, CRM |

A click opens the **New page** dialog with the template chosen. If you already typed a name there, it stays; otherwise the template's name is in the field – selected, so you simply type over it. **Enter** creates the page. Dates in the examples are set relative to today.

The **Diagram page** is a full-width page with one empty [draw.io diagram](/math-and-code#formulas-diagrams-and-code); draw.io opens as soon as the page is created (if the instance uses draw.io).

As soon as there are [templates of your own](#your-own-templates), the category **My templates** comes right after **All**: it shows only the saved templates – your personal ones ("Only me"), the workspace's and those for all workspaces – without the built-in ones.

If you open the gallery from the **New page** dialog, the page goes where you were creating it – in the chosen space and under the chosen page – with your own templates too. Closing the gallery takes you back to the dialog.

The same goes for your own templates: **Use** leads to the **New page** dialog, where you give the page its own name before it is created. The template's name is only the suggestion.

### Templates of several databases {since=0.14.2}

Some built-in templates create a start page with several [databases](/databases) below it, connected through two-way [relations](/properties-and-formulas#relations). The start page explains how they fit together and links to them; the example records show it in action and are easy to delete.

- **Novel / book project** (Projects): *Scenes* with number, chapter, act, status, point of view, characters, place, plotline and word count; *Chapters* that add up the words of their scenes; *Characters* with role, age, relationships and a picture; *Places & world* – place, building, region, world, object or organisation, nested through **Part of**; *Research* with author, year, link or DOI and a quote, attached to scenes and characters through **Sources**. The board **Plot matrix** shows chapters as columns and plotlines as rows. [Mentions](/links-and-mentions#coloured-mentions) of characters take the colour of their role, scenes that of their plotline.
- **Service desk** (Other): a small ticket system. *Tickets* with a ticket number (SD-1 …), a status with done values, priority, category, assignee, the **Requester**'s e-mail address, contact and devices; locked comments; the views **Open**, **My tickets** and **New and unassigned** and a **Request form** for members only. *Contacts* as a [contacts database](/contacts), *Devices* with type, model, serial number, user, warranty and status. Plus the workflow **When resolved: reply to requester** as a draft. The start page walks you through the setup – see [Set up a service desk](/inbound-email#set-up-a-service-desk). {since=0.14.3}
- **CRM** (Other): *Deals* with stage, amount, probability, expected close date and a **Weighted value** as a formula, linked to *Contacts* (a [contacts database](/contacts)) and *Companies*; plus a [dashboard](/dashboards) with the pipeline value per stage, the forecast per month, won and lost. More in [CRM with Flowplan](/crm#crm-template). {since=0.16.0}

These templates are only created with a connection to the server and are not available as marketplace packages.

### Flashcards as templates {since=0.10.0}

Three built-in templates are [flashcard decks](/flashcards): **Flashcard database** (Knowledge) with one sample card per card type, multiple choice and image occlusion included; **Vocabulary** (Personal) – a word and its translation to type in both directions, accents count, the example sentence as the hint, a study view for lesson 1; **Flowplan keyboard shortcuts** (Knowledge) – “What does ⌘ K do?” and back, the keys for the Mac and for Windows and Linux in columns of their own. On Windows or Linux, choose the column **Windows and Linux** as the front under **Set up cards**.

A deck as a template – built in, saved, exported or from the marketplace, where it sits in its category with the tag **Lernkarten** – brings its card mapping, study views, clozes and image occlusions along, never anybody's learning state.

## Your own templates

::: steps

1. On a page, choose **Page actions → Save as template**.
2. Choose a name, category and visibility:
   - **Only me**,
   - **Workspace**: all members of this workspace,
   - **All workspaces** of the instance,
   - **Public gallery** (administrators only): visible even without an account.

:::

### Templates of a space or of the whole workspace

Like [tags and properties](/page-tags#scope-workspace-or-space), your own template belongs **to a space** or **to the whole workspace**. When saving, **Only in this space** (the page's space) is preset; **In the whole workspace** is saved by owners only (private templates by anyone). What existed before this distinction applies to the whole workspace.

- **The gallery** first shows the templates of the space the new page is created in, and those of the workspace. Opened from **Templates** in the sidebar, that's the space you are in: the open page's space, else that of the page opened last, else the first expanded one. {since=0.9.8} In the filter under **Your templates**, this space comes first as **“…” and workspace**, then every other space the same way – it shows that space's templates and the workspace's – and finally **All spaces**. {since=0.9.8} The page is still created in the current space. A label names the space or “Workspace”. A space's templates are seen only by those who may open it – for private spaces that leaves out the workspace's owners too. {since=0.17.1}
- **Templates for the whole workspace** use only tags and properties of the whole workspace. If the page carries tags or properties of its space, Flowplan names them; **Save** then takes them out of the template (or make them workspace-wide first).
- **Using a template from another space:** if it brings tags or properties of its space, a step asks for each: **map** (to one of the same name or another tag, or a property of the same type, in the target space), **copy** (into the target space, the default without one of the same name) or **remove**.
- **Copy** makes a copy of the template for another space (or the workspace) – with the same step; copied tags and properties are created in the target space right away. **Edit → Applies** moves the template itself there.

Templates store their own copies of the files and stay usable even if the source page is deleted. The page's [tags and property values](/page-tags#tags-and-properties) come along too; new pages from the template get them (missing tags are created). Database templates contain views, records with their content, record templates and the form design. Templates can be renamed, made private or shared and moved to the trash. In the **Template trash**, **Restore** brings a template back, **Delete permanently** deletes it with its files, and **Empty template trash** deletes all you may manage (your own; as an owner all of the workspace; templates for all workspaces only admins). Pages already created are kept. After the [trash period](/pages-and-spaces#trash) (30 days by default) templates in the trash are deleted automatically.

You can publish your own document and database templates to the [marketplace](/marketplace) (**Publish to the marketplace …** in the template's row). Take over templates from the marketplace with **Open in Flowplan** there, or as a `.flowplan-template` file with **Import template**.

### Editing a template's content {since=0.11.5}

Under **Templates**, choose **Edit** on your template, then under **Content**:

- **Edit content** opens a draft – a page made from the template that only you see (not in the sidebar, not in search). Edit it like any page, for databases also views and records. **Save template** writes it all into the template, **Discard** throws the draft away. Opening it again continues the same draft; drafts left untouched are deleted after 7 days.
- **Replace from page …** takes, after a confirmation, the content of an existing page of the same kind as the template's new content. The page itself stays as it is.

Pages already created from the template don't change. Whoever may rename the template may change its content: its creator or a workspace owner.

### Placeholders in page templates {since=0.12.3}

Your own document templates can contain [placeholders](#placeholders) too – like record templates, just without a database. When you create a page from the template with **New page**, Flowplan fills in the values once: in the title, headings, text, tables and callouts, and in text properties. Example: a template “Kickoff {{Customer}}” with the property *Customer* = “ACME” gives the page “Kickoff ACME”.

- **`{{Property}}`** – the value of a [property](/page-tags#tags-and-properties) as the template brings it. Upper and lower case don't matter.
- **`{{Title}}`** is the title you give in the **New page** dialog (without one, the template's name). **`{{Today}}`** (also `{{Date}}`), **`{{Now}}`**, **`{{Creator}}`** and **`{{Me}}`** (whoever creates the page) and **`{{Space}}`** (the new page's space) are built in, and so are the German names (`{{Titel}}`, `{{Heute}}`, `{{Jetzt}}`, `{{Ersteller}}`, `{{Ich}}`, `{{Bereich}}`). If a property has the same name, the property wins.
- In a template's draft (**Edit content**), the **{ }** icon in the bar at the top inserts placeholders at the cursor; there they stay as written.

The same rules as for record templates apply: values appear as plain text, empty properties give empty text, unknown placeholders stay as written. The values are only filled in on creation – if a property changes later, the text stays as it is.

### Property values when creating {since=0.13.2}

If the chosen template carries [properties](/page-tags#tags-and-properties), the **New page** dialog shows a **Property values** section below the template: every property of the template in its order, with the field that fits – text, number, date, select and multi-select (with their options), checkbox, URL, email, phone and person (the members). This works too when you switch templates with **tap to choose another one**.

- Each field already holds the template's value. Leave it as it is and the page gets that value; empty it and the property stays empty. All fields are optional.
- What you enter becomes the new page's property value – before the placeholders are filled, so `{{Customer}}` in the text becomes the customer you enter here.
- Automatic properties (created/edited at, by) are not listed; Flowplan sets them itself.
- An invalid value (say text in a number) is refused, and no page is created.
- With many properties (more than about eight) the section scrolls inside the dialog. Encrypted spaces don't have it – their pages have no properties.

Through the [API](/openapi), `page.create` takes the values in the `properties` field (by property ID or name), and `template.properties` lists a template's properties. Without `properties` everything stays as before.

**Page templates and record templates:** page templates (documents, databases) create whole pages – saved with **Page actions → Save as template**, used from **New page**. Record templates belong to a database and fill new records (see below); you change them with **Edit** in the database.

## Record templates

In a database, **Record templates** opens the templates for records: property values and content are applied to every new record. One template can be the default, so that **New** uses it automatically.

The arrow next to **New** lists the templates (with search from eight on). The pin beside a template makes it the default of this view: **New** uses it there, also in a [linked view](/views), instead of the database's default. On phones, choose under **Template** when adding a record. {since=0.17.2}

A template is made from a record: write the content, then **Save as template**. To change a template, choose **Edit** next to it in **Record templates** – a draft opens as a record; save it with **Save as template** and, under **Save as**, **Replace “…”**. The template keeps its role as default template and in automations. You can delete the draft record afterwards.

### Placeholders

Text in double curly braces is replaced with the record's values when the template is applied – in the title, headings, text, tables and callouts, and in text properties of the template. Example: *“Kickoff {{Company}} on {{Meeting}}”*.

- **`{{Property}}`** – the value of a property of the database. Upper and lower case don't matter.
- **`{{Title}}`**, **`{{Today}}`** (also `{{Date}}`), **`{{Now}}`**, **`{{Creator}}`**, **`{{Me}}`** (whoever applies the template) and **`{{Database}}`** are built in. The German names (`{{Titel}}`, `{{Heute}}`, `{{Datum}}`, `{{Jetzt}}`, `{{Ersteller}}`, `{{Ich}}`, `{{Datenbank}}`) work too. If a property has the same name (say “Date”), the property wins.
- **`{{Space}}`** (also `{{Bereich}}`) is the name of the space the database is in. {since=0.12.3}
- The **{ }** icon next to a record's **Content** (**Insert placeholder**) inserts placeholders at the cursor and lists all properties of the database.

Values appear as in the table: dates in your language and in the property's date format, multi-select joined by commas, relations as the titles of the linked records, people by name, checkboxes as ✓ or ✗. Empty properties give empty text; unknown placeholders stay as written. Values are always inserted as plain text, never as formatting or HTML. Properties only certain people may see stay empty – the text is visible to everyone who sees the record.

Renaming properties is fine: templates remember the property, not just its name. In the draft of a template the placeholders stay as written.

`{{Property}}` in a template is filled in **once**, when the record is created. If the text should follow the property, pick it with `@` under **This record** in the draft: each new record then shows [its own current value](/links-and-mentions). When you write a new template in an ordinary record, a typed `{{Property}}` becomes such a live value too; the **{ }** icon inserts the placeholder. {since=0.17.2}

### A database per record {since=0.12.3}

A template cannot hold a database of its own, but it can hold a [linked database](/views#only-the-records-of-this-record) filtered by *Relation is This record*. Every record you create from the template then shows only its own records of the shared database – each project its tasks, say – and **New** there relates new records to it right away.

### Apply a template to an existing record

In the **…** menu of an open record, or by right-clicking a row, choose **Apply template …**, then the template and what happens to the existing content:

- **Apply only if the content is empty** – if the record already has text, Flowplan says so and changes nothing.
- **Append below** – the template's text goes below the existing text.

Existing text is never overwritten and filled properties stay; only empty properties get the template's values. The previous content is kept as a version, and **Undo** in the notice brings it back. This needs edit rights on the record; the database's workflow rules apply as well. To do this automatically, use an [automation](/projects-and-tickets#automations).

## Duplicate a database {since=0.17.2}

**Duplicate** in a database's `…` menu copies its properties, views, records, record templates and PDF templates along with its settings: when a record is done, the due date, status rules, sprints, SLA, vocabulary, flashcards, compact header and locked comments. Automations come along when they only change or create records of the database; they then act with your rights.

The copy does not take over what shares or connects the database: share links, publications, permissions, webhooks, Git and issue sync, calendars, inbound e-mail, and automations that notify people or create tasks. Its form starts switched off, and AI properties stop updating by themselves. Records and properties you cannot see are left out.

## Public template gallery

Under `/templates`, the built-in templates and all templates with the visibility **Public gallery** are available even without an account, filtered by category, each with a preview. **Use in my workspace** opens the **New page** dialog with the template after signing in – check or overwrite the name, then **Create page**. Only administrators can add their own templates to the gallery.

## Whiteboard templates

On a whiteboard, **Templates** inserts a retrospective, a kanban board, a mind map, a SWOT analysis or a flowchart at the current spot.

Own whiteboard templates can be published to the [marketplace](/marketplace) with the marketplace icon under **Own templates**; uploaded pictures and record cards stay in the workspace.

## Workflow templates

A new workflow page offers six templates – from “Link sub-pages on the overview” to “Webhook → record”. A short assistant asks for the gaps (page, database, property, person …) and creates the draft. See [Workflows](/workflows#how-a-workflow-starts).
