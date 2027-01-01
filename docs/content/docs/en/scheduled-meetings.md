---
keywords: meeting, scheduled meetings, appointment, invitation, calendar invitation, ICS, iCalendar, accept, decline, reminder, join link, agenda, minutes, minutes page, series, recurring, find a time, free/busy, poll, Doodle, guest link, guest, waiting room, in a meeting, Zoom, Teams, video conference, Google Meet, Calendly, scheduling, meeting link
---

# Scheduled meetings

Plan meetings with an invitation, an agenda and a minutes page, find a time that suits everyone, and let guests without an account join the call through a link. Recordings and transcripts of meetings are the [Meetings](/meetings) block.

## Switching meetings on {since=0.14.0}

**Scheduled meetings** and **Guest links** are two building blocks of their own and start switched off in every workspace. The owners switch them on under **Settings → Workspace → Features** ([Workspace features](/workspace-appearance#workspace-features)). Guest links also need [Calls](/calls); without calls a meeting is an invitation with a minutes page and no join link. Admins can switch both off for the whole instance ([Features of this instance](/instance-features)).

Meetings are for members of the workspace; workspace guests cannot be invited. Viewers of the workspace answer invitations and join, but plan no meetings of their own. {since=0.17.1} People without an account are invited by e-mail.

## Planning a meeting {since=0.14.0}

The next meetings also show in the sidebar's **Calendar** tab ([tabs](/pages-and-spaces#tabs-in-the-sidebar)), a running one with **Join now** {since=0.14.3}. They show there with your calendars' events in one agenda for today, tomorrow and the next days; the week is at the top, and tapping the month's name shows the whole month. {since=0.16.0} **All calendars** below opens them [in one view](/device-calendars#all-calendars-in-one-view). {since=0.17.0} Open **Meetings** in the sidebar and click **Plan** – or **Plan a meeting** in the toolbar of a calendar view. Then the meeting also gets a record there that moves with the meeting.

Planning goes in steps: **What** (title, a fixed time or a poll), **When**, **Who**, **Extras** and **Summary**, on wide screens with a preview beside them. A title is enough: **Plan** creates the meeting right away at the next half hour, 30 minutes long; for a poll, **Start the poll** proposes three times on the next working days. **Continue setting up** goes through the other steps; **Who** and **Extras** can be skipped. **Plan now** creates everything in one go – if something fails, none of it is saved. {since=0.14.1}

| Field | What it does |
| --- | --- |
| **Title**, **Start**, **Length**, **Time zone** | When the meeting takes place. The time is in the chosen time zone; everyone sees it in their own. |
| **Repeat** | Daily, weekly, monthly or yearly, with an interval, until a date or for a number of times. A series keeps its time of day, also across the clock change. |
| **Room** | A meeting room for this time, once the administrators have added rooms ([Booking rooms](/rooms)). {since=0.16.0} |
| **Invited** | Members of the workspace. **More people by e-mail** invites addresses without an account (one per line, `Name <address@example.org>` works too) – only when the instance can send e-mail. |
| **Agenda and minutes page in** | A space where you may create pages. The minutes page is made there ([below](#agenda-and-minutes)). |
| **Agenda** | One item per line; it shows in the invitation and on the minutes page. |
| **Reminder** | How long before the start everyone gets a notification (10 minutes by default). |
| **Create a guest link** | With the Guest links block: a link through which people without an account take part ([below](#guest-links-and-the-waiting-room)). |

**Plan** sends everyone invited a notification and an e-mail with a calendar file (`.ics`) that calendar apps recognise as an invitation. The sender is the instance's address with your name – your own address goes to nobody, and everyone sees only themselves in their file.

### All-day meetings {since=0.17.1}

With **All day** in the **When** step (or when editing), a meeting takes a day without a time, such as a team day. It is on that day for everyone, whatever their time zone, and the invitation's calendar file carries only the date. It has no call and no guest link, and it takes up nobody's time: **Find a time** and your status pass over it. A room, however, is booked for the whole day. It can repeat; polls and booked appointments always have a time.

As the **Reminder**, choose **On the morning of the day** (9:00) or **The evening before** (18:00). It comes at that time wherever each person is: the time zone of the device they last opened Flowplan on counts, otherwise the meeting's. {since=0.18.0}

The quickest way to plan one is [from “All calendars”](/device-calendars#planning-a-meeting-from-the-calendar). When you turn a meeting with a time into an all-day one, its guest link stops working.

### Changing and cancelling

The organiser and everyone who may edit the meeting's space change and cancel it (without a space: the workspace's owners and editors). A new time, title or agenda goes out as a change of the same invitation – calendar apps replace the event instead of adding a second one; with a new time Flowplan asks everyone for their answer again. Whoever is taken off the list gets a cancellation.

**Cancel meeting** sends everyone a cancellation and deletes the meeting with all invited addresses; the minutes pages stay. In a series, **Cancel the next meeting** cancels only that one.

## The meeting at a glance {since=0.14.0}

An opened meeting shows a card at the top with the title, the time, the time zone and the status (**Planned**, **Running now**, **Time is being voted on**) and the two main buttons **Join** and **Minutes**. Groups follow below: your answer, the agenda, **Participants** with their roles and answers, the **Guest link** and **Take over action items**. **Edit** and **Cancel meeting** sit in a bar that stays at the bottom while you scroll. On a phone everything fits the width; the buttons share the line. {since=0.14.0}

## Accepting, declining, joining {since=0.14.0}

- **Members** answer in the meeting with **Accept**, **Maybe** or **Decline**. The reminder comes as a notification; a click opens the meeting.
- **People without an account** use the **Respond** button in their e-mail. The page shows the title, the time, the agenda and the organiser's name – nothing about the others invited – and takes the answer only with a click, so a mail program that opens links in advance answers nothing. The link is signed, lasts until a week after the meeting and stops working once the person is uninvited or the meeting is deleted.
- **Join** opens the meeting's call ([Calls](/calls)) – with the [device check](/calls#before-you-join-the-device-check) first. {since=0.14.0} the organiser, everyone invited who did not decline and whoever manages the meeting speak with audio, video and screen.
- **Longer than planned:** when the call runs past the planned end, the meeting stays under **Meetings** and in the **Calendar** tab with **Live** and **Join** until the call ends. {since=0.15.0}
- **On another device:** when you are already in the call on one device, your other devices show **You are in a call on another device** at the top with **Join here** – then you choose as usual whether the device joins as well or takes over ([On more than one device](/calls#on-more-than-one-device)). {since=0.15.0}

While a meeting you accepted (or organise) runs, Flowplan shows you as **in a meeting** ([presence](/chat#presence-and-status)) – only that, never which meeting. With your busy times shared, it says until when, and busy times of your connected calendars count too. {since=0.16.0}

## Agenda and minutes {since=0.14.0}

With a space, planning makes a page from a template: a link to the meeting, the **Agenda**, the **Participants**, **Notes**, **Decisions** and **Action items** as a task list. The meeting links to the page (**Minutes**), the page to the meeting. People invited who cannot read the space get the page shared with them to edit.

- **Series:** the series gets an overview page, and each meeting its own minutes page under it – made once the meeting starts or someone opens its **Minutes**.
- **Take over action items:** open tasks of the minutes page become records of a database you may add to with one click – each task once, with a link back to the meeting.
- **Polls and attendance:** the result of a [poll in the call](/call-features#polls) goes into the minutes at the end; under **Attendance** the organiser and whoever may edit the meeting see who was there and when ([Who was there](/call-features#who-was-there)). {since=0.14.0}

## Finding a time {since=0.14.0}

**Find a time** in the planning dialog asks when you and everyone invited are busy in the next two weeks and suggests free times on weekdays between 8:00 and 18:00. It counts:

- meetings someone organises or is invited to and did not decline,
- events of calendars someone connected (Google, Microsoft 365, CalDAV – through [calendar sync](/views#calendar)),
- timed records in calendar views of the workspace whose person property names them.

Only **busy times** are visible – never titles, contents, calendars or databases. All-day records do not count as busy. Events marked **free** in a connected calendar do not count; **out-of-office** events do, all-day ones too. {since=0.16.0} Whoever does not want this switches off **Show when I'm busy in finding a time** under **Settings → Notifications → Channels → Meetings** {since=0.14.1}; then nobody sees anything, not even whether the person is free.

### The scheduling grid {since=0.16.0}

With **Find a time** the dialog shows a grid for the meeting's day, as in Outlook: one row per person and **All** for everyone together, the hours from 7:00 to 20:00 (scroll for the rest), busy times as grey blocks without titles. Whoever does not share their times shows striped with **No information**.

- **The meeting** is a frame over all rows. Drag it to move it, drag its edges to change the length, in 15-minute steps. With the keyboard, the arrow keys move it and **Shift** + arrows change the length.
- **Overlaps** turn the frame red and list who is busy below it.
- **←** and **→** or the date change the day; **Next free time** jumps to the next time everyone is free (weekdays 8:00 to 18:00).
- The frame and the fields for day, start and end are the same time: a change in one shows in the other.

On a phone the rows scroll sideways and are big enough to tap; tapping a free spot moves the meeting there.

### Letting others book {since=0.17.0}

With [Appointments](/appointments) others choose a free time with you themselves, without an account, on a page with its own address. Every booking becomes a meeting.

### Letting people vote

Instead of one time, the kind **Poll** proposes several (up to 20). Everyone invited votes **Yes**, **Maybe** or **No** – members in the meeting, people without an account through the link in their e-mail, without seeing the others' votes. Whoever manages the meeting sees the totals and clicks **Take this time**: then the invitations with their calendar files go out.

## Guest links and the waiting room {since=0.14.0}

With the **Guest links** block, the organiser and whoever manages the meeting create a **guest link** in the meeting. People invited without an account get it in their e-mail.

- **The guests' start page:** whoever opens the link sees the title, the time and who organises the meeting, enters a name and checks camera, microphone and speaker ([device check](/calls#before-you-join-the-device-check)) – with microphone or muted, with or without camera. **Enter the waiting room** knocks. In the waiting room the page calmly shows when it is their turn; if they are refused or the meeting is over, it says so clearly. {since=0.14.0}
- **Waiting room:** whoever waits appears at the top of the meeting and of the call in a coloured banner (**2 waiting in the waiting room**), everyone who moderates gets a short notice with a soft sound in the call, and the organiser a notification. **Admit** lets one person in, **Admit everyone** all of them, **Refuse** sends them away, **Remove** takes them out even in the middle of the call. {since=0.14.0}
- **Only the call:** guests speak, show their camera and share their screen once someone from the meeting has started the call. They do not write in the call's chat, do not point at shared screens and see nothing else of the workspace.
- **Recording only with consent:** when a moderator wants to [record](/media-server#recording) the call, the guest page asks the guests too; recording starts only when everyone has agreed. While a recording runs, guests join the call only by agreeing. {since=0.14.0}
- **A shared page:** when a page is shared through a [share link](/sharing), **Show to guests** puts it beside the call – with that link's rules (password, end date, role).
- **No traces:** guests have no account and get no cookie. Only the name they enter is kept, while the meeting exists; requests are limited per address and meeting, and addresses are used only in memory and only hashed for that.
- **The link in the meeting:** one line with **Copy**; under **⋯**, **New link** makes every earlier link invalid and **Withdraw link** closes the waiting room. **Show a page to guests** opens the field for the share link. {since=0.14.0}

## Through the API and MCP {since=0.14.0}

Through the [API](/api-and-webhooks) you plan and change meetings with the `scheduling.*` commands; `GET /api/scheduling/meetings`, `/meeting` and `/freebusy` read them. An AI assistant lists your meetings with `list_scheduled_meetings` and plans one with `create_scheduled_meeting` ([MCP tools](/mcp-tools)).
