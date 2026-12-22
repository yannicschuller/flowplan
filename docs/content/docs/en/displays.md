---
keywords: display, television, TV, Apple TV, room display, door sign, signage, pairing, code, QR code, playlist, schedule
---

# Displays: TVs and tablets in the office

Show dashboards, announcements and welcome pages on the screens in your office, managed in one place and without anybody signing in there.

## What a display is {since=0.16.0}

A display is a **device, not a person**. It has an access of its own that reaches only the displays' interface: no search, no settings, no inbox, no administration. It shows exactly what is assigned to it under **Settings → Instance → Displays**.

Displays are off until an administrator switches on **Allow displays** there. While they are off, nothing can be paired and paired displays get no content any more; their entries stay.

## Pairing a display {since=0.16.0}

1. Open Flowplan on the screen. It shows a code of eight characters and a QR code, valid for ten minutes.
2. Enter the code under **Settings → Instance → Displays**, or scan the QR code with your phone.
3. Check the device it names. **Only pair it if you see exactly this code on the screen in front of you**; otherwise choose **Decline**.
4. Choose the workspace, a name and the kind (**Office screen**, **In a meeting room**, **Next to a door**), and the room if there is one. If the device was paired before, its previous entry is preselected. The display then opens, and you choose its content.

You can only pair into workspaces you are a member of yourself. A display that signed out stays in the list; when you pair the next one, **Entry** takes over its playlist and schedule.

## Content and read rights {since=0.16.0}

Under **Edit → Content** you put the playlist together: dashboards, announcements (a database view), calendars, boards, documents, whiteboards as pictures, the room overview, a welcome page with guests and a picture from the media library, and QR codes. Every item can have a duration of its own, otherwise the **Rotation** applies.

- You share content **with your own read rights**. If you lose access or your account is deactivated, the content disappears from the display. The list says with whose rights a display shows things.
- **Show with my rights** takes over content somebody else assigned.
- Pages of end-to-end encrypted spaces, behind a journal PIN or with page protection can't be shown, not later either.
- You don't see the titles of pages you may not read, not even in the administration.

## Times {since=0.16.0}

Under **Times** you set for each weekday when the display is **on**; outside these times the screen goes black. Flowplan doesn't switch the TV itself off. A time window such as 22:00–06:00 runs into the next day.

**Playlists by time of day** show other content at certain times, such as announcements in the morning and a dashboard otherwise. The first playlist that fits and has content applies. All times are in the display's time zone (**General**).

## In the meeting: call and laptop screen {since=0.16.0}

Both need a [media server](/media-server) and a display of the kind **In a meeting room** with a [room](/rooms) assigned.

**Call:** when a booking with a Flowplan meeting is running in the room, the room joins its call at the display. Everybody sees it as a participant of its own, with the room's name and the mark **Room**.

- The room speaks, shows its camera and listens. It can't moderate, write, ring or record.
- Whoever moderates mutes or removes it. The microphone can only be switched on in the room.
- A recording starts only once somebody at the display agreed as well.
- The room leaves the call when the booking ends. If the meeting runs over, it stays for up to ten minutes while nobody has the room next.
- Rooms don't join calls in end-to-end encrypted spaces.

**Laptop screen:** switch on **Laptops may share to this display** under **Edit → General** (off by default). The display then shows a code:

1. On the laptop, open the address on the display (`…/share-screen`) and enter the code. No account is needed.
2. Enter your name and choose **Choose screen**. Keep the page open while you share.

The display names who shares and ends it with the remote. If the room is in a call, everybody there sees the screen too. Only the picture is transmitted, no sound. The code works once, for 15 minutes at most, and only while the display is on.

## Message, identify, remove {since=0.16.0}

Under **Actions**:

- **Message:** a notice or an urgent message for 10 minutes to 24 hours. *Urgent* is above everything.
- **Identify** shows the display's name for ten seconds, **Reload** drops everything cached.
- **Remove** ends its access at once, for example when a device gets lost.

A display without contact for three minutes is listed as **Offline**; after 90 days without contact its access ends. Pairing, assigning and removing are in the [activity log](/administration) and among the [security events](/security-monitoring).

## For developers {since=0.16.0}

The displays' interface (`/api/display/…`) is in the [API description](/openapi); people's API tokens don't reach it.
