---
keywords: display, television, TV, Apple TV, own TV, at home, room display, door sign, signage, pairing, code, QR code, playlist, schedule
---

# Displays: TVs and tablets

Show dashboards, announcements and welcome pages on the screens in your office or on [your TV at home](#displays-of-your-own), without anybody signing in there.

## What a display is {since=0.16.0}

A display is a **device, not a person**. It has an access of its own that reaches only the displays' interface: no search, no settings, no inbox, no administration. It shows exactly what is assigned to it.

Displays are off until an administrator switches on **Allow displays** under **Settings → Instance → Displays**. While they are off, nothing can be paired and paired displays get no content any more; their entries stay.

## Displays of your own {since=0.16.0}

Every member pairs displays of their own under **Settings → Offline & devices → Displays**, such as the TV or Apple TV at home. Enter the code the screen shows there, or scan its QR code, and choose a workspace and a name. Then you set its [content](#content-and-read-rights) and [times](#times) and send it [messages](#message-identify-remove), as on any other display.

- You see and change only displays you paired yourself, ten at most. Guests can't pair any.
- If you leave the workspace or your account is deactivated, the display no longer shows your content and messages. You can still remove it.
- You can [present documents and whiteboards](/reading-and-presenting#show-on-a-display) on your displays right away and [send calls to them](#sending-a-call-to-a-display), in the workspace you paired them in. Others can't.
- Displays for rooms and doors, the room overview and opening a display for everybody's presentations are up to the administrators.

**For administrators:** the list under **Settings → Instance → Displays** includes the members' displays and names who paired them; you can remove any of them. **Members may pair displays of their own** (on by default) switches pairing off for members. What they have paired keeps running, but can only be removed. If you pair a member's entry again, it is yours from then on.

## Pairing a display {since=0.16.0}

This is how you, as an administrator, pair the screens in the office:

1. Open Flowplan on the screen, for example [in the browser](#in-the-browser). It shows a code of eight characters and a QR code, valid for ten minutes.
2. Enter the code under **Settings → Instance → Displays**, or scan the QR code with your phone. It leads administrators here and everybody else to [their own displays](#displays-of-your-own).
3. Check the device it names. **Only pair it if you see exactly this code on the screen in front of you**; otherwise choose **Decline**.
4. Choose the workspace, a name and the kind (**Office screen**, **In a meeting room**, **Next to a door**), and, if there is one, the [room](/rooms) whose bookings it shows. If the device was paired before, its previous entry is preselected. The display then opens, and you choose its content.

You can only pair into workspaces you are a member of yourself. A display that signed out stays in the list; when you pair the next one, **Entry** takes over its playlist and schedule.

## In the browser {since=0.16.0}

Any device with a current browser can be a display: a TV, a Fire TV, a Raspberry Pi or a tablet next to the door.

1. Open `https://<your-instance>/display` on the device. No sign-in is needed.
2. Pair it with the code it shows, as described above.
3. Choose what it shows. Changes appear at once.

The device stays paired, even after a restart. For permanent use, set up the browser to open the address in full screen when it starts (kiosk mode). Otherwise use the **Full screen** button beside the code.

- **Controls:** the remote's arrow keys and Enter, or touch. On a display with a room, a touch shows the room for one minute.
- **Browsers:** Chrome 68, Safari 12 and Firefox 78 or later. For TVs that means LG from webOS 5 and Samsung from Tizen 5.5, both from 2020. If your TV is older, connect a small device.
- **HTTPS:** only over HTTPS can the page keep the device awake and start while the server can't be reached.
- **Without a connection** the content loaded last keeps running. A note appears after 2 minutes, and after 15 minutes bookings are no longer shown as current. Once the server answers again, the display carries on by itself.
- **Permanent use:** to prevent burn-in, the picture shifts slightly every 3 minutes. After more than 20 hours, the page reloads itself at night between 2 and 5.

## Content and read rights {since=0.16.0}

Under **Edit → Content** you put the playlist together: dashboards, announcements (a database view), calendars, boards, documents, whiteboards as pictures, the room overview, a welcome page with guests and a picture from the media library, and QR codes. Every item can have a duration of its own, otherwise the **Rotation** applies.

- You share content **with your own read rights**. Properties that only some people may read and private records are never shown, not even if you see them yourself. If you lose access, leave the workspace or your account is deactivated, the content disappears from the display. The list says with whose rights a display shows things.
- **Show with my rights** takes over content somebody else assigned.
- Pages of end-to-end encrypted spaces, behind a journal PIN or with page protection can't be shown, not later either.
- You don't see the titles of pages you may not read, not even in the administration.

## Presenting on a display {since=0.16.0}

Documents and whiteboards can be [shown on a display](/reading-and-presenting#show-on-a-display), controlled from a laptop or phone. On [your own displays](#displays-of-your-own) this works without any further setting. To let all members use a display, switch on **Open for presenting** for it as an administrator under **Edit → General**. It is off until you do.

Then all members of the workspace may present there, guests may not. Everything is shown **with the read rights of the person presenting**, never with yours. A running presentation is above the playlist, the room view and also a black screen; only an urgent message and a call the room has joined come first. When the call starts meanwhile, **Join the meeting** stands in the corner. When you switch the option off or remove the display, it ends at once. The start of every presentation is in the [activity log](/administration).

## Times {since=0.16.0}

Under **Times** you set for each weekday when the display is **on**; outside these times the screen goes black. Flowplan doesn't switch the TV itself off. A time window such as 22:00–06:00 runs into the next day.

**Playlists by time of day** show other content at certain times, such as announcements in the morning and a dashboard otherwise. The first playlist that fits and has content applies. All times are in the display's time zone (**General**).

## In the meeting: call and laptop screen {since=0.16.0}

Both need a [media server](/media-server) and a display of the kind **In a meeting room** with a [room](/rooms) assigned.

**Call:** when a booking with a Flowplan meeting is running in the room, the room joins its call at the display. Everybody sees it as a participant of its own, with the room's name and the mark **Room**.

- The room speaks, shows its camera and listens. It can't moderate, write, ring or record.
- Whoever moderates mutes or removes it. Microphone and camera are off after joining and can only be switched on in the room. A display at the door does not offer to join.
- A recording starts only once somebody at the display agreed as well.
- The room leaves the call when the booking ends. If the meeting runs over, it stays for up to ten minutes while nobody has the room next.
- Rooms don't join calls in end-to-end encrypted spaces.

**Laptop screen:** switch on **Laptops may share to this display** under **Edit → General** (off by default). The display then shows a code:

1. On the laptop, open the address on the display (`…/share-screen`) and enter the code. No account is needed.
2. Enter your name and choose **Choose screen**. Keep the page open while you share.

The display names who shares and ends it with the remote. If the room is in a call, everybody there sees the screen too. Only the picture is transmitted, no sound. The code works once, for 15 minutes at most, and only while the display is on.

## Sending a call to a display {since=0.16.0}

When a meeting is already running and you need a room for it, bring one in from the call: **More → Send to a display**. You can choose

- **free rooms** with a display that is on right now and that you may book. One click books the room until the meeting ends, at most until the next booking, and the room joins by itself. If the meeting has no planned end, you hold the room for an hour; that goes on while the call runs and nobody else has booked it.
- **your own displays**, such as the TV at home. They only watch and listen, without a microphone or camera.

Nobody can listen into a room from afar: the microphone and the camera stay off until somebody at the display switches them on, and before that the server accepts nothing from the room. The display shows who sent the call and ends it with **End it here**. You and everybody who moderates take it out again under **Send to a display** or in the list of people. The room is free again at once.

- If somebody else takes the room at the same moment, one of you gets it and the other is told that it is taken.
- If the display does not join within three minutes, the room becomes free again.
- Guests can't send. Calls in end-to-end encrypted spaces and calls without a [media server](/media-server) can't be sent.
- A running recording needs the room's consent first.

**For administrators:** under **Edit → General**, switch **Calls may be sent to this display** off for a room's display (on by default).

## Message, identify, remove {since=0.16.0}

Under **Actions**:

- **Message:** a notice or an urgent message for 10 minutes to 24 hours. *Urgent* is above everything.
- **Identify** shows the display's name for ten seconds, **Reload** drops everything cached.
- **Remove** ends its access at once, for example when a device gets lost.

A display without contact for three minutes is listed as **Offline**; after 90 days without contact its access ends. Pairing, assigning and removing are in the [activity log](/administration) and among the [security events](/security-monitoring).

## For developers {since=0.16.0}

The displays' interface (`/api/display/…`) is in the [API description](/openapi); people's API tokens don't reach it.
