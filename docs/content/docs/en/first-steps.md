---
keywords: start, getting started, account, interface, home page, help
---

# First steps

From signing in for the first time to your first own page: what you do with Flowplan in the first ten minutes.

## Sign in or sign up

You sign in with your e-mail and password, with a passkey (fingerprint, face or device PIN) or – if your organisation has set it up – with **Sign in with SSO** through your organisation's login (OpenID Connect, such as Keycloak, Authentik, Zitadel or Entra ID). The sign-in page offers the way you last used on this device as one large button; **With e-mail and password** opens the form. You create an account with **Create account**, provided the instance allows sign-ups or you have been invited. Afterwards you set up passkeys under **Settings → Account & security**. Everything else is described under [Sign-in](/sign-in). Using the hosted Flowplan at app.flowplan.org? Where your data lives, backups and plans: [Hosted Flowplan](/hosted).

On a brand-new instance you create the first account – it administers the instance. If you are moving or reinstalling, choose **Restore from a backup** there instead ([Restore while setting up](/restore#restore-while-setting-up)).

When you sign in for the first time, Flowplan creates a private workspace with example pages. With single sign-on, your name, e-mail address and – if available – your profile picture come from the login provider. With e-mail and password you upload a picture of your own under **Settings → Account & security** (PNG, JPEG, WebP or GIF, at most 2 MB) or remove it again. {since=0.12.0}

> [!TIP]
> If the instance offers a **demo**, you can try Flowplan without an account. The demo gets its own example workspace and is deleted completely when you end it, sign out or after 45 minutes without activity.

**Language:** Flowplan follows your browser's language. Under **Settings → Appearance & language → Language** pick German 🇩🇪, English 🇬🇧, English (US) 🇺🇸, Spanish 🇪🇸, French 🇫🇷, Hindi 🇮🇳, Korean 🇰🇷 {since=0.17.1}, Polish 🇵🇱, Portuguese 🇵🇹, Brazilian Portuguese 🇧🇷 {since=0.17.1}, Simplified Chinese 🇨🇳, Traditional Chinese 🇹🇼 or Russian 🇷🇺 – it applies on all devices, also to e-mails and push notifications. More: [Languages and translations](/languages).

## The introduction

After creating an account, Flowplan walks you through the essentials in four steps: language and appearance, the move from the tool you used so far, what you use Flowplan for, done. New accounts start calm: you switch on notebooks, flashcards or workflows when you need them ([Show and hide features](/settings#show-and-hide-features)). {since=0.17.0} Every step can be skipped, and afterwards the **Getting started** list in the sidebar helps you on. The steps in detail are in [Introduction and settings](/settings#the-introduction). {since=0.9.7}

> [!TIP]
> Moving from Notion, AFFiNE, Obsidian, Evernote, Confluence or Google Docs? You can do it in the introduction (step **Where are you coming from?**) and at any time under **Settings → Import & export**. What comes along and how best to go about it is in [Moving to Flowplan](/migrate).

The settings open with an overview: one tile per section, grouped into **Personal**, **Connections**, **Workspace** and **Help & info**. The search at the top (“Search settings …”) helps – “passkeys” finds **Account & security**, for example –, and every section has its own link, e.g. `/#settings/notifications`.

Which settings you see depends on your [settings level](/settings#settings-levels): **Beginner**, **Normal** or **Expert**. {since=0.9.7}

## The interface

- **Sidebar** on the left: workspace switcher, search, home, inbox, your spaces with the page tree, and below them templates, media, trash and settings. At the top: **New page** (++⌘ N++) and the search field (++⌘ K++); a section's **+** and **…** show on hover. {since=0.16.0}
- **Home**: recently edited pages, quick starts for a new idea or project, and all pages of your workspace – customizable with widgets (see [Customize your home page](#customize-your-home-page)).
- **Header** of a page: path, share, comments, favourite and the **Page actions** menu (`…`).
- **Path:** workspace → parent pages → page, and for an open record → database → record. Every part is a link (also into a new tab). The path follows the structure, not the way you came. When it gets long, **…** folds the middle – a click lists the hidden levels; on a phone only **…** and the current page remain. Pages you may not read do not appear: guests see the path from the page shared with them.

On a computer, drag the sidebar's right edge to make it wider or narrower (200 to 480 pixels); a double click on the edge restores the original width. Flowplan remembers the width per device. On a phone the sidebar folds away: the icon at the top left opens it, and so does a swipe to the right from the left edge (or **Navigation** in the bar at the bottom). The bar at the bottom also has **Home**, **Search**, **Inbox** and, in the middle, the round **+** for a new page, or a new record on a database (without a label; screen readers call it "New page" or "New record"). {since=0.9.7} On a phone it fills the whole screen, and nothing is left: **× Navigation** in the bar at the bottom, a swipe to the left – the sidebar follows your finger – or Esc leads back to the page; scrolling the page tree does not close it. {since=0.12.1} On a tablet it lies over the current page, which stays visible, dimmed, beside it; swipe it to the left, tap beside it or press Esc to close it. There it has a width of its own over the page, 400 pixels by default; drag its right edge to change it, a double tap restores the default. Flowplan remembers this width per device, separately from the docked width. On an iPad and other tablets the same swipe opens the collapsed sidebar over the page. In Safari the very edge stays Safari's back gesture – there the swipe starts just inside the edge; the arrows at the top left go back. {since=0.9.7} For iPhone and iPad there is also an **app on the App Store**, for Android an **app to download** ([Apps for iPhone, iPad and Android](/mobile-apps)).

### Back and forward

At the top left, next to the sidebar icon, the arrows **←** and **→** take you to the page opened before and forward again. Every place with an address of its own is a step: pages, databases, journal days, whiteboards, a record opened from a database, home, inbox, My tasks, tags, collections, media, trash and the sections of the settings. Dialogs, menus and the search do not count, and closing a record you opened in its database takes you back there without an extra step. Every page and view opens at its top; back and forward take you to where you left it. {since=0.9.6}

- **List:** a right click or a long press on **→** shows the next (up to ten) pages ahead with their icon and title – a click jumps straight there.
- **Recently visited:** {since=0.12.3} a right click or a long press on **←** – on the keyboard the context menu key, ++Shift F10++ or ++↓++ – lists the places visited in this tab – pages, records, settings sections – most recent first, the current one marked. A click goes there through the history, or opens it anew if it left the history. Nothing goes to the server; the [quick search](/search-and-notifications#order-path-and-recently-viewed) shows recently viewed pages too.
- **Keyboard shortcuts:** ++⌘ [++ and ++⌘ ]++ or ++⌥ ←++ and ++⌥ →++ (Windows and Linux: ++Alt ←++ / ++Alt →++ or ++Ctrl [++ / ++Ctrl ]++). While typing, <kbd>⌥</kbd>/<kbd>Alt</kbd> with an arrow moves the cursor as usual; the shortcuts can be changed like all others ([Keyboard shortcuts](/keyboard-shortcuts)).
- **Browser:** the arrows take the same steps as the browser's back and forward buttons and the mouse's side buttons – you can mix them.
- **Desktop app:** also the *Navigation* menu → **Back** / **Forward**, the mouse's side buttons and, on a Mac, swiping on the trackpad ([More from the desktop app](/desktop-app#more-from-the-desktop-app)).
- **Phone:** only **←** is there – a long press shows **Recently visited**. {since=0.12.3} The back gesture (iPhone) or button (Android) goes back too; in the app, with **Swipe from the left edge** on **Back**, a swipe from the right edge goes forward ([Apps](/mobile-apps)).

Short animations show what just moved: cards and rows glide into their new place, bars that move along in the timeline visibly follow, and the target of a jump – from the table of contents, search or a notification – lights up briefly. Moving to another page only cross-fades the content area briefly, and the title is in its place at once {since=0.9.6}; a card from a board or gallery grows into its record (on a phone the record comes up as a sheet). A tap or a key ends such a transition at once, and clicking quickly from one page to the next goes without one. While uploaded images load, they show a blurred preview in their final size and then fade in – nothing below them moves. How much moves is up to you under **Settings → Appearance & language → Animations** ([Light and dark](/offline-and-apps#light-and-dark)). {since=0.9.6} When **Reduce motion** is on in your device's settings, everything moves to its target without motion, and jump targets are only highlighted briefly and still.

## Customize your home page

The home page is yours: **Customise** at the top right (or “Customise home page” in quick search) lets you arrange it from widgets the way you work. On phones everything sits in one column, on tablets in two, on large screens in three or four – the iPhone, iPad and Android apps and the desktop app show the same home page. Widgets of different heights leave no gaps: the first row follows your order from left to right, then each widget moves into the column with the least above it – so next to a tall **My activity**, short widgets such as **Agenda** stack on top of each other. Wide widgets sit under the lowest point of the columns they cover. With the keyboard and a screen reader you still go through the widgets in your order.

![The home page while customizing: a bar with Widget, Appearance, Cancel and Done, a header with a gradient and widgets with handle, arrows, size, settings and remove](/screenshots/home-customize.webp "The home page while customizing: greeting, my tasks, scratchpad, focus & time, agenda and journal today.")

While customizing:

- **Widget** opens the gallery: greeting, recently edited or viewed, favourites, the workspace's pages, my tasks, inbox, journal today, agenda, database view, pinned page, quick capture, focus & time, habits, counter, scratchpad, activity, my activity, this week, links and – for administrators – the instance status.
- **Move**: drag the handle, use the up/down arrows, or the keyboard – focus the handle, then the arrow keys, <kbd>Home</kbd> and <kbd>End</kbd>.
- **Size**: small (one column), medium (two), large (three) or full width. A widget never gets wider than the space there is.
- **Settings** (gear): a heading of your own and what the widget shows – for **My tasks** “Due today and overdue”, “Due today”, “Overdue” or “All open”, from your tasks or the open records of a database view; for the **Agenda** the period (today, 3 or 7 days) and which calendar and timeline views count (also those connected to Google, Microsoft 365 or CalDAV).
- **Appearance**: a header with a colour, a gradient or a page's cover image, an emoji as icon, comfortable or compact spacing, a subtle background (dots, grid, tinted) and a normal or wide page.
- **Done** saves, **Cancel** discards. In the **…** menu you save the home page **for all your workspaces** (otherwise it applies to this one only) or **reset** it.

**My activity** shows how many pages you created and edited – per week, month or year (switchable in the widget), with a chart and the comparison with the same stretch of the previous period. An edited page counts at most once per day, and autosaves don't add to it. Only you see these numbers; Flowplan records nothing new for them and no times – it counts from what is stored anyway (creator, versions, activity log).

{since=0.10.0} **Cards for today** (until 0.17.1 **Due cards**) shows what you can study today in your [flashcards](/flashcards#all-decks-study): the number of cards, new and due ones per deck, your streak and **Study**, which opens all decks. In its settings you choose all decks or certain ones; the numbers are your own.

You tick off tasks right in the widget, habits too; the journal widget adds a few lines to today's entry, and the scratchpad holds whatever fits nowhere else – it saves as you type and is the same on all devices.

Widgets only show what you may see anyway: pages of other workspaces do not appear, journals behind a PIN only show their name, and the home page sees no content of end-to-end encrypted spaces.

What each widget shows and how **Focus & time** works with focus sessions and hours is described under [Home page widgets](/home-widgets).

A page of figures and charts that several people look at together is a [dashboard](/dashboards#dashboard-or-home-page).

> [!TIP]
> Workspace owners can use **… → Set as default for members** to choose the home page new members (and everyone without their own) see. Personal notes are not passed on.

## Your first page

{{screenshot:new-page-desktop}}

::: steps

1. Click **+** next to a space in the sidebar or choose **New page** at the top of the sidebar or on the home screen {since=0.16.0}.
2. Enter a name at the top and choose the kind below it: **Document**, **Database**, **Whiteboard**, **Journal**, **Dashboard**, **Notebook**, **Workflow**, **Folder** {since=0.17.0} or **From a template** (the arrow keys work too). A line below describes the chosen kind, a database or notebook shows its options right there, and **Space** sets where the page is created.
3. **Create page** (on phones the buttons stay above the on-screen keyboard) and start writing. Everything is saved automatically, even without a connection.

:::

In a document, `/` opens the block menu: type `/h2`, `/todo` or `/table` and press Enter to insert. How the editor works in detail is explained under [Documents and the editor](/documents).

## Find instead of search

++⌘ K++ (Windows/Linux: ++Ctrl K++) opens the quick search across titles, text, database records, comments and even the content of uploaded PDFs and Office files. More under [Search, inbox and push](/search-and-notifications).

{{screenshot:search-palette-desktop}}

## Where to go next

- [Pages and spaces](/pages-and-spaces): page tree, favourites, moving and trash.
- [Databases](/databases): tables, boards, calendars and more from the same records.
- [Collaboration and comments](/collaboration): write together, comment, mention.
- [Chat](/chat), [Calls](/calls) and [Scheduled meetings](/scheduled-meetings): working together as a team. {since=0.14.0}

## Help and community

Questions, ideas or just saying hello: in the **[Flowplan Discord](https://discord.gg/bCEdB6MPrR)** users and admins help each other. Bugs and feature requests are best filed as [GitHub issues](https://github.com/yannicschuller/flowplan/issues), so nothing gets lost.

### What fits Flowplan

Ideas are always welcome, big ones too. Flowplan wants to be one open-source workspace for everything you write, plan, learn and talk about: documents, databases, whiteboards, journal, flashcards, chat and calls in one place. The ground rules:

- **Your data is yours:** self-hosted in one container or hosted in Germany, exportable at any time, no lock-in.
- **Privacy:** no tracking, no ads; AI is optional and only uses what you allow.
- **Usable by everyone:** in the browser, on the phone and offline, with the keyboard and screen readers.

If an idea doesn't fit, you'll get an honest answer, and often there's another way to get there. Better one idea too many than one too few.

### About Flowplan

**Account in the workspace menu:** the workspace name at the top shows who is signed in, the workspaces, **Create workspace**, in the app **Switch profile …**, **Settings**, **Workspace settings**, **What's new** and the theme; **Sign out** comes last, in red. **Legal notice**, **Privacy policy** and **About Flowplan** are in the **?** menu, or here on phones and while the **?** is hidden. {since=0.17.0}

**Settings → Help & info → About Flowplan** (`/#settings/about`, also in the **?** menu and with ++⌘/Ctrl K++ → “About Flowplan”) shows:

- **Version:** the running version, the commit and the build date; for our Docker images also whether it is a **beta** (`:beta`) or a **release**. Admins also see here when a newer version is known. Best mention the version when reporting a bug.
- **What's new:** opens the release notes of the latest versions (see [What's new after updates](/en/offline-and-apps#light-and-dark)).
- **Licence & source code:** Flowplan is free software under the GNU AGPL-3.0 – with links to the licence text and to the source of the code running on this instance.
- **Links:** website, documentation, Discord and “Report a bug” (GitHub issues).
- **Support Flowplan ♥:** a link to GitHub Sponsors. It never appears in the iPhone, iPad and Android apps (app store rules); admins can hide it with `FLOWPLAN_HIDE_SPONSOR=true` ([Configuration](/configuration-storage#legal-and-interface)).

The search finds the page with “About”, “Version”, “Licence”, “Source”, “Support” or “Sponsor” (and the German words). The sign-in page also names the licence (AGPL-3.0) and the source code at the bottom.
