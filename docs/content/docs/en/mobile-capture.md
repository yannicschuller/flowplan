---
keywords: capture, siri, shortcuts, share sheet, scan, spotlight, ipad, handoff, apple calendar
---

# Capturing, sharing and scanning in the apps

Capture notes, tasks and voice notes quickly, share from other apps, scan documents – and what the apps on iPhone and iPad can do on top.

## Capture, Siri, Control Center

Every way leads to the app's capture screen: type a note or task, record a voice memo (keeps recording with the screen locked; transcribed when your instance can) or take/choose a photo.

| Way | What it offers |
| --- | --- |
| **Quick capture widget** | Note, task, voice memo, photo – into the place chosen in the widget |
| **Siri and Shortcuts** (English, German, French) | "Add a note to Flowplan" (into your capture inbox), "Add a task to Flowplan", "What's on today in Flowplan", "What's due today in Flowplan", "Open a page in Flowplan", "Search Flowplan", "Start the timer in Flowplan", "Stop the timer in Flowplan", "Record a voice memo in Flowplan", "Start focus in Flowplan" |
| **Control Center and the Action button** (iOS 18) | New note, Quick capture, Today's tasks (shows how many are due), Voice memo, Start focus, Timer (a switch) |
| **Long-press the app icon** (iPhone, iPad) | Inbox, My tasks, Search, New note, Switch profile. The iPhone shows the first four of them, *Switch profile* when signed out. |
| **Long-press the app icon** (Android) | *New note* and *New task* (always there, even before the first sign-in), then the **pages you opened last**, Inbox, My tasks, Search, Voice memo and Switch profile. Most launchers show four of them; every shortcut can be dragged to the home screen. Shortcuts to pages of another profile are greyed out until that profile is active again. |
| **Android Quick Settings** | "New note" and "Quick capture" tiles (also from the lock screen), **Timer** (starts or stops the timer). From Android 13, **App settings → Widgets → Add “Quick capture” to Quick Settings** adds the tile with one tap; otherwise use the pencil of Quick Settings. |

