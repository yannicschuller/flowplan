---
keywords: all calendars, combined calendar, hide calendars, colour, calendar colour, calendar apps, location, attendees, device calendars, calendar, iPhone, iPad, Android, Mac, On My iPhone, Exchange, local calendar, EventKit, read-only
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

After that the app syncs the calendar regularly: new events are added, changed ones are updated, and events that are no longer on the device go to the trash.

## Read-only {since=0.16.0}

Above the database it says where it comes from: “From the calendar “Private” on “Anna's iPhone” – please make changes there.” Title, date, end, location, notes and URL of these events can't be changed in Flowplan, not by dragging in the calendar either; change the event on the device. Properties you add yourself and each record's page stay editable.

## Colour {since=0.17.0}

The events show in the colour their calendar has on the device: in the database's calendar view, in the sidebar's **Calendar** tab and in the start page's calendar widget. You choose another colour under **Settings → Calendars & issues → Connected calendars**, in the calendar's colour field. It stays, even while the app keeps syncing or the colour on the device changes; **Use the device's colour** in the `⋯` menu takes it back. If you share the database, everyone sees the same colour, and only you can change it.

## All calendars in one view {since=0.17.0}

**All calendars** at the bottom of the sidebar's **Calendar** [tab](/pages-and-spaces#tabs-in-the-sidebar) shows the events of every calendar in the workspace together, as a month or a week: the calendar and timeline views of the databases you may open, synced calendars, device calendars and [scheduled meetings](/scheduled-meetings). Every entry has its calendar's colour; calendars without one of their own get a fixed one.

In the list beside it (above it on phones, under **Calendars**) you hide single calendars and show them again. Flowplan remembers that, and whether you chose the month or the week, on this device. A click opens the event; create and move events in their database. On phones the chosen day's events are listed below the month. When there are very many, Flowplan shows a part and says so.

## The same calendar on several devices {since=0.17.0}

If you connected the same calendar on two devices, such as an iPhone and a Mac, its events appear twice. Merge them under **Settings → Calendars & issues → Connected calendars**: in the `⋯` menu of one choose **Merge with …** and the other calendar. The other one's database stays, this one goes to the trash, including properties and content you added there.

One device then brings the events, and the other changes nothing. When the first has not synced for a day, or you disconnect it, the other takes over. To separate the calendars again, choose **Disconnect** for one and connect it again in the app.

## Overview and disconnecting {since=0.16.0}

**Settings → Calendars & issues → Connected calendars** lists your calendars next to Google, Outlook and CalDAV, with device, database, last sync and number of events. **Disconnect** in the `⋯` menu ends it: the database stays as a normal database, and its records become editable. Deleting the database disconnects the calendar too. Either way the app brings nothing more in until you connect the calendar again in the app – that makes a new database.

For admins: device calendars belong to calendar sync; when it is switched off for the instance, the server accepts no device calendars. The apps' interface is in the [OpenAPI description](/openapi) (`/api/device-calendars`).

## Properties in calendar events {since=0.13.0}

What events in calendar apps show besides the title – in the [subscription, over CalDAV](/views#subscribe-to-a-calendar) and in the [calendar sync](/views#sync-with-google-calendar-or-outlook) – is set under **Configure view → Events in calendar apps** of a calendar or timeline view:

- **In the event title**: pick properties, order them with the arrows or by dragging and choose a style: `[POST] Title`, `#POST Title` or `Title (POST)`. Several values go together (`[POST, Review]`), empty ones are left out.
- **In the description**: a line per property (`Status: In progress`), optionally the record's text (shortened; the calendar sync carries it anyway), then the link.

Everyone sees only the properties they may read. When you rename an event in the calendar, the record gets the new title without the added part; the description's lines never reach the document. When a property changes, the event is updated.

{since=0.14.2} **Location and attendees** apply to the [calendar sync](/views#sync-with-google-calendar-or-outlook) with a CalDAV calendar only: a text or URL property becomes the event's location, both ways. **Add attendees** is off until you switch it on; then the addresses of e-mail, person or relation properties become attendees and your calendar account the organizer – **your calendar server may send them invitations**. People count only if you may see members' addresses; at most 100, invalid ones skipped. Replies don't change the list; only those you remove in Flowplan leave the event.
