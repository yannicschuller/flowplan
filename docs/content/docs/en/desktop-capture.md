---
keywords: quick capture, global shortcut, desktop, note
---

# Quick capture (desktop)

A shortcut opens a small window above every app: a thought, a task, a link, a file, a screen region or a voice note – into the inbox, a database, today's journal entry or a page. Offline too.

Quick capture is part of the [desktop app for macOS, Windows and Linux](/desktop-app). It saves straight to your instance with the active profile's sign-in, never to third parties.

## At a glance

| Key | What happens |
| --- | --- |
| ++Ctrl Shift Space++ (Mac: ++⇧ ⌘ Space++) | opens the window above every app – also while Flowplan is minimised, hidden or (Mac, tray icon) closed |
| <kbd>Enter</kbd> | saves |
| ++⌘/Ctrl Enter++ | saves and closes |
| ++Shift Enter++ | new line |
| <kbd>Tab</kbd> | choose the target: typing filters, ++↑ ↓++ moves, <kbd>Enter</kbd> takes it |
| ++Alt ↑++ / <kbd>↓</kbd> | previous / next target without opening the list |
| ++⌘/Ctrl Shift V++ | paste the clipboard – a link gets its title |
| hold ++⌘/Ctrl Shift R++ | record a voice note, release to stop |
| <kbd>↓</kbd> in the empty field | **Recently captured** |
| <kbd>Esc</kbd> | closes an open list, otherwise the window – the text stays as a draft |

The buttons in the window do the same: **Paste**, **Attach…**, **Region**, **Hold to talk**, **Suggest** and **As a task**. The first line becomes the title, the rest the text.

## Where it goes: targets

The top right shows where the capture goes. You can choose:

