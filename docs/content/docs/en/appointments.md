---
keywords: appointments, book an appointment, booking page, appointment type, office hours, introduction, availability, free times, Calendly, Cal.com, reschedule, cancel an appointment, buffer, notice, time zone, e-mail reminder, booking link, Google Calendar, Outlook, CalDAV, connect a calendar, busy times
---

# Appointments

Give others a page where they choose a free time with you themselves. They need no account, see only free times and never your appointments. Every booking becomes a [meeting](/scheduled-meetings).

## Switching it on {since=0.17.0}

**Appointments** is a building block of its own and starts switched off. The owners of the workspace switch it on under **Settings → Workspace → Features** ([Workspace features](/workspace-appearance#workspace-features)); it needs **Scheduled meetings**. Admins can switch it off for the whole instance ([Features of this instance](/instance-features)).

The instance must be able to send e-mail ([setting up e-mail](/configuration-integrations#e-mail-smtp)). Otherwise no booking page can be switched on, and the settings say so.

## Setting up your page {since=0.17.0}

Every member has a page of their own in each workspace, under **Settings → Workspace → Appointments**. The **Appointments** button in **Meetings** leads there too.

1. **Add type** and set what others can book with you.
2. **Switch the booking page on**.
3. **Copy** the address and pass it on, for example `https://flowplan.example.com/book/anna`. Every type has its own address behind it, for example `/book/anna/introduction`.

You can change the end of the address, the name on the page and a welcome text. When you change the address, links with the old one stop working. Search engines don't list the pages. If there is a second address for public pages, the booking pages live there ([public pages](/configuration-storage#own-address-for-public-pages)).

### Appointment types

Clicking a type opens its settings. Everything applies to new bookings; what is already booked keeps its length and place.

| Tab | What you set |
| --- | --- |
| **General** | Whether it can be booked, its name, description, duration, colour and the end of its address. |
| **Times** | As many times as you like per weekday, for example 9 to 12 and 14 to 17, in a time zone of their own. Under **Single days** a date has other times or none at all, during a holiday for example. |
| **Place** | A call in Flowplan, your own link, phone or an address, and a [room](/rooms) if you like. |
| **Questions** | Up to ten questions of your own: short text, long text, choice or phone number, optional or required. The page always asks for a name and an e-mail address. |
| **Booking** | Confirmation by e-mail, gaps before and after, notice, how far ahead, how many appointments a day, and reminders. |

**The places in detail:** A **call in Flowplan** gets a guest link of its own for every appointment. **Calls** and **Guest links** must be on in the workspace for this, otherwise the type is missing on the page. With **Phone** you enter your number, or leave the field empty: then you call, and the page asks for the number. The page only shows which kind of place it is; the link, number or address is in the e-mail once the appointment is firm.

### Which times are free

A time is offered when it lies in your times, notice and gaps fit, and you are not busy. What counts is the same as in [Finding a time](/scheduled-meetings#finding-a-time): your meetings, the calendars synced with database views and records in calendar views that name you, plus appointments already booked or held right now and the calendars you tick under [Your calendars](#your-calendars). The switch **Show when I'm busy in finding a time** changes nothing here. For a type with a room, the room must be free too.

Appointments start every half hour, shorter ones back to back. Your times are in the type's time zone, across the clock change too.

## Your calendars {since=0.17.0}

So that nobody books a time that is already busy in your Google, Outlook or CalDAV calendar, connect it in the settings under **Your calendars**. You need no database view for it. An account you connected before is listed there too. The choice holds in every workspace.

1. **Connect an account:** with Google and Microsoft you sign in at the provider, with CalDAV (Nextcloud, iCloud, Fastmail …) you enter the server address, username and app password. If a provider is missing, the administrators have not [set it up](/configuration-integrations#calendar-sync) yet.
2. **Tick the calendars** that count as busy. Calendars you may only read can be chosen too.
3. If you like, choose a calendar under **Enter bookings in**.

**What counts:** events entered as busy, including all-day ones and series. Events marked free, cancelled or declined by you don't count. The gaps before and after stay free of them too. Whole days are in the time zone of your first appointment type.

**When they are asked:** the overview of free times is up to two minutes old. When someone chooses a time, and again when they confirm it, Flowplan asks every ticked calendar live about exactly that time.

**Not reached:** if a calendar doesn't answer, its last known state counts for one hour at most. After that nobody can book with you until it answers again. The page kindly asks for some patience and gives no reason; you get a notification. Then connect the account again or untick the calendar.

### Entering bookings

With a calendar under **Enter bookings in**, Flowplan enters firm appointments there directly, and moves and deletes them with the meeting. Your e-mail about the booking then has no calendar file, so nothing is in the calendar twice. Google and Microsoft ask for one more permission for this. The choice applies to new bookings; earlier ones stay where they are. If entering doesn't work, Flowplan keeps trying and tells you after about an hour.

**If you delete or move the event in your calendar**, nothing about the booking changes by itself. Flowplan notices after a few minutes, for appointments more than a week away after up to an hour, and asks you in the meeting and under **Upcoming bookings**:

| Answer | What happens |
| --- | --- |
| **Move booking** | The booking gets the time from your calendar, the other person an e-mail. |
| **Keep the old time** or **Enter it again** | The booking stays, your calendar is adjusted. |
| **Cancel booking** | The appointment is cancelled, the other person gets an e-mail. |

## How others book {since=0.17.0}

1. **Choose a time:** days with free times are highlighted in the calendar. Times are shown in the device's time zone, and another one can be chosen.
2. **Fill in the details:** name, e-mail address and your questions.
3. **Confirm:** an e-mail with a link arrives. The time is held for 15 minutes; the appointment is only firm after a click on **Confirm appointment**. So a mail program that opens links in advance confirms nothing. After that the time is free for everyone again.

Once the appointment is firm, an e-mail with the time, the place and a calendar file arrives. If you switch **Firm only after a click in the e-mail** off, the third step falls away. But then someone can block times with other people's or made-up addresses.

A time is never given away twice: when two people choose the same one, one of them gets it and the other picks a new one. What they typed stays.

### Moving and cancelling

Every e-mail contains a personal link. It lets the visitor move or cancel the appointment, with a reason if they like. The link works until a week after the appointment.

You move and cancel it like any other [meeting](/scheduled-meetings#changing-and-cancelling); the other person gets an e-mail with the new time or the cancellation.

## What you see {since=0.17.0}

You get a notification when someone books, moves or cancels. Upcoming bookings are in the settings under **Upcoming bookings** and as a meeting under **Meetings**. In the meeting, **Booking** shows who booked, the answers to your questions and the reason for a change. Only you see the answers. As with any meeting, the owners and editors of the workspace see the name and e-mail address too.

## Permissions at Google and Microsoft {since=0.17.0}

For administrators: enter what you use on the consent screen (Google) or in the app registration (Microsoft; [setting up calendar sync](/configuration-integrations#calendar-sync)). Flowplan asks each person only for what they are using, and for more only when it is needed.

| What for | Google (`https://www.googleapis.com/auth/…`) | Microsoft Graph (delegated) |
| --- | --- | --- |
| Syncing database views | `calendar` | `Calendars.ReadWrite` |
| Appointments: reading busy times | `calendar.calendarlist.readonly`, `calendar.events.freebusy` | `Calendars.ReadBasic` |
| Appointments: entering bookings | also `calendar.events.owned` | `Calendars.ReadWrite` |

If a scope is missing on the consent screen, Google warns the person or refuses the sign-in. In Microsoft tenants that restrict consent, an administrator has to grant the permissions once for everyone. Accounts already connected keep working and need no new sign-in.

## Privacy {since=0.17.0}

- **No cookies, no tracking.** The page loads nothing from other servers.
- **Free times only.** The page doesn't say why a time is missing. A page that is switched off answers like one that never existed.
- **Only times from your calendars.** Flowplan reads and stores only from when to when you are busy, never titles, places or attendees. Google hands out these times only; some CalDAV servers send whole events, of which Flowplan keeps only the times. **Disconnect** deletes them at once.
- **Entered bookings.** Your calendar holds the meeting's title with the person's name, the place and a link to Flowplan. These entries are yours: the deletion after 30 days, disconnecting and deleting your account do not remove them there.
- **Deleted after 30 days.** Name, e-mail address, answers and reason are deleted 30 days after the appointment, or 30 days after it was cancelled. Requests that were not confirmed disappear after a day.
- **When you leave.** If you leave the workspace or delete your account, upcoming appointments are cancelled and your page is deleted with its bookings.
- **Protection against spam.** An invisible calculation and limits per address and type slow down automated requests. IP addresses are only counted in memory, hashed.

Your booking page, the types, the chosen calendars and the bookings are part of your data export.

## Through the API {since=0.17.0}

The commands `appointments.page`, `appointments.create`, `appointments.update` and `appointments.delete` set up your own page through the [API](/api-and-webhooks); `appointments.calendars` and `appointments.calendarAnswer` choose calendars and answer changes made in them. Accounts are connected in the browser only. `GET /api/scheduling/appointments?workspace=…` reads everything with the upcoming bookings. Only people on the page itself can book.
