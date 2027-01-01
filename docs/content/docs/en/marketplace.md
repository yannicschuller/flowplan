---
keywords: marketplace, share templates, community, publish
new: checking-an-import 2026-11-12, flashcard-decks 2026-11-19
---

# Marketplace

In the **Flowplan Marketplace** (marketplace.flowplan.org) people share what they built in Flowplan: document and database templates, workflows, whiteboard templates, appearances, themes and rules for automatic links. Browse it and take templates over into your instance with one click – or publish your own. The templates that come with Flowplan are there too (public domain, CC0).

Browsing and taking over need no marketplace account. To publish, you sign in there with GitHub or an e-mail link. Every submission is reviewed before it becomes public.

## What you can share

| Kind | Where in Flowplan | Who may publish | What taking it over creates |
| --- | --- | --- | --- |
| Document and database templates | Template gallery → **Your templates** | whoever created the template, owners | a template in the gallery (for the workspace, a space or only you) |
| Workflows | Head of the workflow page (**Marketplace** icon) | whoever may edit the workflow | a new workflow page – **paused, as a draft** |
| Whiteboard templates | Whiteboard → **Templates → Own templates** | whoever created the template, owners | an own whiteboard template of the workspace |
| Appearance | Settings → **Appearance** | owners | replaces the workspace's appearance (with its typefaces) |
| Automatic links | Settings → **Automatic links** | owners | the rules are added to the existing ones |
| Themes {since=0.16.0} | Settings → Appearance & language → **Themes** | whoever may edit the theme (your own: you, the workspace's: owners, the instance's: admins) | a theme for you (**Only for me**) or the workspace (owners) – applied only once someone chooses it |
| Flowlets {since=0.16.0} | Settings → **Block extensions** | whoever manages the Flowlet | a [Flowlet](/flowlets) of the workspace – only with a valid signature, see [Flowlets](#flowlets) |

Guests never publish anything.

## Publishing

::: steps

1. Choose **Publish to the marketplace …** on the template, the workflow or in the settings.
2. In the dialog, check the title in German (optional) and English {since=0.9.6}, the summary (German and English), category, tags and language, and add up to **four preview pictures** (PNG, JPEG or WebP, 1 MB each at most). For documents and databases a screenshot pays off – Flowplan doesn't create one itself.
3. Submit directly or **Open in the marketplace**: Flowplan builds the file, opens the marketplace's submit page in a new window and hands it over there. You sign in, choose the **licence** (default CC BY 4.0, also CC0 and MIT), confirm that you hold the rights to the content and submit.
4. Or **Download as a file**: upload the `.flowplan-template` file on the submit page yourself.

:::

The marketplace shows visitors the title in their language – switch between **DE** and **EN** at the top right. That is why every template needs an English title; Flowplan fills the field of your interface language with the page title, and you add the other one. With the next Flowplan version the English title becomes required; until then the marketplace still accepts packages from older versions without one and shows the German title. {since=0.9.6}

### Submitting straight from Flowplan {since=0.16.1}

::: steps

1. Choose **Connect …** in the dialog. A small window of the marketplace opens: sign in there, check the address of your Flowplan and choose **Allow**. You do this only once.
2. Back in the dialog, choose the **licence** and confirm that you hold the rights to the content.
3. Choose **Submit for review**. **View the submission** then leads to the state of the review.

:::

The permission is for new submissions only, for 90 days and only in this browser. **Disconnect** in the dialog, signing out of Flowplan or **Remove** in the marketplace under **My submissions → Connected Flowplans** ends it earlier. New versions are still submitted in the marketplace.

Submitting directly works from a Flowplan with an https address (http only on your own device or in a private network). If the marketplace doesn't accept it, Flowplan opens the submit page instead; in the apps you save the file.

### Submitting from a GitHub repository

If you maintain templates on GitHub, you don't have to upload every version by hand:

::: steps

1. Attach the `.flowplan-template` file to a release in your public repository.
2. Sign in to the marketplace with your GitHub account, choose **Submit**, enter the repository as `name/repository` and choose **Fetch package**. The marketplace takes the file from the newest release; if there are several, you pick one.
3. Check the details and submit.

:::

For a new version, create a new release and choose **Update from GitHub** on the template under **My submissions**. Every version is reviewed before it appears; the marketplace never submits anything by itself. The template's page names the repository and release as its **Source**.

The repository has to belong to your own GitHub account, not to an organization. Pre-releases don't count.

What is never included: a workflow's credentials, runs and webhook addresses, the address of your instance, names of people, pictures uploaded to a whiteboard (only pictures with an https address go along) and record cards. A workflow's references to pages and databases are matched by name on import or stay empty. For appearances with own typefaces: only publish typefaces whose licence allows passing them on.

All templates also leave what concerns people here: mentions of people become the plain text “@Person”, so tasks in documents lose who they are assigned to (the due date stays), comments and their highlights are not included, and neither are the ids and e-mail addresses of members – not even in the text. Database templates also leave out who created or changed a record, values of person properties and page properties of the type person. People a workflow names (recipients, approvers) go along without their names and are chosen again on import or stay empty. Links to pages are kept. The dialog says how many details that is. {since=0.11.0}

## Flashcard decks {since=0.11.0}

In the marketplace a [flashcard deck](/flashcards) is a database template – saved with **Save as template** and then published like any other. It takes along: properties, views (the study views too), the card mapping with the card types and the records with their pictures, clozes and [image occlusion masks](/flashcards-occlusion). **Never the learning state:** reviews and FSRS values belong to the people who studied. The dialog says so under **Learning progress and reviews are never included**.

For the template's page Flowplan adds a few **sample cards** – one per card type, at most five, as plain text, for image occlusion with the picture and its masks. The marketplace shows them under **Sample cards** with front and back side by side, along with the number of cards and records and the card types. A picture appears there only if it is uploaded to the template as PNG, JPEG or WebP; the built-in decks show their masks without the picture.

When you take a deck over, the preview names it with its cards. A template is created; a deck made from it starts with **new cards** – for you and everybody else in the workspace.

Older Flowplan versions from 0.10.0 take such decks over too, just without the card preview; even older ones refuse the template with “Template content is invalid.” because they don't know the study view.

## Taking over

::: steps

1. On a template's page in the marketplace, choose **Open in Flowplan**. Without a saved instance it says **Open in app.flowplan.org** – for the hosted Flowplan one click is enough. For your own instance, choose **Use your own instance …** and enter its address once (e.g. `https://flowplan.example.org`); from then on the button says **Open in flowplan.example.org**, and **Change instance** brings the field back. The address stays in your browser only.
2. Flowplan opens in a new window and receives the template. If you're not signed in, sign in first – the template waits in your browser meanwhile (up to 24 hours).
3. A preview shows the title, kind, author, licence and **what will be created**. For workflows you see every node, the external services it talks to, whether it uses AI steps or sends e-mail – and what you need to set in the editor after the import.
4. Choose the workspace and space (for workflows also the parent page) and **Take over**.

:::

When you come to the marketplace from Flowplan – via **More templates in the marketplace** in the template gallery, **Open the marketplace** under **Settings → Import & export**, or when publishing – the marketplace remembers your instance by itself and briefly shows **Instance saved: <address> · change** once. You don't have to type the address at all.

Workflows always arrive **paused, as a draft**. Check them, fill in what's missing and activate them yourself.

Take over a downloaded `.flowplan-template` file under **Settings → Import & export → Template from the marketplace**, or in the template gallery with **Import template**. Or just drop it anywhere in Flowplan: the preview opens, for Flowlets too. Only in chat, mail and comments it stays an attachment. {since=0.18.0}

Flowplan checks every file again itself: size (25 MB at most), the file's structure, paths, compression and the content of each kind – just like an import from another instance.

## Checking an import

Before a submission goes public, the marketplace team checks it in flowplan-admin in two ways: a **security scan** looks for risky content in the package – such as executable files, scripts in documents or attachments, credentials, personal data or workflow steps that call internal addresses –, and an **import test** runs the import in a test workspace of its own on a Flowplan instance. A package with a blocking finding is only published when the team gives an explicit reason.

You can run the import test yourself too: `POST /api/marketplace/check` tells whether a package would import on your instance.

1. Flowplan reads the package exactly like the import: size (25 MB at most), ZIP safety, `template.json`, the kind's format.
2. Then a **dry run** in the workspace: the kind's import runs inside a database transaction that is always rolled back – the template and a page made from it with its properties, views, records and attachments, the whiteboard template, the appearance with its typefaces, the link rules. That also catches errors that only show when things are created (duplicate ids in a database, storage). Workflows are read, matched against the workspace and validated, but not created.

Nothing stays behind: no page, no file, no log entry, no webhooks or notifications.

```bash
curl -X POST https://flowplan.example.com/api/marketplace/check \
  -H "Authorization: Bearer fp_…" \
  -F file=@template.flowplan-template -F workspaceId=<workspace ID>
```

- `workspaceId` (optional): the workspace of the dry run – you must be a member (not a guest); templates need edit rights, the appearance and link rules owner rights. Without it Flowplan uses a workspace you own, otherwise one you can edit.
- `dryRun=0`: only read, no dry run.
- The answer is 200, also when the package would not import, with `ok: true|false`, `kind`, `creates` (what would be created: `templates`, `pages`, `fields`, `views`, `records`, `files`, `nodes`, `items`, `fonts`, `rules`, `theme`), `errors` and `warnings` (each `code`, `de`, `en`, maybe `at`) and `dryRun` (`ran`, `rolledBack`, `ms`).
- Limits: 25 MB per package, 30 checks in 10 minutes per person. When the marketplace is switched off, the endpoint answers 404.
- API tokens need the permission **Marketplace check** (see [API and webhooks](/api-and-webhooks#api-tokens)).

**For flowplan-admin:** create a test workspace in an account of its own, a **Read only** token with **Marketplace check** there, and set the address, the token and the workspace ID as `MARKETPLACE_IMPORT_CHECK_URL`, `MARKETPLACE_IMPORT_CHECK_TOKEN` and `MARKETPLACE_IMPORT_CHECK_WORKSPACE` in flowplan-admin.

## Flowlets {since=0.16.0}

A [Flowlet](/flowlets) is code that runs in your pages, so the rules are stricter than for templates.

**Publishing:** under **Settings → Block extensions**, choose **Publish to the marketplace …** on the Flowlet's card. The active version goes along with all its files; they become public, source included. The marketplace team sees files, permissions and network origins before it approves. Only then does the marketplace sign the version.

**Installing:** choose **Open in Flowplan** on the Flowlet's page. Flowplan checks the file itself and shows who published it, what the Flowlet asks for and what happens in the chosen workspace. Owners and groups with the permission **Create Flowlets** may **Install** it. The Flowlet loads only once someone [approves its permissions when inserting it](/flowlets#insert-approve-and-bind); network origins also need the administrators' permission.

**Updating:** new versions never come by themselves. **Look for updates** {since=0.18.0} above the list asks the marketplace about all Flowlets at once; when there is something, the card shows **New version available**, and **Get the new version** opens the preview. **Open in Flowplan** on its page in the marketplace gets it too. It is then in the list, marked **Update**, and loads once you activate it. If it asks for more than before, it needs a new approval.

**Check every day** {since=0.18.0} is off until an owner switches it on. The server then asks once a day and tells the workspace's owners about each new version once, in their inbox. It only fetches the public list of all Flowlets: the marketplace does not learn which ones you use. When you get a version, your browser downloads the file.

Flowplan refuses:

- Flowlets without the marketplace's signature – also your own file from **Download as a file**. Upload your own Flowlets as a ZIP.
- Files changed after signing, and signatures for another Flowlet, another version or somebody else.
- Versions older than the newest one ever installed in the workspace.
- Updates by somebody other than before.

> [!ADMIN]
> `FLOWPLAN_MARKETPLACE_KEYS` sets which keys the instance trusts (see [configuration](/configuration)). When the marketplace changes its key, list both for the transition. A marketplace of your own needs its own key.
>
> When the marketplace withdraws a Flowlet, it no longer hands it out; installed copies stay, because Flowplan only looks for newer versions there. **Block** under **Settings → Instance → Extensions & domains → Flowlets** switches it off in every workspace and keeps it from being installed again.

### Official Flowlets

Seven Flowlets come from Flowplan itself. Find them in the marketplace with the filter **Official only**; none of them uses the network.

| Flowlet | What for | Where the data is |
|---|---|---|
| Decision matrix | rate options by weighted criteria, with a ranking | in the block |
| Retro board | collect cards in columns and vote on them | in the block |
| Habit tracker | tick off day by day, with a weekly goal and a streak | in the block |
| Eisenhower matrix | open tasks by important and urgent; moving one changes its priority and due date | database, fits the template **Task list** |
| Budget overview | planned and actual per category | database, fits the template **Budget planning** |
| Absence planner | who is away in which month | database with **Person**, **Von** (from), **Bis** (until) and **Art** (kind) |
| Custom calendar | weeks, months and years of an invented world, with events on them | the calendar in the block; events optional, from a database with **Ereignis** (event) and **Tag** (day, a number) |

If your database's properties have the names of the template (German, such as *Priorität*), Flowplan matches them by itself when you connect it. Otherwise choose them under **Data sources**.

## Privacy

- **Your instance never connects to the marketplace.** The hand-over runs in your browser between the two windows; Flowplan only sends to the configured marketplace address and only accepts something from there.
- The marketplace's server doesn't learn your instance's address – unless you [submit directly](#submitting-straight-from-flowplan): with **Connect …** it stores the address with your marketplace account until the connection ends. {since=0.16.1} Flowplan adds it to its marketplace links only after the `#`, a part browsers never send to a server; the marketplace keeps it in your browser and removes it from the address bar right away. It only counts anonymously how often a template was downloaded or opened in Flowplan – without IP addresses and without cookies for visitors.
- When you publish, only the file you saw in the dialog goes to the marketplace.

## Switching it off

> [!ADMIN]
> Administrators switch the marketplace off for the whole instance under **Settings → Instance → Extensions & domains → Marketplace**. Flowplan then shows no marketplace buttons and accepts no templates.

The environment works too: `FLOWPLAN_MARKETPLACE_URL=off` switches the marketplace off, another address (e.g. a marketplace of your own) replaces `https://marketplace.flowplan.org`.