| Target | What is created |
| --- | --- |
| **Inbox** (default) | a record in your capture database – the default chosen under **Capture** (see [Capture into a database](/offline-and-apps#capture-into-a-database)) |
| a **database** | a new record; its default template applies, shorthand fills its properties |
| a **journal** | appended to **today's entry** – if the day does not exist yet, Flowplan creates it |
| a **page** | appended at its end, as a paragraph or a task – into the task list it ends with {since=0.14.3} |
| an existing **record** | the same in its text, found by title (server 0.17.1, next app) |

The list only shows where you may write. Recently used targets come first; per profile the app starts with the last one.

> [!NOTE]
> **End-to-end encrypted spaces are not in the list.** The server cannot write into them, and the capture window has no keys. The list says how many pages are missing for that reason. For those, capture in the Flowplan window. Journals behind a PIN are left out too.

**As a task** turns the first line into an open task, assigned to you or to the person from the text. It shows up at once under **My tasks**.

It gets **no due date of its own** – only a date in the text (`today`, `tomorrow 3pm`) makes it due, shown as a **📅 Due** chip. Targets ticked before keep making tasks, no longer due today. {since=0.14.2}

The app remembers **As a task** per target, shown by *(remembered)*: tick it once for the journal and every capture there is a task until you untick it.

Everything you capture into your own page **Tasks** of My tasks is a task, with the box ticked or not. There the box is ticked and greyed out, with *(always here)*. {since=0.12.5}

## Shorthand in the text

Flowplan shows what it reads as **chips** below the text, for “Write offer tomorrow 3pm #client @anna !high”:

`Due: Tue, Oct 27, 3:00 PM` · `Tags: Client` · `Assignee: Anna Schmidt` · `Priority: High`

What a chip takes over disappears from the title. The **×** on a chip keeps the text exactly as typed. Shorthand only fills properties the target has – otherwise the text stays, and the chip says “stays text”.

| Shorthand | Examples (German · English · French) | Becomes |
| --- | --- | --- |
| Days | `heute`, `morgen`, `übermorgen` · `today`, `tomorrow`, `day after tomorrow` · `aujourd'hui`, `demain`, `après-demain` | due date |
| Weekdays | `Freitag`, `nächsten Montag` · `friday`, `next monday` · `vendredi`, `lundi prochain` | the next such day |
| Spans | `in 3 Tagen`, `nächste Woche` · `in two weeks`, `next week` · `dans une semaine`, `la semaine prochaine` | a day (next week: its Monday) |
| From now | `in 30 min`, `in 2 Stunden` · `in an hour`, `in 1h30` · `dans 2 heures` | date and time from now (`for 30 min`: a duration) {since=0.16.0} |
| Dates | `24.12.`, `24.12.2026`, `2026-12-24`, `24. Dezember` · `12/24`, `Dec 24th` · `24/12`, `le 5 novembre` | that day (without a year: the next one) |
| Times | `15 Uhr`, `um 15:30` · `3pm`, `at 3:30 pm` · `15h`, `à 9h30` | time of the date (alone: today) |
| End, duration | `15:00-15:30`, `von 15 bis 16 Uhr`, `für 2 Std.` · `3-4pm`, `for 30m`, `for 1h30` · `de 15h à 16h`, `pendant 1h` | the end – into the end date of the calendar view on that date, else the one property like “End”; otherwise text {since=0.13.0} |
| Tag | `#client` | an option of a multi-select (“Tags” first), if it exists |
| Heading | `#routines`, `#morning-routines` | into a page or journal: the end of that heading's section (**Under: Routines**), case and accents aside, spaces as `-`; otherwise text {since=0.14.3} |
| Person | `@anna` | a person property (“Assignee” first) – first name, full name without spaces or e-mail name, when exactly one person matches |
| Reminder | `!`, `!30m`, `!1h`, `!1d` | reminder at a task's due time or that long before {since=0.14.3}; into a database without “As a task” too, on the date property, like **Reminder (Start)** in the record {since=0.15.0} |
| Priority | `!hoch`, `!niedrig` · `!high`, `!urgent`, `!low` · `!haute`, `!basse` · `!1`–`!4`, `!!!`, `!!` | an option of a “Priority” select (or one with priority options) |
| Linked record | `>094 - Højkant`, `>Højkant`, `>Project: 094 - Højkant` | a record of a relation that you may read {since=0.13.0} |

Korean works too: `내일 15시`, `다음 주 월요일`, `12월 5일`. {since=0.18.0}

A day without a time (`tomorrow`) also fills the end date of the calendar or timeline view with that day: an all-day entry, in calendar sync too. {since=0.14.1}

- The due date goes into the first date property (first one named “Due”, “Fällig”, “Échéance” …). A time counts in your computer's time zone, also when the record is only sent later from the queue.
- `#27` is a number, not a tag; `name@example.org` stays an e-mail address; an exclamation mark at the end of a sentence stays one, `!` and `!30m` are never priority.
- Offline the window shows no chips; the shorthand is read when the capture is sent – with the day and time zone of capturing.

### Linking records with >

**>** and a title link a record of the database a relation of the target points to: “Shoot tomorrow >094 - Højkant” sets the project “094 - Højkant”. Flowplan takes the longest title after the **>**, case and accents aside (`>hojkant`); without an equal title, a unique start or part is enough (`>Højkant`). With several relations, name one with a colon: `>Project: 094 - Højkant`. When no record or several match, the text stays. Only records you may read count. {since=0.13.0}

When several match, the chip offers them to pick.

## Setting any property

Next to the chips, **+ Property** lists the properties of the target database you may set – relation, select, person, date, number, checkbox, text and more – each with a small picker. The value becomes a chip; **×** removes it. Changing the target drops the values. ++Esc++ goes back, then closes.

Only properties you may see and change are offered – never the title, computed or AI properties or files –, and only records you may read. The server checks every value again with your permissions when saving; what it does not take is named after saving, and the capture is saved anyway. {since=0.13.0}

## Clipboard and links

++⌘/Ctrl Shift V++ or **Paste** inserts the clipboard text. If it is a link (`https://…`), it appears as a link chip with title and provider – **your instance fetches the preview**, never the app itself. It is saved into the database's link property (otherwise into the text) and as a link card; with an empty text, the page's title becomes the title. Offline, the link is saved without a title.

## Files, screen regions and voice notes

- **Files:** drop images, PDFs, Markdown and text files on the window, or choose them with **Attach…**. They are checked as when [dropping files on the main window](/desktop-app#more-from-the-desktop-app), at most 10 attachments. The list below the text shows them, **×** removes one. Images and PDFs go into the files property and the text, Markdown and text files into the text.
- **Screen region:** **Region** – the window steps aside and you drag a region; it is attached as a PNG. On the Mac this uses the system's screenshot tool (Space picks a window, <kbd>Esc</kbd> cancels); on Windows and Linux Flowplan shows the screen under the pointer, you drag the region, <kbd>Enter</kbd> takes the whole screen, <kbd>Esc</kbd> cancels. Temporary files are deleted right away.
- **Voice note:** press and hold **Hold to talk** (or ++⌘/Ctrl Shift R++), release to stop. After 1.6.3, with the keyboard one press starts and the next one stops. If your instance has transcription (Whisper, see [Configuration](/configuration)), the recording becomes text there and appears in the field – to check before saving; the recording stays attached as well (switch this off in the settings with **Keep the recording**, desktop app 1.4.3 or later). Without transcription, offline or if it fails, the recording is attached; the instance tries again when it is saved.

### Permissions per system

| System | Screen region | Microphone |
| --- | --- | --- |
| **macOS** | **System Settings → Privacy & Security → Screen & System Audio Recording** → switch on Flowplan, then restart Flowplan. Without it the window says so and opens the page with **Open System Settings**. | macOS asks the first time (“Flowplan uses the microphone for voice notes.”). Declined: **System Settings → Privacy & Security → Microphone**. |
| **Windows** | no permission needed | **Settings → Privacy & security → Microphone** must allow desktop apps |
| **Linux** | X11: none. Wayland: the desktop asks (portal) and often offers a screen or a window – Flowplan takes what it hands over. | depends on the desktop (PipeWire/PulseAudio) |

Flowplan never uses the camera, and the capture window may only use the microphone – and only while a recording runs.

## Offline: the queue

If the instance cannot be reached, the capture goes into a **queue** – with text, target, shorthand, link and attachments. The window says “No connection to … – queued, sent automatically”; window, tray icon and settings show the count.

- **Sent by itself:** as soon as the connection is back, the computer wakes up or is unlocked, otherwise with growing pauses (5 s, 15 s, 30 s … at most every 15 minutes). **Send now** (window, tray icon, settings) tries right away.
- **Nothing twice:** every capture has its own key (`Idempotency-Key`); if an answer gets lost after saving, the next attempt receives the stored answer instead of a second record.
- **Nothing lost:** if the instance refuses something for good (target deleted, file too large), it stays in the queue and the window shows it with **Copy** (back into the field up to 1.6.3, to the clipboard after it) and **Discard**. While signed out, the capture waits until you are signed in again.
- **Stored encrypted:** the queue and “Recently captured” are kept per profile in the app's data folder (`capture/`), encrypted with the system's key store (macOS Keychain, Windows DPAPI, Secret Service/KWallet on Linux). Without a key store on Linux they are stored unencrypted, readable only by your user account – the settings say which applies. Removing a profile deletes them.

## Undo and “Recently captured”

After saving, the window shows “✓ Saved to …” with **Open** (the record or page in the Flowplan window) and **Undo** – for ten seconds. Then the window goes away unless you started something new.

- **Undo** moves a captured record to the database's trash (restorable from there) and removes appended content from a page or the journal again – as long as it is still unchanged where it was put. If someone has written on since, it stays, and the window says so. A capture still in the queue is simply not sent.
- **Recently captured:** <kbd>↓</kbd> in the empty field shows the profile's last 20 captures with target and time; <kbd>Enter</kbd> or **Open** opens one. The same list (the last 8) is in the menu bar or tray icon under **Recently Captured**; waiting ones are marked with ⏳.

## Quick actions

Under **Settings → Quick actions** you add more shortcuts that open the window ready for one thing:

| Quick action | Opens the window … |
| --- | --- |
| **Task** | with **As a task** and the chosen target |
| **Journal entry** | with the chosen journal – appended to today's entry |
| **Bookmark** | with the link from the clipboard and its title |
| **Meeting note** | with a chosen database and one of its templates (default, or e.g. “Meeting”), the text starting with “Meeting: ” |
| **Note** | with a fixed target, optionally as a task |

Each has a name, a target, a shortcut (**Change**, **Off**), **Try it** and **Remove**. None is active without a shortcut. A shortcut another app holds is shown at the action; each shortcut belongs to one action only. At most eight quick actions.

## AI suggestion (optional)

**Suggest** asks an AI where the text belongs: database, a short title and properties the text clearly names. The result appears as chips with **✓** (accept) and **×** (ignore) – **nothing is applied by itself**. Every suggestion is checked on the server: only databases you may write to, only existing options, only real people and days.

- **Where the AI runs:** through your instance's AI (the **AI actions** feature, see [AI](/ai-actions#ai-actions)) – or on a Mac with macOS 26 and Apple Intelligence switched on, **on the Mac itself** ([On-device AI](/ai#on-device-ai-apple)): the instance only builds the question, the Mac answers it, and the text reaches no AI on the server. Which is preferred follows your setting for on-device AI.
- **What the AI sees:** the text in the window and the names of the databases, their properties and options – no content. Databases closed to the AI are left out.
- **Off:** the button is missing when the administration or you switched off AI (or AI actions).

**Improve text** comes with the desktop app's next version: as when [capturing in the browser](/offline-and-apps#capture-into-a-database), the AI corrects spelling and grammar in a preview; it warns you if shorthand or links changed. Only online and with the writing assistant allowed.

## Setup and the one-time hint

After the first sign-in the app shows one more step: **How Flowplan should run on this computer** – **Turn on quick capture** (with the shortcut, **Change**, **Try it now**; a taken shortcut is reported), **Icon in the menu bar / notification area**, **Start when you sign in to the computer** and **Start minimized / in the background** (only together with starting at sign-in). Everything can be skipped and changed later under **Settings**.

Who had the app before and never captured sees “New: quick capture with …” once at the lower left, with **Try it** and **Settings**. Closed, clicked or after the first capture, it never comes back.

## Privacy

- Captures are stored only on your instance, with the profile's sign-in and origin check. Link previews, transcription and AI run through the instance (or on the Mac); the app itself fetches no other addresses.
- The computer only keeps the queue and “Recently captured” (encrypted, see above), the recently used targets (identifiers only) and, briefly, screen regions. The window's own session has no cookies or storage.

## Requirements

The desktop app after 1.2.0 and a Flowplan server newer than 0.7.0. With an older server only text (and **As a task**) goes into the inbox; the window says what needs a server update. Voice notes as text need transcription on the server; the AI suggestion needs AI actions switched on, or Apple Intelligence on the Mac. **>** for linked records needs Flowplan 0.13.0, **+ Property** also the desktop app 1.4.0.
