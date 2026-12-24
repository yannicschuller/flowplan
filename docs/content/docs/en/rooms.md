---
keywords: room, rooms, meeting room, conference room, book a room, room booking, equipment, taken, free, check in, check-in, room display, door sign, external room calendar, CalDAV, iCal, ICS, Nextcloud, double booking
---

# Booking rooms

Meeting rooms belong to the instance: administrators add them, members book them for meetings and calendar records, and each room is given out only once at a time.

## Adding rooms {since=0.16.0}

Admins add rooms under **Settings → Instance → Rooms**. As long as there is no room, nobody sees anything of this.

| Field | What it does |
| --- | --- |
| **Name**, **Seats**, **Building**, **Floor**, **Equipment** | How members recognise the right room. Under **Anything else** you enter equipment of your own, separated by commas. |
| **Time zone** | Where the room is. Its day on the room display goes by it. |
| **Every workspace may book it** | Switched off, you choose the workspaces that see and book the room. |
| **Check-in required** | If nobody checks in within the set time (10 minutes by default), the room is released ([below](#checking-in)). |
| **Book on the spot at the display** | How long a booking made at the room display may last, or **Not allowed**. |
| **QR codes on the room display** | Codes that guests scan there, for example for the Wi-Fi (`WIFI:T:WPA;S:Name;P:Password;;`), at most 213 characters each. Members don't see them when they choose a room. |

The arrows change the order in which rooms are offered. When you delete a room, its events stay without a room; their organizers get a notification.

## Booking a room {since=0.16.0}

- **For a meeting:** while [planning](/scheduled-meetings#planning-a-meeting) in the step **When**, or later under **Edit**. The room is then in the invitation too, and the location in its calendar file.
- **For a calendar record:** open the record and choose **Room** below its date. The database needs a [calendar view](/views#calendar) and the record a time. All-day records get no room.

The choice shows every room as **free** or **taken** for exactly that time and names the taken times, but never who has the room or what for. In a series every occurrence counts: when the room is taken only sometimes, you book it for the free times.

**Rooms** on the **Meetings** page shows for one day when each room is taken.

### The booking follows the event

When an event is moved, shortened or deleted, the booking goes with it; a record in the trash releases its room. If the room is already taken at the new time, the meeting dialog tells you before it saves. A calendar record that you drag, or that comes from a connected calendar, is moved all the same. It then has no room any more, and whoever booked it gets a notification. Series without an end are booked a year ahead and go on by themselves.

## External calendars {since=0.16.0}

When a room is also given out outside Flowplan, for example in Nextcloud, admins connect it to that calendar: **Settings → Instance → Rooms**, then the calendar icon next to the room.

| Type | What Flowplan does |
| --- | --- |
| **CalDAV** | Reads the events and enters its own bookings there. You enter the server address, username and app password and choose the room's calendar. |
| **iCal link** | Only reads. Nobody there sees what is booked in Flowplan. |

The room counts as taken as soon as there is an event there, series and all-day events included. Cancelled events and those marked as free don't count. Flowplan reads CalDAV calendars every two minutes, iCal links every ten, and once more right after a booking. Exchange, Microsoft 365 and Google Workspace can only be connected through an iCal link so far.

### Who gets the room when both overlap

The external calendar comes first:

- When the room is taken there, it can't be booked in Flowplan for that time.
- When an event is added there later, your booking loses the room for that time. You get a notification, the event itself stays. Once the time is free there again, your event has the room again.
- A booking that is already running keeps the room to its end. You get a notification then too.

This also holds for bookings that already exist in Flowplan when you first connect the calendar. Under **Given out twice** in the room's calendar dialog, admins see which bookings are affected.

### What is shown where

For events from elsewhere the room display only says **Busy**. Admins can switch on title and organizer; events marked as private stay hidden all the same. The other way round, the external calendar has a booking's title only when you [show it in the room](#what-the-room-shows), otherwise **Busy**. Change Flowplan's bookings in Flowplan: changes in the external calendar are overwritten.

### When the calendar doesn't answer

The times last read keep counting, and Flowplan tries again with growing pauses, at least once an hour. After an hour without an answer, the choice of a room and the settings say so. When you disconnect the calendar, Flowplan deletes the bookings it entered there.

The instance allows servers in your own network with [`FLOWPLAN_CALDAV_ALLOW_PRIVATE`](/configuration-integrations).

## What the room shows {since=0.16.0}

A room display is a TV or tablet that you pair under [Displays](/displays#pairing-a-display) and assign to the room. It only says **Busy** and the time of a booking. Title and name appear once you, as the organizer, switch on **Show title and organiser on the room display**. Events in encrypted spaces, behind a journal PIN or page protection, and records only certain people may see always stay private.

### Live notes in the room {since=0.16.0}

When you switch on **Show the notes in the room** next to the room, the agenda, notes, tasks, decisions and summary are on the room display during the event. What you write on a laptop or phone appears there within seconds. Only the event's organizer can switch this on; it is off at first.

The notes come from the meeting's minutes page and from the [meeting block](/meetings) there or in the calendar record. The **transcript** never appears in the room, nor does the list of people invited.

While a recording runs, the room display says **This meeting is being transcribed**, also when the notes are not shown.

## Checking in {since=0.16.0}

If a room requires a check-in, someone taps **Check in** on the room display from 10 minutes before the start – or in the meeting or calendar record in Flowplan when the room has no display. If nobody comes, the room is released. The event itself stays, and its organizer gets a notification.
