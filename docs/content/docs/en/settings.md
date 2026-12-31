---
keywords: introduction, onboarding, getting started, checklist, sample space, settings, settings level, beginner, normal, expert
---

# Introduction and settings

The introduction after your first sign-in, the “Getting started” list and how to find what you need in Settings.

## The introduction

After creating an account, Flowplan walks you through the essentials once. There are four short steps, one more for administrators {since=0.17.0}; each can be skipped, and everything can be changed later in the settings:

::: steps

1. **Welcome**: language and appearance (automatic, light or dark). {since=0.16.0} Below, you pick a [theme](/workspace-appearance#themes); you can build your own later. {since=0.17.0} With [AI](/ai) on the instance, you also choose **With AI suggestions** or **Without AI**, which switches AI off for you alone. {since=0.16.0}
2. **Set up the instance** (only in an administrator's first introduction): **Who may create an account?** – only people who are invited, or anyone who knows the address. Below is what is still red, such as a missing backup. Set up everything else afterwards ([Set up the instance](/administration#set-up-the-instance)). {since=0.17.0}
3. **Where are you coming from?** **Notion**, **AFFiNE**, **Obsidian**, **Evernote**, **Confluence**, **Google Docs / Word**, **BookStack** {since=0.10.0} or **Start fresh**. When you pick a tool, Flowplan shows step by step where its export is and which file you need, and with **Choose file and import** imports it right into your first space – with progress and result ([Moving to Flowplan](/migrate)). {since=0.9.7} For BookStack you enter its address and an API token instead ([From BookStack](/migrate-office#from-bookstack)). {since=0.10.0} Below, you unfold what the things you know are called here ([Terms when moving](/migrate-glossary)). {since=0.17.0}
4. **What do you mainly use Flowplan for?** **Personal**, **Team & knowledge**, **Projects & tickets**, **Study & writing** or **Something else**. On top of the [calm start](#show-and-hide-features), the answer switches on what goes with it; each answer says what. If you have no [settings level](#settings-levels) of your own yet, it sets that too. Under **Create pages right away (optional)** you pick pages to start with, such as a task list or a team wiki, or make a **sample space** you can remove again at any time. {since=0.17.0}
5. **All set!** The created and imported pages to open and the most important shortcuts. {since=0.17.0}

:::

**Skip introduction** ends it; after the first step it asks first {since=0.16.0}, as do ++Esc++ and ✕. {since=0.17.2} You then keep the calm start. {since=0.17.0} Later, **Settings → Appearance & language → Editor → Show introduction** {since=0.14.1} (or "introduction" in the search with ++⌘/Ctrl K++) opens it again. Accounts that existed before the introduction was added do not see it automatically.

> [!TIP]
> Moving from Notion, AFFiNE, Obsidian, Evernote, Confluence or Google Docs? You can do it in the introduction (step **Where are you coming from?**) and at any time under **Settings → Import & export**. What comes along and how best to go about it is in [Moving to Flowplan](/migrate).

### Getting started in the sidebar {since=0.9.7}

After the introduction, the **Getting started** list waits in the sidebar with its progress ("2 of 6"): **Write a first page**, **Create a task**, **Invite someone** (for owners), **Install the app**, **Try search and commands** and **Import content** – the last one not if you already imported in the introduction. Click an item to get there; only the box ticks it off. {since=0.17.0} Page, task, invitation and import tick themselves once you have done them; the app and the search are reported by the browser, and you can tick any item by hand. After the first item is done, the list folds to one line {since=0.17.0}; you can fold and unfold it any time (the browser remembers it), and it can be hidden for good with **Hide the list**; **Show getting started** in the command palette (++⌘/Ctrl K++) brings it back. If there is a sample space, you can remove it here too. Only people who went through the introduction get the list.

## Settings: overview and search

You open **Settings** in the sidebar. Your personal settings and – if you are an admin – the instance's share one screen: the sidebar with every section on the left, and the start page or the section you opened on the right. {since=0.11.6} Every section has its own link, e.g. `/#settings/notifications`; the instance's sections start with `/#settings/instance/` ([Administering the instance](/administration)).

{{screenshot:settings-home-desktop}}

### The sidebar {since=0.11.6}

At the very top is **Overview**, the start page. Below it come the sections in the groups **Personal**, **Connections**, **Workspace** and **Help & info** – each up to your [level](#settings-levels). Admins then see the heading **Instance – admins only** with **Overview** ([Instance at a glance](/administration#instance-at-a-glance), {since=0.13.0}) and the groups **People**, **Data**, **Services**, **Security** and **Operations**. A dot next to a section means a warning is waiting there. A click on a group's heading folds and unfolds it, **Expand all** and **Collapse all** do so for every group; your device remembers it, the instance's groups start folded, and the group of the open section always stays open. {since=0.12.3} While a section is open, the sidebar has a search field of its own.

### The start page {since=0.11.6}

- **Search** (“Search settings …”): finds single settings in every section, also those above your level (see below) and by everyday words such as “dark mode” or “forgot password” {since=0.17.0}; hits from the instance are labelled “Instance”.
- **For you**: **Account & security** with the address you are signed in with, the kind of account (e-mail, LDAP or SSO) and the way to sign-in & devices and – from level Normal – the **Security check** {since=0.13.0}; **Your setup** with **Theme** {since=0.16.0} (with a small preview that shows your choice right away), **Notifications** and **This device** (offline use here); your storage and your AI quota as rings ([Storage & AI](/account-limits#storage-ai-in-the-settings)).
- **Workspace at a glance**: your role, members and guests, spaces and pages, each a tile leading into **General**, **Members**, **Spaces** and **Import & export** – up to your level. {since=0.13.0}
- **Instance** (admins only): one card with the instance's state – problems and notices, version, uptime – and **To the instance overview**, which opens [Instance at a glance](/administration#instance-at-a-glance). {since=0.13.0}
- **Settings level**: the switch for your [level](#settings-levels).

**On a phone** the search and the list of all sections come first. **Overview**, the first entry of the list, opens the start page's cards; the level is below the list. A single arrow at the top left leads back and says where to. {since=0.17.0}


### Previews {since=0.11.6}

What you set, you see at once: **Appearance & language** shows a sample page, **Notifications** an example message per channel; some sections of the instance preview too.

### On a phone {since=0.11.6}

On a phone the start page is stacked, followed by all sections by group with a dot for warnings. A section opens full screen; **← Settings** takes you back.

## Settings levels {since=0.9.7}

So that not everything is there at once at the start, every personal setting belongs to one of three **levels**: **Beginner** (the essentials to start with – such as language, appearance, name, password, passkeys, the basics of notifications and capturing), **Normal** (most settings) and **Expert** (all of them, also those for developers and advanced use – such as API tokens, webhooks, block extensions or customizing the formatting toolbar). You see the settings up to your level; higher ones are hidden.

- **Switch level:** on the settings start page under **Settings level**. {since=0.11.6} The choice applies to your account on all devices.
- **Marks:** settings with a level of their own carry a sign – a green circle for Beginner, a yellow diamond for Normal, a red triangle for Expert (the tooltip says "Level: …").
- **What is missing:** below a section it says how many settings belong to higher levels ("3 more settings belong to higher levels."); **Show anyway** shows them for now. Sections that lie entirely above your level are left out of the start page and the sidebar.
- **The search finds everything:** settings above your level also appear in the search, with their sign and, for example, "Expert level". When you open one, Flowplan says "This setting belongs to the Expert level." and offers **Switch level: Expert** and **Show anyway**.

New accounts start with the instance's default – **Normal**, unless admins set another one ([Settings level for new accounts](/administration#instance)); the answer in the [introduction](#the-introduction) can adjust it. Accounts that existed before the levels are on **Expert** and so see everything as before. Admins can set a person's level under [Users](/user-management#users). The **Instance**'s sections have no levels: admins always see everything there.

## Symbols at the bottom of the sidebar {since=0.12.1}

You choose which symbols sit at the bottom: under **Settings → Appearance & language → Sidebar & opening → Sidebar** {since=0.14.1} with a checkbox per symbol, or right-click a symbol – a long press on touch screens – and pick **Hide from toolbar**. **Customise toolbar…** in the same menu leads to the setting, **Show all** brings everything back. Applies on all devices.

Hidden places stay reachable through the [quick search](/search-and-notifications). On a phone they are left out under **More** as well; only **Settings** always stays there. If you hide **Settings**, it shows in the workspace menu at the top left. What the workspace hides for everyone (Study, Graph) stays hidden.

**Install the app:** in the browser, a small card at the bottom of the sidebar leads to **Settings → Offline & devices → Apps**. **×** closes it until your next visit; after three closes, or with **“Install the app” hint in the sidebar** off, it stays away. Not in the apps. {since=0.16.0}

## Single-key shortcuts {since=0.17.2}

With speech input, or after a slip of the hand, a single letter can trigger something, such as <kbd>E</kbd> in [Mail](/mail-client). Then switch off **Single-key shortcuts** in the [shortcut overview](/keyboard-shortcuts#your-own-shortcuts) under **Everywhere**: letters, digits and punctuation on their own no longer trigger anything outside text fields, nor does <kbd>G</kbd>, then <kbd>T</kbd>. Combinations with <kbd>Ctrl</kbd>, <kbd>⌘</kbd> or <kbd>Alt</kbd>, the space bar, <kbd>Enter</kbd>, <kbd>Esc</kbd>, the arrow keys and <kbd>Delete</kbd> keep working. Applies on all devices.

## Help and feedback {since=0.13.0}

The **?** at the bottom of the sidebar opens the help menu with **Keyboard shortcuts**, **Documentation** and **Feedback**:

- **Report a bug** opens the bug form on GitHub in a new tab, filled in with the version, browser, operating system and the kind of page you are on (e.g. “database (board view)”) – nothing personal, no title, no address of your instance. Filing the issue needs a GitHub account.
- **Suggest an idea** opens the feature request form with the version.
- **Ask in Discord** leads to the Flowplan Discord.

Below them are **Legal notice** and **Privacy policy**, if the instance has them, and **About Flowplan**. {since=0.17.0}

On phones the three are under **More**, in the quick search (++⌘/Ctrl K++) they are commands. Admins can send feedback to a [form of their own instance](#feedback-goes-to) – **Report a bug** and **Suggest an idea** then open that form, prefilled, and the Discord entry is gone – or turn the entries off. The links under **About Flowplan** always stay.

Using flowplan.org and something isn't working right now? The [status page](https://status.flowplan.org) shows whether there is a disruption or maintenance. {since=0.9.8}

### Feedback goes to

Under **Administration → Maintenance & notices** admins decide where **Report a bug** and **Suggest an idea** lead {since=0.13.0}:

- **Flowplan project (GitHub)** (default): the forms on GitHub and the Discord.
- **A form of this instance:** a form view of a database you can see whose form is enabled ([Forms](/forms)). Text or select properties named **Version**, **Browser**, **Betriebssystem**/**OS**, **Bereich**/**Area** and **Art**/**Type** (option “Bug” or “Idea”) are prefilled. Whoever may not fill in the form – for “Members only”, everyone outside its workspace – gets a notice instead of an error page. If the form disappears (deleted, view removed, disabled), the entries are off and this section says why.
- **Off:** no Feedback entries; the links under **About Flowplan** stay.

The settings file holds the choice, not the form.

## Show and hide features {since=0.11.0}

If you don't need something, hide it under **Settings → Features**. There is a switch per feature: **Flashcards**, **Whiteboards**, **Notebooks**, **Journal**, **Dashboards**, **Workflows**, **draw.io**, **AI**, **More views** (board, calendar, timeline, gallery, chart, feed and sprints – table and list always stay), **Forms**, **Meetings** and **Comments** – the comments switch also hides comments that exist ([Hide comments](/collaboration#hide-comments)).

With **AI** off – by you, for the workspace or for the instance – everything that belongs to the AI goes: in the settings the section **AI**, the AI parts of **Storage & AI** (then **Storage**) and **API & AI assistants** (then **API**, without AI assistants and the tokens' AI permission) and the **Feature assistant**; in the app every AI button and menu, device AI included. {since=0.16.0}

{{screenshot:settings-features-desktop}}

### Building blocks as cards {since=0.13.0}

The features show as 25 cards in five groups ([The building blocks](/feature-assistant#the-building-blocks)). Each card has a picture, one sentence and its switch. **Documents**, **Databases** and **Tasks & reminders** are **always on** and have no switch. New switches:

- **PDF annotation** – **Annotate** in the PDF viewer and the PDF side panel; PDFs that already have annotations stay editable.
- **Calendar sync** – **Subscribe** and **Calendar sync** of calendar views. Needs **More views**.
- **Time tracking** – the **Time** property type and **Time report**.
- **Publishing & public links** – **Publish on the web** and **New link** when sharing.
- **Marketplace & plugins** – templates from the marketplace and **Block extensions**.
- **Email** – the **Mail** tab ([Mail client](/mail-client)). {since=0.16.0}
- **Chat** – the **Chat** section in the sidebar with channels and direct messages ([Chat](/chat)). {since=0.14.0}
- **Calls** – **Start a call** on pages, whiteboards and in conversations ([Calls](/calls)). {since=0.14.0}
- **Scheduled meetings** – **Meetings** in the sidebar and **Plan a meeting** in calendar views ([Scheduled meetings](/scheduled-meetings)). {since=0.14.0}
- **Guest links** – links through which people without an account join a meeting or a running call. Needs **Scheduled meetings** and **Calls**. {since=0.14.0}
- **Appointments** – your booking page under **Settings → Workspace → Appointments** ([Appointments](/appointments)). Needs **Scheduled meetings**. {since=0.17.0}

These four are off in every workspace until its owners switch them on ([Workspace features](/workspace-appearance#workspace-features)). {since=0.14.0}

Hiding deletes nothing, so Flowplan does not ask, even if you already have something of it. {since=0.17.0} A block that needs the one you hide goes with it – Flowplan says so first; switching a block on brings what it needs.

Open a page of a hidden block – a whiteboard from a link, say – and it says **“Whiteboards” is hidden for you.** with **Turn on**. If the workspace switched a block off ([Workspace features](/workspace-appearance#workspace-features)), its card is greyed and locked with **Switched off in this workspace**.

Hover over a card, or move the focus to it, and a short silent animation plays what the feature does; on phones and tablets, tap the picture, and tap again to stop it. With reduced motion (**Animations** or the system's setting) and in data saver mode, the picture stays still. The pictures show the German or English interface – the English one in other languages. {since=0.13.0}

Hidden means: the feature is left out of **New page**, the "/" menu and the formatting toolbar, the quick search, the sidebar (such as **Study**), the home page widgets and **Add view**. With **AI**, every way into the AI goes. **What exists stays:** pages, records and views of that kind – also other people's – still show and open from links, the sidebar and the search, and permissions do not change. The choice applies to your account on all devices.

**Feature assistant → Open assistant** asks a few questions and proposes a set, each feature with its reason; nothing changes until **Apply**. What off means for you, a workspace and the instance is in [Choosing features](/feature-assistant). {since=0.13.0}

New accounts start with the choice admins set ([Features for new accounts](/administration#instance)); as long as you switch nothing, it says **Instance default** there. Once you have chosen yourself, **Default** goes back to it. Accounts that existed before see everything.

{since=0.17.0} **Calm start:** unless admins chose a default of their own, new accounts first see documents, databases, tasks, whiteboards, journal, folders, comments, publishing and AI. Hidden are notebooks, PDF annotation, draw.io, flashcards, workflows, dashboards, forms, meeting notes, time tracking, the marketplace and calendar sync. Switch them on here, through **More features …** in **New page** or in the quick search: “flashcards” finds **Switch on “Flashcards”**. What others share with you opens and can be edited all the same. After the update, existing accounts keep what they see.

If admins switched a feature off for the whole instance ([Features of this instance](/instance-features)), its switch is off and locked, with the notice **Switched off by the administration** – it is then not only hidden: existing pages of that kind open read-only. Your own choice is kept and applies again once the feature is switched on.
