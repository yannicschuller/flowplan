---
keywords: iCal, subscribe to an iCal link, ICS, webcal, Proton, public holidays, tasks in the calendar, all calendars, combined calendar, hide calendars, colour, calendar colour, device calendars, calendar, iPhone, iPad, Android, Mac, On My iPhone, Exchange, local calendar, EventKit, read-only
---

# Device calendars

The app for iPhone, iPad and Android and the Mac app bring calendars on your device into a calendar database – read-only, and they keep it up to date.

**Related:** [Apps for iPhone, iPad and Android](/mobile-apps) · [Desktop app](/desktop-app) · [Views](/views#calendar) · [Databases](/databases)

## What comes along {since=0.16.0}

The apps read every calendar the device knows: iCloud, Google and Exchange as well as **On My iPhone**, local Android calendars and work accounts set up only on the device. That is the difference to the [calendar sync](/views#sync-with-google-calendar-or-outlook), which signs in with the provider itself and works both ways.

The events from about 30 days back to a year ahead come along, each event of a series as a record of its own, with **Title**, **Date** (start) and **End** – all-day or with a time –, **Location**, **Notes** and **URL**.

## Connecting a calendar {since=0.16.0}

You pick the calendars in the app settings under **Calendars** (up to app 1.6.1: **Device calendars**) and allow the app to read them the first time. On iPhone, iPad and Android you open them under **Settings → Offline & devices → Open app settings** {since=0.17.0}, under **Settings → Notifications → Open app settings** or under **Settings → Calendars & issues → Connect a calendar → Calendars on this device** {since=0.17.0}.

On the first sync Flowplan makes the database **“Calendar (device)”**, for example “Private (Anna's iPhone)” – in your first private space of the workspace, never an encrypted one; without a private space it makes one called “Private”. The database opens in its calendar view.

Flowplan can also make the database in another space {since=0.17.1}. The apps after version 1.6.2 let you choose the space before the first sync, from all spaces you may write in except encrypted ones. In a shared space everyone with access sees the events. A calendar you already sync keeps its database; to have it elsewhere, move the database like any other page. Calendars you connect through CalDAV, Google or Microsoft under **Settings → Calendars & issues → Connect a calendar** let you choose the space for a new database, too.

After that the app syncs the calendar regularly: new events are added, changed ones are updated, and events that are no longer on the device go to the trash.

## Read-only {since=0.16.0}

Above the database it says where it comes from: “From the calendar “Private” on “Anna's iPhone” – please make changes there.” Title, date, end, location, notes and URL of these events can't be changed in Flowplan, not by dragging in the calendar either; change the event on the device. Properties you add yourself and each record's page stay editable.

## Colour {since=0.17.0}

The events show in the colour their calendar has on the device: in the database's calendar view, in the sidebar's **Calendar** tab and in the start page's calendar widget. You choose another colour under **Settings → Calendars & issues → Connected calendars**, in the calendar's colour field. It stays, even while the app keeps syncing or the colour on the device changes; **Use the device's colour** in the `⋯` menu takes it back. If you share the database, everyone sees the same colour, and only you can change it.

## All calendars in one view {since=0.17.0}

**All calendars** at the bottom of the sidebar's **Calendar** [tab](/pages-and-spaces#tabs-in-the-sidebar) shows the events of every calendar in the workspace together, as a month, a week or a week overview: the calendar and timeline views of the databases you may open, synced calendars, device calendars and [scheduled meetings](/scheduled-meetings). Every entry has its calendar's colour; calendars without one of their own get a fixed one.

In the list beside it (above it on phones, under **Calendars**) you hide single calendars and show them again. Flowplan remembers that, and the view you chose, on this device. A click opens the event; move events in their database. On phones the chosen day's events are listed below the month. When there are very many, Flowplan shows a part and says so.

### Calendars by iCal link {since=0.17.1}

Calendars that offer an iCal link (Proton, Google, Outlook, Nextcloud, public holidays, bin collection …) are subscribed to under **Settings → Calendars & issues → Connect a calendar**: paste the link, **Connect**. **Continue setting up** lets you choose a name and a colour first. The events are then in **All calendars**, in the [start page's](/home-widgets) agenda and in the sidebar's **Calendar** tab.

- **Only for you:** nobody else sees your iCal calendars. They belong to the workspace you add them in; up to 20 per person. The link is stored encrypted and never shown again.
- **Read-only:** a click on an event shows its time, place and description. Change it where it comes from.
- **How current:** Flowplan fetches a calendar again at most every ten minutes, when you open one of the views. When it does not answer, the events loaded last stay, and **Not answering right now** is shown next to the name. Cancelled events are left out.
- **Rename, colour, remove:** under **Settings → Calendars & issues → Connected calendars**.

The iCal link of a [journal](/journal) shows here as well, for everyone who may edit the journal. It is missing while the PIN lock is closed, and in encrypted spaces. If you subscribed to the same link yourself, it is there only once.

### My tasks {since=0.17.1}

The entry **My tasks** in the list shows your open tasks with a date from documents on their day, the same ones as in [My tasks](/tasks-in-documents#tasks-with-assignee-and-date). Ticking the box completes the task, **Undo** takes it back; a click on the text opens the place it is in. A recurring task is on its next day. Records from databases are in their own calendar.

### Planning a meeting from the calendar {since=0.17.1}

With [scheduled meetings](/scheduled-meetings) switched on, and if you may edit in the workspace, you plan them right here:

- **Double-click** a free time in the week to open **Plan a meeting** with the day and the start, to the half hour. With the keyboard, choose the hour and press ++Enter++.
- **+** on a day (month, week overview) and **All day +** (week) open the dialog for an [all-day meeting](/scheduled-meetings#all-day-meetings) on that day. On phones, **+ Meeting** is above the day's list in the month.

You stay in the calendar afterwards, and the meeting shows on its day. A poll opens instead, as it has no time yet.

### Week numbers {since=0.17.1}

**Week numbers** beside the choice of view shows the calendar weeks: before every row in the month, beside the month's name in the week and the week overview. A database's calendar view has the same switch; there it applies to the view. Which week is the first follows the week start:

| Weeks start on | Week 1 |
| --- | --- |
| Monday | by ISO 8601: the week with the year's first Thursday |
| Sunday | as in the US: the week with 1 January |

In the small calendars you switch the week numbers on for yourself, on all devices: **Settings → Appearance & language → Week numbers**. They then show in the sidebar's **Calendar** tab (before the week and in the opened month), in the start page's month and in every date picker. The switch is off at first; calendar views and **All calendars** keep their own. {since=0.18.0}

## The same calendar on several devices {since=0.17.0}

If you connected the same calendar on two devices, such as an iPhone and a Mac, its events appear twice. Merge them under **Settings → Calendars & issues → Connected calendars**: in the `⋯` menu of one choose **Merge with …** and the other calendar. The other one's database stays, this one goes to the trash, including properties and content you added there.

One device then brings the events, and the other changes nothing. When the first has not synced for a day, or you disconnect it, the other takes over. To separate the calendars again, choose **Disconnect** for one and connect it again in the app.

## Overview and disconnecting {since=0.16.0}

**Settings → Calendars & issues → Connected calendars** lists your calendars next to iCal links, Google, Outlook and CalDAV, with device, database, last sync and number of events. **Disconnect** in the `⋯` menu ends it: the database stays as a normal database, and its records become editable. Deleting the database disconnects the calendar too. Either way the app brings nothing more in until you connect the calendar again in the app – that makes a new database.

For admins: device calendars belong to calendar sync; when it is switched off for the instance, the server accepts no device calendars. The apps' interface is in the [OpenAPI description](/openapi) (`/api/device-calendars`).
