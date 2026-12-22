---
keywords: widget, home screen, lock screen, notification, live activity, dynamic island, focus
---

# Widgets and notifications in the apps

On iPhone, iPad and Android: home screen widgets, buttons on notifications, Live Activities and Focus filters.

## Widgets

Each widget shows **one thing** and has **settings of its own**. A widget you just added works right away with sensible defaults; small sizes show less. A tap opens the task or page in the app.

**Change the settings:**

::: tabs
== iPhone and iPad
Long-press the widget → *Edit Widget* (iOS 17 or later).
== Android
Long-press the widget → *Settings* (you can skip this step when adding it).
:::

The lists to choose from (databases, views, properties, calendars, forms …) come straight from your Flowplan instance.

| Widget | What it shows | Settings |
| --- | --- | --- |
| **My day** (medium and large) | Today's appointments, what is due today or overdue, and today's habits – **check off** tasks and habits right there | Calendars, habit database |
| **Tasks** | Open tasks – **check them off right in the widget**; large: about ten, grouped *Overdue*, *Today*, *Later* | My tasks, records of a database (with view) or to-dos of a page; all open, due today (overdue ones included, at the top {since=0.16.0}) or overdue |
| **Today** | Appointments and tasks due; small: the **next appointment** with a countdown and **Join**; unread mentions at the top | Calendars, range (today, 3 days, week), tasks due on/off |
| **Pages** | Your favorites, **recently opened** pages and books (continue reading, with your progress), or one page / database view | Show, page, view, up to two properties |
| **Key figure** | One number with its trend – from a **database** (count, sum, average, its last 14 days) or a tile of a [dashboard](/dashboards) | Source; database, view, value, group, or dashboard and tile |
| **Journal and habits** | Whether today is written, your streak; habits **to check off** | Journal, habit database |
| **Time this week** | Hours this week and today; **start/stop the timer** | Which timer "Start" starts |
| **Deadline** | A countdown to the due date of a record or task; red when overdue | Database and record, or one of your tasks |
| **Quick capture** | Buttons for note, task, voice memo, photo | Where to save (default: your capture inbox), which buttons |
| **Flowplan** | Tasks due at a glance | With or without the inbox, running timer on/off |
| **Flowplan Inbox** | Number of unread notifications | – |
| **Flowplan Admin status, Live, Storage** | [Administrators](#widgets-for-administrators) only: a traffic light with health, errors, backup and free storage; one live number; storage | What to show or which metric |

"My tasks" also shows the open records of databases in which you are in a person property (such as "Assignee"), with database and [due date](/projects-and-tickets#when-is-a-record-due), to check off if you may edit the record. The same records appear in the **Flowplan** widget (with the count on the app icon and the reminders without push), in **Today** and so in Siri's "What's on today in Flowplan", and in Spotlight. Private records of others, databases behind a journal PIN, end-to-end encrypted spaces and properties hidden from you stay out everywhere; a record that a chosen calendar view in **Today** already shows appears there once.

**What a task belongs to:** under each task the **Tasks** widget shows its record (from its document or a record's first linked one, e.g. "Projects › Website relaunch") and up to two #tags, only what you may read (off: *Show tags and relations*). {since=0.14.2}

Good to know:

- **History of a key figure from a database:** Flowplan keeps the value of every day. Days before the widget was set up are estimated and drawn lighter and dashed; the trend compares the last day with the first of the 14.
- **Last update:** at the bottom of every widget with data – "12 min ago" on iPhone, "Updated 14:05" on Android; after more than an hour a warning and "As of 01:10" (small widgets: only the warning).
- **Dates:** "Overdue · 10 d", "Today 14:00", "Tomorrow", the weekday within a week, beyond that the date. Nothing left: *All done* with a *New task* button.
- **Privacy:** widgets only show what you may see in Flowplan. Pages behind a journal PIN or end-to-end encrypted only show their state in a widget, never content.
- **Signed out?** When your session ends (e.g. a short SSO session), every widget shows *Open Flowplan to sign in*; settings stay, and the widgets fill again once you sign in.
- **Profile and colour:** each widget has its own (see [Colour and profile per widget](#colour-and-profile-per-widget)); red, amber and green keep their meaning.
- **Check off today's tasks:** add the **My day** widget or **Tasks** with *Due today*.
- **Updates:** when you change something in Flowplan, when the app comes to the foreground, and in the background about every 30 minutes (iOS decides how often). On iPhone with iOS 26 also [right away by push](#instant-updates-on-iphone).
- **Requirements:** the configurable widgets, Live Activities other than the timer, Siri and Shortcuts need Flowplan 0.7.0; *Flowplan*, *Flowplan Inbox* and the running timer 0.4.0.

### Next appointment, Recently opened, Key figure of a dashboard and Deadline {since=0.11.0}

These need Flowplan 0.11.0 – the next appointment in the small **Today**, *Recently opened* in **Pages** (with [library](/library) books), **Key figure** from a dashboard and **Deadline**; older servers show *This widget needs a newer Flowplan on your instance*.

- **Join** appears only for links of known video services – Zoom, Microsoft Teams, Google Meet, Webex, Jitsi Meet and Whereby – in the location, a link or text property or the appointment's description (where synced Google and Microsoft calendars put them). Administrators add their own services (such as BigBlueButton or their own Jitsi) as host names in `MEETING_HOSTS`, comma-separated: `MEETING_HOSTS=bbb.example.org,meet.example.org`. Other links never get a Join button.
- **Reading progress:** for library books, the page you read last, measured against all pages of the book.
- **Key figure of a dashboard:** Flowplan keeps the value of every day; the line shows up to 30 days, from the day the widget was set up.
- Properties hidden from you (such as a hidden due date) stay empty.

### Fewer widgets

**Database counter** is now a source of **Key figure**, **Continue reading** *Recently opened* in **Pages**, **Next appointment** the small **Today**; **Mentions** and **Form responses** are gone (**Today** counts the unread mentions). Placed widgets keep working – on iPhone marked "(old)" (except those two), on Android without an entry in the picker.

### Lock Screen (iPhone and iPad)

Round, rectangular and as a line above the clock: **Tasks** (open, overdue), **Today** (next appointment), **Flowplan Cards due** and, for administrators, **Flowplan Live** and **Flowplan Admin status**.

### Colour and profile per widget

In the settings of every widget:

- **Profile:** which profile the widget shows (default: the active one) – say your work tasks while the personal profile is open in the app. An inactive profile stays signed in for this but gets no notifications; its widgets go when you remove it or sign out.
- **Colour:** *Accent* (default: the accent colour of the workspace the content comes from), *Profile colour* (the profile's colour dot), *System* (Material You from the wallpaper or theme on Android 12 and later, the system tint on iPhone) or *Flowplan*. You choose the profile colour under *Manage profiles*; it also shows in the profile list and when switching.
- On iPhone the widgets also look right tinted, accented and in the clear Liquid Glass look of iOS 26.

### Accent colour, "Widgets only" and instant updates {since=0.11.0}

- **Accent colour:** the instance sends every widget the accent colour of its workspace (*Settings → Workspace → Appearance*), legible in light and dark like the web app; without one, for people who chose Flowplan's look and on older servers: Flowplan's colours.
- **"Widgets only":** under *Settings → Account & security → Signed-in devices*, a profile that is not active in the app right now shows as *Widgets only*; the test notification sends it nothing.

#### Instant updates on iPhone

From iOS 26 the instance has your iPhones reload their widgets as soon as something changes they could show – notifications, tasks, records, pages, time tracking, focus, flashcards, dashboards. It collects changes for about 30 seconds and sends **at most one push per device every 5 minutes**, none when nothing changes. The push goes through the [push relay](/configuration-ai-push) and carries **no content**, only the signal to reload; the widget fetches its data itself. Without the push relay (`PUSH_RELAY=off`, `MOBILE_PUSH=off`) the background updates remain.

### Instance colour, Inbox and Instance status {since=0.15.0}

- **Colour:** the accent of the instance's [branding](/workspace-appearance#instance-branding) (or a domain profile's) is the default, signed-out widgets included; without it the workspace's. Otherwise one Flowplan blue everywhere (#4146e6, dark #8f93ff).
- **Inbox:** unread notifications or mentions, 1–10 rows, to mark read singly or all at once.
- **Instance status:** the [widgets for administrators](#widgets-for-administrators) in one.
- **Deadline** ticks off its record or task. **Tasks** and **Pages** show 1–10 rows.
- **Android** reloads widgets after changes (at most every 2 minutes) by an encrypted, content-free signal through the [push relay](/configuration-ai-push).

### Cockpit, Chat, Next call, On this day and Progress {since=0.15.0}

- **Cockpit** ([administrators only](#widgets-for-administrators)): the instance's whole state in numbers – live, storage, S3, backup, e-mail, push, AI, security, CPU, restarts. No names.
- **Chat:** unread conversations that notify you, with sender and line (end-to-end encrypted: no text).
- **Next call:** the next appointment of the next 7 days with a *Join* link, or [scheduled meeting](/scheduled-meetings) with a call.
- **On this day:** your journal days and pages of 1, 2, 5 … years ago – readable ones only, never protected or encrypted.
- **Progress:** tasks due and done today as "done of planned"; the **streak** counts days on which everything was done.

## Widgets for administrators

People who administer the instance (members of the admin group, `OIDC_ADMIN_GROUP`, default `flowplan-admins`) get three more widgets in the app for iPhone, iPad and Android. *Flowplan Live* and *Flowplan Storage* show one thing big; on the iPhone you choose which in the widget's settings.

| Widget | Sizes (iOS) | Setting (default first) | Tapping opens |
| --- | --- | --- | --- |
| **Flowplan Admin status** (formerly *Flowplan Instance*) | small, medium, large, lock screen | *Show:* state – a **traffic light** (green, amber, red: the worst of the four) with the instance's **health**, the **errors in the last hour**, the **age of the last backup** and the **free disk** (small: what needs attention); or the last backup, or the version with an available update, big | Settings start page at **Instance at a glance** (Monitoring when there are notices or problems) |
| **Flowplan Live** | small, medium, large, lock screen | *Metric:* active now, requests/min, error rate (1 h) or sign-ins today; from medium up the other numbers small and the requests of the last 24 hours as a chart | Settings → Instance → Monitoring |
| **Flowplan Storage** | small, medium, lock screen (ring) | *Metric:* disk used, database and files, or fullest workspace (quota) | Settings → Instance → Storage |

- Everyone else sees *Administrators only* in these widgets; without a sign-in they say *Open Flowplan to sign in*.
- Like the other widgets they read their data with the app's device token (`GET /api/mobile/admin-summary`). The instance checks on every call that the person of the session the device is bound to is an administrator right now – leaving the admin group, signing out or removing the device under *Signed-in devices* stops it. API tokens never get this data.
- Only numbers and states are sent – no names, e-mail addresses or workspace names.
- With the statistics switched off (`FLOWPLAN_METRICS=off` or under *Settings → Instance → Monitoring → Statistics*), *Flowplan Live* says "Statistics switched off" and *Admin status* shows "–" for the errors; health, backup and storage stay.
- **Traffic light:** red for a problem, a failed backup or one older than two days, 5 % errors or under 5 % free disk; amber for notices, a backup older than a day or off, 1 % errors or under 15 % free disk.
- Older instances without this endpoint show *Administrators only*.

## Buttons on notifications

Long-press a notification (or pull it down) for its buttons. They do their work in the background; the app does not open.

| Notification | Buttons |
| --- | --- |
| **A task is due or given to you** (due today, a record's [date reminder](/databases#date-reminders)) {since=0.14.3} | **Done** ticks it off; **Tomorrow** moves its date to tomorrow – the time of day stays, a date further ahead moves one day on |
| **Comment, reply, mention in a comment** | **Reply** – type the answer right in the notification; it goes into the thread (or comments on the page) under your name. **Mark as read** |
| **Everything else** | **Mark as read** |

- Each button also marks the notification as read; the number on the app icon follows.
- **Done**, **Tomorrow** and **Reply** need the phone unlocked; **Mark as read** works on the lock screen.
- **Done** on a record uses the database's “done” state (a status option such as *Done*, or a checkbox *Done*); databases without one only offer **Mark as read**. If the task changed meanwhile, nothing is ticked off – a notification says so, and a tap opens the page.
- Your rights apply as in the browser, and the change shows in the activity, versions and automations like any other.
- **Done**, **Tomorrow** and **Reply** only appear when the notification brings its text along – without it, nobody could tell which task a button acts on. Through the [push relay](/configuration-ai-push#push-relay-and-end-to-end-encryption) that is the default, because the text is end-to-end encrypted (operators can turn it off with `MOBILE_PUSH_CONTENT=off`); older app versions through Expo only get it with `MOBILE_PUSH_CONTENT=on`. Otherwise there is **Mark as read** only.

**Reminders without push:** if your instance does not send push notifications to the app (switched off by the operators, or a test build without push), the app reminds you of your tasks itself – at 09:00 on the day a task is due, as long as notifications are allowed for Flowplan. It uses the tasks the app knows from its summary (the next eight).

Apple Watch and Wear OS: [Watches](/watches).

## Live Activities and ongoing notifications

On iPhone what is running appears on the lock screen and in the Dynamic Island, on Android as a notification (a Live Update on Android 16):

| What runs | Shows | Button |
| --- | --- | --- |
| **Timer** | a running clock | – |
| **Focus** | e.g. 25 minutes of focus, then the break | *End* |
| **Meeting now** | the time left; not while your timer runs on it {since=0.15.0} | *Open notes* – creates the meeting note in your journal if there is none yet |
| **Imports and exports** | their progress | – |
| **Voice memo** | recording | *Stop recording* |
| **Incident of the instance** | administrators only, only while it lasts | – |

Meetings, imports/exports and incidents can be switched off in the app settings under *Live Activities*; the timer, focus and voice memos always appear while they run.

If you start or stop the timer or focus elsewhere (browser, another device) or focus moves on to the break, the instance updates the iPhone's Live Activity by push through the [push relay](/configuration-ai-push#push-relay-and-end-to-end-encryption), even with the app closed. By default the push holds only times and the phase; the title and link are known from the start.

## Focus filters

On the iPhone and iPad, a Focus (Settings → Focus → e.g. *Work* → **Add filter** → **Flowplan**) can choose:

- **Profile or workspace:** a profile ("all workspaces") or one workspace of a profile. When the Focus starts, the app switches to that profile and opens the workspace; when it ends, it goes back to the profile you had before – unless you switched yourself in the meantime.
- **Hide notifications from other workspaces:** while the Focus is on, your instance does not send this phone push notifications from other workspaces – or none at all if the Focus belongs to another profile. They still arrive in the inbox. If the Focus is never switched off, the rule ends by itself after a day.

Workspaces appear in the list once the app has been signed in to that profile; open the app on the profile once if one is missing.
