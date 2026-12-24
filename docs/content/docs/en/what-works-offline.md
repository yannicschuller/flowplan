---
keywords: offline, no connection, backup, offline copy not a backup, server loss, server down, sync, storage budget, keep offline, persistent storage, no internet, airplane mode, journal offline, new page offline, upload offline, not yet synced, picture offline, template offline
---

# What works offline

What you can edit and create without a connection – and what has to wait for one.

## Without a connection {since=0.10.0}

Offline you keep working with what the device has – in the browser with [offline use](/offline-and-apps#turn-on-offline-use) turned on, in the desktop app and in the apps for iPhone, iPad and Android:

- **Pages and records** in the offline copy open; you edit text in documents and the properties of records.
- {since=0.16.0} **Record deleted elsewhere:** if someone deleted a record you changed offline, **Create as a new record** in the conflict dialog brings it back as it was on this device – with its title, all properties and your change.
- **New records** in a database – **New row** in the table, a new card on the board – appear at once and are created once the connection is back (see [Database records offline](/offline-and-apps#database-records-offline)). [Quick capture](/offline-and-apps#capture-into-a-database) waits on the device as well. {since=0.11.1} A new record's **content** opens as an empty document you can write in right away; the text goes to the server right after the record. **Record versions** and **Save as template** are there once the record has synced. If the device has no room left, the content shows "Only in this window – no room on the device": the text then reaches the server as long as the window stays open until the connection is back.
- {since=0.11.0} **New pages:** documents (sub-pages too), databases, whiteboards and notebooks you create offline through **New page** as usual – see [Creating offline](#creating-offline).
- {since=0.11.0} **Pictures and files** in documents – new and existing pages – up to 25 MB per file wait on the device and are uploaded as soon as the connection is back.
- **Today's journal entry:** **Today** in the sidebar, the **+** next to a journal, **Today** on the journal page and the day picker open the day – its stored page when the offline copy has it, otherwise an entry on this device. The top bar then says "Offline draft – created once the connection is back". What you write there stays on the device, also when you close the app. As soon as the connection is back, Flowplan creates the day as usual – with its template and carried-over tasks – and adds your text to it; the day's page opens in its place. See also [Journal](/journal).
- {since=0.10.0} **Flashcards:** decks you studied in the last 14 days you keep studying offline; the ratings wait on the device ("2 ratings are waiting for the connection") and go to the server with the connection ([Studying offline](/flashcards-app#studying-offline)).

## Unsent changes {since=0.16.1}

What you write without a connection in documents, records, whiteboards, workflows, notebooks and drawing blocks stays on the device and is sent as soon as the instance answers again – also while the page is closed, and after a reload or a restart of the app. Flowplan only has to be open.

Until then the cloud **Not sent** at the top shows the number of pages. A click shows which ones they are and what they wait for; **Send now** tries at once.

- **Locked page:** The changes wait until you unlock the page.
- **Page deleted, read-only by now, or replaced by another version (whiteboard, workflow):** The changes stay in the list with the reason. **Copy text** saves the text of a document, **Discard** deletes the changes from the device. If the page comes back from the trash, they are sent after all.
- **Signed out, or signed in with another account:** The changes wait on the device until you sign in there with your account again.

## Creating offline {since=0.11.0}

**New page** opens without a connection too. A **document**, a **database**, a **whiteboard** or a **notebook** is then made on this device:

- The new page opens at once and is in the sidebar – with a small cloud and, at the top, the note **Not yet synced**. You write, add records to the new database, draw on the whiteboard or in the notebook, rename the page and add sub-pages below it. Everything stays on the device, also when you close the app.
- **From a template:** the built-in templates – say, Meeting notes or Project plan – work offline; their content comes with the app. Saved templates, surveys and the marketplace need the connection; offline they are greyed out in the gallery.
- **Pictures, files and PDFs** you add as usual (paste, drag in, through the menu). A picture shows its copy on the device at once. Up to 25 MB per file and 200 MB in all wait on the device; bigger files need the connection.
- **As soon as the connection is back**, Flowplan creates everything on the server in order: first the page, then its pictures and files, then its content, its records and sub-pages. The cloud goes away, and the page is there for everyone with access. A document gets its pictures only once they are uploaded – others never see a picture the server does not have yet.

The server checks permissions when it creates them. If it refuses a page – the space was deleted meanwhile, you may no longer create pages there –, everything made in it fails along: records, sub-pages, pictures. The page then carries a red warning sign and the reason at the top. Its content stays on the device: **Try again**, **Copy text** or **Discard**. A picture that could not be uploaded you can keep with **Save file**.

> [!NOTE]
> Journals, dashboards and workflows, pages in [encrypted spaces](/encrypted-spaces), databases with AI and notebooks from a PDF need the server – offline, **New page** says so when you create them.

## Only with a connection {since=0.10.0}

Some things need the server. Offline Flowplan then says **Needs a connection – you're offline right now.** instead of doing nothing:

- {since=0.11.0} new journals, dashboards and workflows, pages in encrypted spaces, new spaces and collections
- saved templates and duplicating a page
- {since=0.11.0} uploading files over 25 MB, covers and page icons, pictures on whiteboards and in notebooks, PDFs into notebooks
- imports (export ZIP, Notion, BookStack, Jira, Trello and others)
- answers through a database's form
- changes to a database's schema (properties and views)
- {since=0.10.0} creating flashcards with AI, the Anki import and exporting cards (CSV, Anki package)

## Offline storage {since=0.11.1}

How much room the [offline copy](/offline-and-apps#turn-on-offline-use) takes on a device, what is stored first and how it stays for good.

### Storage budget {since=0.11.1}

The **storage budget** under **Settings → Offline & devices** sets how much room record contents and files may take on this device at most: **200 MB**, **1 GB**, **2 GB**, **5 GB** or **10 GB**. Pages and the app itself do not count; they are always stored. Without **Also store record contents and files**, only what you [keep offline](#keep-offline) counts; what you opened then stays outside the budget, as before.

- **Default:** 2 GB in the desktop app, 200 MB in the browser and the installed web app. The app for iPhone and iPad offers 200 MB and 1 GB, as it takes at most 2 GB for a profile's whole copy.
- The choice applies to this device and this profile only (in the browser: this browser). A bar shows how much of it is used.
- The device's free space limits the budget as well: Flowplan always leaves some room free.
- A smaller budget frees what is over it with the next update – first what you do not keep offline.

In the desktop app 1.5.0 and newer, as long as you choose nothing here, its room under **Settings → Offline** applies (500 MB unless you change it there); **500 MB** is now one of the choices here too. {since=0.14.3}

### Storage per space {since=0.11.1}

Below the budget, a table shows for every space how much room its **pages**, **records** and **files** take on the device, and how much is left in the storage budget. The numbers come from the last update.

### Stored permanently {since=0.11.1}

When you turn offline use on and at every start, Flowplan asks the browser to keep the copy for good. **Storage on this device** shows the answer: **Stored permanently**, or **May be cleared by the browser when space runs low** – then the browser may remove the copy when storage gets tight. The browser decides; Firefox asks once, Chrome and Edge decide by themselves, usually yes for an installed app. The app for iPhone and iPad keeps its copy for good anyway.

### Keep offline {since=0.11.1}

**Keep offline** also stores the record contents and files you have never opened for a space, a page with all its sub-pages or a database – for example the knowledge base and a study project with its PDFs on the laptop, but not the family archives.

- **Turn it on:** in the `…` menu of a space in the sidebar, or in the `…` menu of a page or database, **Keep offline**. Spaces can also be switched in the table [Storage per space](#storage-per-space) under **Settings → Offline & devices**; the pages and databases you keep are listed there too, with **Stop keeping offline**. The entry is there while offline use is on on the device.
- **First in the budget:** what you keep offline goes into the storage budget before everything else. When the budget is full and **Also store record contents and files** is on, it makes room by dropping other record contents and files (they come back the next time you open them with a connection). The rest stays as before: what you opened, and with **Also store record contents and files** everything else while there is room.
- **Only what you may read:** Flowplan loads the records and files with your permissions; other people's private records and properties you may not see stay out.
- **Turning it off:** with the next update, the records and files that were on the device only because of it go – opened ones too; they come back the next time you open them. Changes you made offline and have not sent yet always stay.
- The selection applies to this device and this profile only – it is about its storage. Signing out or **Remove offline copies** deletes it with the copy.
- **Encrypted spaces** stay online-only: there **Keep offline** is greyed out with the note “Encrypted spaces stay online-only.”

In the desktop app 1.5.0 and newer, **File → Available Offline** switches **Keep offline** for the page in front; while offline use is still off, Flowplan first offers to switch it on. The app also keeps the pages you used last with their records and files – after your own and before everything else; pages it no longer needs go with the next update. {since=0.14.3}

New records and files of a kept space are loaded by the open app when it updates; the update in the background ([in the background](/offline-and-apps#the-copy-stays-current)) only refreshes what is already on the device.

## The copy is not a backup

The offline copy serves you while the server cannot be reached – it does not replace a backup. It goes when you sign out or another person signs in, a new server at the same address shows its sign-in page instead of it, and Flowplan cannot restore an instance from it. If the server is lost, only an off-site backup brings the data back: see [Offline copies are not a backup](/storage-and-backups#offline-copies-are-not-a-backup) and [Restore](/restore).

## Export the offline copy {since=0.15.0}

If the server is gone – shut down, deleted, no longer reachable –, **Settings → Offline & devices → Export the offline copy** rescues what this device has offline as a ZIP. It needs no connection; the server is not asked.

- **Documents and journals** as HTML files (`pages/`), **databases** as CSV with the properties and records you see (`databases/`), plus the documents of the records stored on the device. Links to other exported pages and to files point into the ZIP; `index.html` shows the page tree.
- **Files** these contents refer to, when they are stored (`files/`).
- **What had not reached the server** (`pending/`): waiting, failed and conflicting record changes, pages made offline, files added offline and unsent changes to documents and whiteboards, raw (Yjs updates per page and generation).
- **Not included:** encrypted spaces, pages behind a PIN or a protection, whiteboards, notebooks, dashboards, workflows and flashcard study data. `README.txt` lists them and everything missing – the copy is only as complete as what the device had stored.

Only your own copy of the workspace you are signed in to can be exported. In Chrome and Edge you choose where the file goes, and it is written straight there; a copy larger than 4 GB puts its first part there and downloads the others. Other browsers download it, in parts of at most 500 MB. The app for iPhone, iPad and Android hands it to the share menu in parts of at most 100 MB. Every part has its own `README.txt`; a single file larger than a part is left out and listed there.