**Quick capture** (tile in Android's Quick Settings) opens the app's capture screen, into the **inbox** ([your default capture database](/offline-and-apps#capture-into-a-database)) or, with **Save to**, another target. Files come through **Share** (below).

**Shorthand when capturing** {since=0.14.1}: the app's capture screen reads tasks like **My tasks**: "tomorrow 3pm", "every Monday" or "!1h" show as 📅, 🔁 and 🔔 under the title and become due date, repeat and reminder on saving. A date in the text turns **Due today** off. **Save to** searches all targets and remembers the last one. With the next app version it also finds existing database records by title; the task, note or photo then goes into their text (server 0.17.1). Closing it unsaved then keeps a draft. Quick capture in the app (⌘⇧N or Ctrl+Shift+N) opens it too. Offline, captures wait on the device until you are online. With the next app version, tapping "Waiting on this device" lists them, and each one can be discarded.

**#tag, @person, !priority and >record** {since=0.14.2}: as in the [desktop app](/desktop-capture#shorthand-in-the-text), it also shows what the chosen target takes – 🏷️ an option, 👤 someone who may open it, ❗ a priority, 🔗 a record you may read – and saves it as properties. In a document only @person counts, as the assignee. App 1.3.3.

What Siri does without opening the app:

- **Add a task:** Siri asks for the task; in the Shortcuts app you can also set a **due date** and the **list or database** it goes to (otherwise your capture default). In a database the due date goes into its first date property.
- **What's due today:** Siri reads out how many tasks are due today and overdue and the first three, and shows the list.
- **Search Flowplan:** searches pages, records and comments in all your workspaces and shows the best hits; in a shortcut, the hits can be passed on (e.g. to *Open a page*). The action *Search in the app* opens Flowplan's own search with the text instead.
- **Open a page:** Siri asks which page – say part of its title – and opens it in the app. In Shortcuts you pick the page from a list.

The Shortcuts app also has the action **Copy Flowplan details** (app 1.1.12 or newer). It copies the same line as **Copy for bug report** under **Settings → About Flowplan** – the version and build of your Flowplan server, for admins also Node.js, install method, database, storage and mode – and adds the exact device model (such as "iPad Pro 11-inch (M4)"), the iOS or iPadOS version and the app's version. The line ends up on the clipboard, and through Universal Clipboard on your Mac too, and is the action's result for the next step of a shortcut. The server part needs a Flowplan server 0.12.2 or newer and that you are signed in in the app; if the server can't be reached, the action copies the app and device part only and says so.

Siri, Shortcuts and the controls use the **active** profile. Pages of end-to-end encrypted spaces do not appear (not even their titles). Adding tasks, what's due, opening pages, searching, the new controls and focus filters need a Flowplan server 0.7.0 or newer.

Capturing on the Apple Watch (dictation, Scribble, voice notes): [Watches](/watches).

## Capture right on opening {since=0.9.7}

Under **Settings → Appearance & language → Sidebar & opening → On opening** {since=0.14.1} you choose for **When opening on a phone** between **Home** (the default) and **Quick capture** (from the Normal [level](/settings#settings-levels) on). With **Quick capture**, Flowplan on a phone opens with capturing over the full screen: the title has the cursor, the target is your default capture database, and **Improve text** works as in the [capture window](/offline-and-apps#capture-into-a-database). After saving: **One more** or **To the app**. Links, notifications and shares still open their target; tablets and computers always open the app. Offline the record waits on the device. The choice applies on all your devices.

## Share from other apps

In any app that can share (browser, Photos or gallery, Files, mail, scanner …), **Share → Flowplan** (iPhone, iPad) or **Share → Save to Flowplan** (Android) opens a small window with title, text, link and files.

- **What works:** text, links, photos and PDFs – several files at once too (at most 10). Other file types are not taken.
- **Where to:** the **inbox**, your default capture database, is preselected (set it in the browser with **Use as default for capturing**, see [Capture into a database](/offline-and-apps#capture-into-a-database)). **Save to** (iPhone, iPad) or **Change** (Android) lists every page and database you may write to, with search.
- **What you get:** in a database (the inbox included) a **record** – the link in the first URL property (if there is one), the files in the first files property and in the record itself. On a page a **sub page** with text, link, photos and PDFs.

**Into the chat:** with [chat](/chat) on, the list also has your recent conversations you may write in (*Chat · one message*; no archived and no end-to-end encrypted ones). Title, text, link and files become one message there (app 1.3 or newer, on iPhone, iPad and Android).

**Into a space:** When you share photos or PDFs, the list has your spaces too (*Space · a page per file*): every file then becomes a page of its own at the top level of the space, titled with the file name; the title, text and link of the share are left out (see [Upload files as pages of their own](/media-and-files#upload-files-as-pages-of-their-own)). This needs a Flowplan server 0.12.1 or newer.

**On iPhone and iPad** you stay in the app you share from. Flowplan remembers the last choice of where to save per profile. The sheet uses the sign-in of the app: open Flowplan once and sign in, otherwise it asks you to. Photos in HEIC become JPEG.

**On Android** the window lists under *Not taken* what it cannot take (other file types, more than 10 files). PDFs get a preview of their first page in the record. You can change the title; left empty it is the first line of the text, the link's address or the first file name. After **Save**, **Back to the app** returns to the app you shared from; **Open** shows the result in Flowplan. Not signed in yet? Text and links then go to the instance's preview as in the browser and continue after signing in.

The share sheet on iPhone and iPad as well as photos and PDFs on Android need a Flowplan server 0.7.0 or newer.

## Scan documents and Spotlight (iPhone and iPad)

**Scan documents.** In a page, type `/` and choose **Scan document** (in the iPhone, iPad and Android apps). The camera finds the edges and straightens each page; take as many pages as you like. Flowplan recognises the text on the device (German, English, French) and adds one PDF at the end of the page – or of the record you are in. The PDF carries the text invisibly, so you can select and search it in any PDF viewer, and **Flowplan's search finds the scan by its text** right away. The link `flowplan://scan` (e.g. in a shortcut) opens the scanner with the choice of inbox, page or database. The PDF does not stay on the phone after saving. From the next app version, a scan that could not be saved waits under **Quick capture**.

**On Android** Flowplan scans with the document scanner of Google Play services: it finds the edges, straightens the pages and lets you crop them; Flowplan recognises the text on the device (languages in Latin script) and adds a searchable PDF. The app needs no camera permission for this. On the first scan, Google Play services download the scanner and the text recognition once; until then a scan arrives without text. Without Google Play services, **Scan document** offers to add a PDF or photo as a file instead.

**Spotlight.** The app puts the titles of your most recently changed pages (up to 500, with where they are and a line of their content) and your open tasks – including database records assigned to you, those with a due date first – into the phone's search. A tap on a result opens it in Flowplan. Nothing of end-to-end encrypted spaces, pages behind a journal PIN or journal days goes there; signing out or switching profiles empties it. The index stays on the phone.

## Sorting the inbox {since=0.13.4}

What you capture – in the app, with Siri, by sharing, with the web clipper or **Quick capture** – lands in your inbox: the database set with **Use as default for capturing** ([Capture into a database](/offline-and-apps#capture-into-a-database)). The sidebar shows next to it how many records are still **unsorted**. In that database, **Sort** – only for you and when you may edit it – shows one item at a time: title, text (the transcript of a voice note) and attachments, with a suggested destination and its path. Where the suggestion comes from is shown next to it:

- **Rule**: your rules under **Rules** – "If title / content / title or content contains … → destination", several words separated by commas. The first matching rule counts; the arrows change the order.
- **Like last time**: learned from where you moved similar items – by shared keywords, without AI.
- **AI**: when AI is on for you, a destination from your structure (such as projects, areas, resources and archive in PARA), with your model and your [AI quota](/ai-quotas).
- **Recently used**: otherwise the destination you chose last.

**Sort in** (++Enter++) moves the item – into another database as a record, onto a page as a sub-page, into a space at its top level. **Change destination** (++E++) opens the destination search as when moving, **Skip** (++→++) goes on, **Move to trash** (++Del++) deletes the record, ++Esc++ closes. **Undo** brings back the item sorted or deleted last. Destinations you may not write to, locked pages and end-to-end encrypted spaces cannot be chosen.

With AI, a better title and a cleaned-up text are offered as well – a voice note as notes or tasks, for example – old and new side by side. Only what you tick is taken, and only with **Sort in**; the previous text stays as a version of the record, attachments stay below it.

## Voice notes in pages

In the app, **Voice note** (`/voice`) in a document records with the phone's microphone – up to 30 minutes, also with the screen locked. **Insert** puts the recording into the page as audio:

- **Insert as text** (iPhone, iPad, Android 13+): the spoken words become text with the device's own speech recognition – the recording does not leave the phone. The text follows below the audio as a **Transcript** (on iPhone and iPad with timestamps). The app asks once for permission. It works for the languages the device can recognise by itself (set by the device's language; most major languages, depending on the iOS version).
- Where the device cannot (older Android versions, other languages), your instance's speech recognition turns it into text if it is set up ([Voice notes](/media-and-files#voice-notes-and-meetings)); otherwise the audio stays on its own.
- **Then summarise with AI** puts a summary below the text when the [AI](/ai-writing#summaries) is available to you.

This needs a Flowplan server 0.7.0 or newer.

## On-device AI and Writing Tools (iPhone and iPad)

**Optional:** on an iPhone or iPad with **iOS/iPadOS 26** or later that supports Apple Intelligence, with **Apple Intelligence switched on** (Settings → Apple Intelligence & Siri), the writing assistant and the summary of open pages run with Apple's language model **on the device**. The text does not leave the device, also in encrypted spaces; the instance needs no AI provider for it. Results carry the label **On this device**.

- **Switch it off:** **Settings → AI → On this device → Off** {since=0.16.0} – Flowplan then never asks the device. It also shows whether Apple Intelligence on this device is available, turned off in Settings or not supported. Administrators can switch it off for the whole instance.
- **Server AI stays:** questions to the workspace, AI in databases and AI actions keep running through the instance when it is set up; it also takes over texts that are too long.
- **Older devices and iOS versions** (from iOS 16.4) use the app as before, just without this path.
- **Writing Tools:** Apple's Writing Tools (proofread, rewrite, summarise) work right in the editor – select text and choose **Writing Tools** in the text menu (from iOS 18 with Apple Intelligence).

More: [on-device AI](/ai#on-device-ai-apple).

## Calendars in Apple Calendar

**Settings → Calendars & issues → On iPhone, iPad and Mac**: open **Choose calendar views** {since=0.16.0}, choose views and tap **Set up in Apple Calendar**. The app opens a configuration profile in Safari; confirm the download, then install it under **Settings → Profile Downloaded** (on the Mac: System Settings → Profiles). Each view becomes a CalDAV account in Apple Calendar, in both directions – see [Sync both ways](/views#sync-both-ways-caldav). On a computer the page shows a QR code instead; scan it with the iPhone's camera. The link works once and for ten minutes.

## iPad: windows, keyboard and Handoff

- **Several windows:** in a page's menu (right-click or long-press it in the sidebar), **Open in new window** gives the page a window of its own – side by side in Split View, in Slide Over or in Stage Manager. On iPhone Duo only on the open display. Links that would open a new tab do the same. Long-press the app icon → **Show All Windows** lists them. The first window holds the app settings, notifications and widgets; the others show a page and come back with it after a restart. All windows use the active profile and the app lock. Android tablets and Chromebooks (app from 1.6.0) can too: in split screen, desktop windows and on large screens.
- **Hardware keyboard:** hold <kbd>⌘</kbd> and the iPad lists Flowplan's shortcuts – search ++⌘ K++, new page ++⌘ N++, quick capture ++⌘ ⌥ N++, the overview ++⌘ /++ and the others with <kbd>⌘</kbd>, <kbd>⌃</kbd> or <kbd>⌥</kbd>, including [your own](/keyboard-shortcuts#your-own-shortcuts). A shortcut works in the window in front. The editor's shortcuts (bold, undo …) work as in the browser. On Android, ++Meta /++ lists them (with <kbd>Ctrl</kbd>).
- **Trackpad and mouse:** the pointer hovers over buttons and links as in Safari.
- **Handoff:** the page in front is offered to your Mac and your other devices (same Apple Account, Handoff on). On the Mac it opens in the [desktop app](/desktop-app), without it in the browser. Pages from the Mac or another device open in the app on the profile of their instance; pages of an instance without a profile open in Safari. Nothing is offered while the app is locked.
