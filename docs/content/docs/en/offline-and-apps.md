---
keywords: offline, no internet, pwa, install, web app, dark mode
---

# Offline and web app

Flowplan runs in the browser, can be installed as an app and keeps working without a connection.

**More on this topic:** [What works offline](/what-works-offline) · [Desktop app for macOS, Windows and Linux](/desktop-app) · [Apps for iPhone, iPad and Android](/mobile-apps) · [Widgets and notifications](/mobile-widgets) · [Capturing, sharing and scanning in the apps](/mobile-capture)

## Work without a connection

Flowplan saves documents in the browser first (IndexedDB) and syncs them with the server once it can be reached. If the connection drops, keep writing; other people's changes are merged when you reconnect.

Without a connection, a small yellow icon sits at the right of the top bar. A tap explains that you see the last saved state; <kbd>Esc</kbd> or a tap outside closes it. Screen readers hear the change {since=0.9.7} and whether the last change is saved. {since=0.18.0} A drop of a few seconds (a tunnel) shows nothing. {since=0.16.0}

**While the server restarts** (an update, maintenance) the reverse proxy answers instead of Flowplan – Traefik for example with “404 page not found”. Flowplan stays on the page you are on and keeps what you type; it is sent as soon as the server is back. Reloading the page in that time opens the stored copy if [offline use](#turn-on-offline-use) is on on this device. {since=0.9.7}

### Turn on offline use

Under **Settings → Offline & devices**, the device also stores the app, the workspace, all readable pages and the records and files you open later. Then you can read pages and databases and edit text without a connection.

- Online, everything comes from the server; the copy only serves without a connection.
- If the sign-in has expired, Flowplan shows the sign-in page online – without a connection, the stored copy still opens.
- The copies contain private content and are removed when you sign out, turn the feature off or another person signs in – they are [not a backup](/storage-and-backups#offline-copies-are-not-a-backup).

**Flowplan asks.** {since=0.9.7} Offline is off on every new device. Every browser and device asks once with a small card – after a new account's [introduction](/settings#the-introduction) only a week later {since=0.17.0} –: **Work offline on this device too?** with **Use offline**, **Later** and **Don't ask again**. The device remembers the answer; **Later** asks again after a week. No card where offline cannot work (such as plain http), in the phone and tablet apps (they ask themselves), for guests, in the demo or with the copy already on.

#### The whole app on the device

The copy holds the whole app – not only the parts you already opened online. The editor, calendar, timeline and gallery views, dashboards, charts, whiteboards, notebooks, math, Mermaid diagrams and the PDF viewer then load without a connection as well.

- **Storage:** about 60 MB on the device (around 18 MB to download), once per version. Flowplan only stores the app's files when the device has enough space.
- **New version:** after an update, Flowplan loads the new version's files with the next refresh; files that did not change are taken over instead of downloaded again. As soon as the new version is stored completely, the old one is removed.
- **Settings → Offline & devices** shows a line like “The app is stored for offline use (version 0.17.0) · 60 MB” – or how many files are still missing.
- If a part is missing without a connection after all, Flowplan shows “Not available offline – try again when you're online” with **Try again** in its place; the rest of the app keeps working, and the part loads by itself once the connection is back. {since=0.17.1} Pages, views and records not in the copy show “Offline, not saved on this device.” and do the same.

#### The copy stays current

While Flowplan is open, it keeps the copy up to date on its own: at start, when the connection comes back, when you bring the app back to the foreground, and every 6 hours. It only loads what changed.

- **New pages** are added; **changed** pages, records and documents are loaded again.
- **Deleted pages** and pages you may no longer read (including a journal behind a PIN) leave the copy together with their records and files.
- Only with too little free storage, or a copy older than 7 days after a failed update, the bottom of the sidebar shows **Offline copy not up to date**. {since=0.16.0}
- When the sign-in has expired, Flowplan does not update – the existing copy stays as it is.

**Settings → Offline & devices** shows the state, for example “Offline copy updated 2 h ago · 312 pages · 85 MB”. **Update now** loads every page again. During a sync it shows the progress instead (“Creating the offline copy … 2 of 3”) and stays visible at the top; the settings that depend on the copy are greyed out until it is done. {since=0.12.3}

Items that cannot be stored are listed there with their pages; the next update fetches them, the rest of the copy is current. If too much is missing (connection dropped), the old date stays until then. {since=0.17.0}

**Also store record contents and files** also stores the documents of all records and the files of the pages, even ones never opened – up to the [storage budget](/what-works-offline#storage-budget) and the device's free space. Without it, only what you opened or [keep offline](/what-works-offline#keep-offline) is kept. Turning it off removes these extras, except what you keep offline. {since=0.11.1}

Without a connection, Flowplan also shows the date of the copy when it is older than 7 days (“Offline copy from Oct 12”).

> [!NOTE]
> Installed as an app (Chrome, Edge, Android), Flowplan also updates the copy in the background while the app is closed, when the browser allows it (Periodic Background Sync). The browser decides whether and how often. Records and files never opened are loaded only by the open app.

### Database records offline

Changes to records without a connection appear in the views right away and are collected on the device. As soon as the connection is back, they go to the server one after another. If the server is briefly unreachable while they are sent (say, during a restart), the changes stay queued and go out on the next attempt instead of being discarded. If someone changed the same record in the meantime, Flowplan merges the changes field by field; if the same field was changed on both sides or the record was deleted, you decide in the conflict dialog.

> [!NOTE]
> A database's schema – properties and views – can only be changed with a connection.

### Offline in the app for iPhone and iPad

The app for iPhone and iPad keeps the offline copy itself – for every instance, self-hosted ones included. (iOS gives apps no service worker for addresses of your choice; in Safari and in the Android app, Flowplan works offline as in the browser.)

- **Turn it on** as everywhere under **Settings → Offline & devices** – per profile of the app. It also says “Stored in the Flowplan app”; state, size, version, **Update now**, **Also store record contents and files** and **Remove offline copies** work as in the browser.
- **Without a connection** – at start or when the instance cannot be reached – the app opens the stored copy: the same page you were on, with the [offline icon](#work-without-a-connection) in the top bar. {since=0.9.7} Pages, databases, records, calendars, dashboards and the editor run from the copy. “Can’t reach Flowplan” only shows when the profile has no copy.
- **Changes offline:** text in documents and changes to records are collected on the device as in the browser and synced as soon as the instance answers again. Then the app switches to the current page by itself – once you are not typing.
- **Kept current:** as in the browser, and every time the app comes to the foreground.
- **Where it is stored:** in the app's container, encrypted until the first unlock after a restart and not in backups. The copy belongs to the profile: **Sign out** in Flowplan and **Sign out and remove the profile** in the app's settings delete it; another profile never sees it.
- **Limits:** files over 25 MB, the PDF viewer and text recognition (OCR) need a connection in the app; at most 2 GB per profile, and the app always leaves 300 MB free. The copy needs a Flowplan server with this offline support (0.7.0 or newer); with older servers the app shows its “Can’t reach Flowplan” screen, as before.

## Install as an app

::: tabs

== Browser on a computer

- **Chrome, Edge**: the install icon in the address bar.
- **Safari on the Mac**: **File → Add to Dock**.

== iPhone and iPad

Share → **Add to Home Screen**. Only this way are push notifications possible there.

== Android

Menu → **Install app**.

:::

The installed app opens in its own window without browser bars.

### Share to Flowplan

When Flowplan is installed as an app on Android (Chrome), it appears in the **Share** menu of other apps. Shared text and links land in a preview; **Save as page** creates a page from it in the chosen space. Without being signed in, you first go to the sign-in and then back to the preview. iOS does not offer this menu to web apps.

The preview asks whether to save **as a page**, **as a record** in a database or – for links – **as a bookmark**. As a record, title, text and link (or the article text) go into the record; the link lands in the database's first URL property, otherwise in the text, and the database's default record template applies. If there is a default capture database (see below), **as a record** is preselected with it. **Include article text** loads the web page on the server and keeps its main text without navigation, ads and scripts (public addresses only).

### Web clipper in the browser

Under **Settings → Web clipper** you find the button **Save to Flowplan**. Dragged into the bookmarks bar, it opens a window on any web page with title, address and selected text – the same preview as when sharing.

### Capture into a database

For an inbox, e.g. with PARA: **Quick capture** on the start page, ++⌘ ⌥ N++, `> capture` in the quick search or – with the installed app – a long press on the app icon → its capture shortcut open a small window. The record lands in the chosen database; without a connection it waits on the device.

**Improve text** below the fields has the [writing assistant](/ai-writing#writing-assistant) improve the spelling and grammar of title and text. **Use** takes the preview; nothing is saved until **Capture**. The AI should keep shorthand such as `#tag` and links; the preview lists changed ones. The button needs a connection and the writing assistant; as in the editor, it runs through the server or [on the device](/ai#on-device-ai-apple).

**Template** picks one of the database's [record templates](/templates#record-templates). **+ Property** sets the new record's properties, as in the [desktop app](/desktop-capture#setting-any-property). {since=0.17.1}

**Into an existing record …** finds a record, such as a project, and adds to its text: **As a task** to its task list (and **My tasks**), otherwise as a paragraph. Shorthand works as [in a page](/desktop-capture#shorthand-in-the-text). {since=0.17.1}

Phones can open straight into capturing: [Capture right on opening](/mobile-capture#capture-right-on-opening). {since=0.9.7}

**Use as default for capturing** (in the window) or **Settings → Web clipper → Capture** sets the database that share, the web clipper and quick capture preselect – per person and workspace. The database's default record template applies, so new records land e.g. straight in the "Inbox" view.

#### Sort the inbox {since=0.13.4}

In your capture inbox, **Sort** shows one item at a time with a suggested destination – from your rules, like last time or by AI –, and the sidebar counts what is still unsorted. How it works: [Sorting the inbox](/mobile-capture#sorting-the-inbox).

### Bookmarks

Bookmarks land in the **Bookmarks** database of the chosen space (older ones: **Lesezeichen**); it is created the first time in your language, with link, website, folder, note, date and "read", and the views All, Cards and Unread. The article text is in the record. **Choose bookmarks file** imports the HTML file that Chrome, Edge, Firefox and Safari create when exporting bookmarks – including folders and dates; existing links are skipped; [Check links](/archive-and-upkeep#check-links) finds dead ones.

## Light and dark

Flowplan follows your device's light or dark mode by itself – also when it changes while Flowplan is open. Under **Settings → Appearance & language → Theme** you pick **Light** or **Dark** instead of **Follow device**. {since=0.16.0} The choice applies per device. Sign-in, public pages and forms, the website and this documentation follow the device as well, the apps also with their own screens and widgets.

**Animations** sets how much moves in Flowplan. *Normal*: menus and dialogs fade in briefly and grow slightly from where they open, side panels and sheets slide in from the edge; opening a page only cross-fades the content area, and the title is in its place at once. *Reduced*: only a short fade, nothing slides or grows. *Off*: nothing moves. Toggles, drag and drop and side panels work the same at every level. If "Reduce motion" is on in your device's settings, animations always stay off. The setting belongs to your account and applies on all devices, including the desktop app and phones. {since=0.9.6}

Under **Editor**, **Always show block handles** shows the handle `⋮⋮` next to every block, not only at the one under the pointer or cursor (see [Working with blocks](/blocks)), and **Show line numbers by default** turns on line numbers for every code block without a setting of its own – both on this device only, like the appearance. **Formatting toolbar** shows or hides the fixed bar above the text; hidden, the text menu carries all formatting (see [Format text](/formatting#format-text)). **Show pages at full width** makes all pages and records opened as a page use the whole width of the window, as if each had [Full width](/pages-and-spaces#page-actions) on. Only your view changes. {since=0.9.6} **Text comments** shows open text comments on wide screens [in the margin beside the text](/collaboration#in-the-margin-beside-the-text) or below the document. {since=0.11.0} **Page comments** puts a page's comments [on the right or above the text](/collaboration#page-comments). {since=0.16.0} These choices apply to your account on all devices.

Below pages and records appear **Related pages**, **Linked from** and **Unlinked mentions**; **Settings → Appearance & language → Related pages and backlinks** turns each off (not shown, not loaded). Per account, on all devices; otherwise the workspace's default (**Settings → Workspace → General**) applies. {since=0.14.1}

**Settings → Appearance & language → Page icon** sets where a page's icon sits: **Above the title** (the default) shows it large above the title, **Next to the title** small to the left of the title on its first line – like a classic document, with less space above the text. This applies to documents, databases, whiteboards, journal days and every other page; a cover stays above it. The choice applies to your account on all devices and only changes what you see: the page's title and icon stay as they are, others keep their own setting, and published pages show the icon above the title.

**Settings → Appearance & language → Editor → What's new after updates** {since=0.14.1} decides whether **New in Flowplan** appears once after Flowplan was updated: **Show all** (the default) shows the notes of every skipped version, **Only breaking changes** appears only when one of them has changes you need to adapt to, and shows only those, **Never** does not show the dialog. The choice applies to your account on all devices, including the iPhone, iPad and Android apps. Whatever you choose, **What's new** opens the latest versions' notes any time: in the workspace menu at the top of the sidebar, with ++⌘/Ctrl K++ → "What's new", under **Settings → Appearance & language** and under **About Flowplan**. Published pages never show the dialog.

After a reload Flowplan opens the workspace that was last open on this device. For this the browser keeps only the workspace's id in the cookie `flowplan-workspace`; an invitation or a link to a page in another workspace takes precedence. Layout widths and the pinned **Ask AI** panel stay in the functional cookie `flowplan-layout`, {since=0.14.3} the device's time zone in `flowplan-zone` (for **My tasks**), each for a year.

## Workflows on the phone

On a phone, a [workflow page](/workflows#phone-and-tablet) shows the status, the on/off switch, the flow as a list, the runs and the approvals; editing happens on a tablet or computer. An approval notification opens the page right at the **Approvals** tab. Workflow pages are not available offline.
