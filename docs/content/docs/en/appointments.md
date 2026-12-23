---
keywords: appointments, book an appointment, booking page, appointment type, office hours, introduction, availability, free times, Calendly, Cal.com, reschedule, cancel an appointment, buffer, notice, time zone, e-mail reminder, booking link, Google Calendar, Outlook, CalDAV, connect a calendar, busy times, one-time link, public holidays, no-show, thank-you page, fill in the form
---

# Appointments

Give others a page where they choose a free time with you themselves. They need no account, see only free times and never your appointments. Every booking becomes a [meeting](/scheduled-meetings). For several members there are [team appointments](/team-appointments).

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
| **General** | Who can book it, its name, description, duration, colour and the end of its address. |
| **Times** | As many times as you like per weekday, for example 9 to 12 and 14 to 17, in a time zone of their own. Under **Single days** a date has other times or none at all, during a holiday for example. |
| **Place** | A call in Flowplan, your own link, phone or an address, and a [room](/rooms) if you like. |
| **Questions** | Up to ten questions of your own: short text, long text, choice or phone number, optional or required. The page always asks for a name and an e-mail address. |
| **Booking** | Confirmation by e-mail, gaps before and after, notice, how far ahead, how many appointments a day, and reminders. |
| **Afterwards** | What the page shows after booking and which e-mails go out after the appointment ([After the appointment](#after-the-appointment)). |

**The places in detail:** A **call in Flowplan** gets a guest link of its own for every appointment. **Calls** and **Guest links** must be on in the workspace for this, otherwise the type is missing on the page. With **Phone** you enter your number, or leave the field empty: then you call, and the page asks for the number. The page only shows which kind of place it is; the link, number or address is in the e-mail once the appointment is firm.

### Public holidays

Under **Times → Public holidays** you choose a country and, where there are any, a region such as a federal state or a canton. Nobody can book on the public holidays then. The next ones are listed below: untick a day and it is open again. An entry under **Single days** always comes first.

Flowplan works the holidays out itself and asks no service. It knows 20 countries: Germany, Austria, Switzerland, Liechtenstein, France, Luxembourg, Belgium, the Netherlands, Italy, Spain, Portugal, Poland, Czechia, Denmark, Norway, Sweden, Finland, the United Kingdom, Ireland and the USA. Holidays of single municipalities, half days and days set once are missing, in Spain those of the regions too. Enter them under **Single days**.

### Which times are free

A time is offered when it lies in your times, notice and gaps fit, and you are not busy. What counts is the same as in [Finding a time](/scheduled-meetings#finding-a-time): your meetings, the calendars synced with database views and records in calendar views that name you, plus appointments already booked or held right now and the calendars you tick under [Your calendars](#your-calendars). The switch **Show when I'm busy in finding a time** changes nothing here. For a type with a room, the room must be free too.

Appointments start every half hour, shorter ones back to back. Your times are in the type's time zone, across the clock change too.

## One-time links {since=0.17.0}

A one-time link is good for exactly one booking, for a job interview for example. You create it in the settings under **One-time links**, choose the appointment type and how long it is valid (30 days by default, a year at most) and note who it is for if you like. Copy it right away: Flowplan stores only a fingerprint of it and can't show it again later.

| State | What applies |
| --- | --- |
| **Open** | The link can be used. |
| **Being booked** | Someone holds a time but has not confirmed it yet. Until then nobody else can book. |
| **Used** | The appointment is firm. If it is cancelled, the link is open again until it ends. |
| **Ended** | It no longer works and leaves the list 30 days later. |

**Withdraw** ends a link at once; an appointment that is already firm stays. Whoever opens a used, ended or withdrawn link sees the same as at an address that never existed. Your booking page must be on, and the type must not be off.

**Invited people only:** under **General → Who can book it** choose **One-time link only**. The type is not on your page then, and its own address answers like one that never existed. An appointment can be moved and cancelled through its link as usual. Only the button to book again is missing in the e-mails; pass on a new one-time link for that.

## Fill in through the link {since=0.17.0}

If you already know something about the person, add it to the address, to a one-time link as well:

```text
https://flowplan.example.com/book/anna/introduction#name=Eva%20Guest&email=eva@example.com&q1=Website
```

There are `name`, `email`, `phone` (when the page asks for the number) and `q1`, `q2` … for your questions in their order. For a choice the answer must read exactly as it does there. Everything is visible in the form, can be changed and is checked like typed text; what doesn't fit is left out. The details stand behind a `#`: the browser doesn't send that part, so it ends up in no log.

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

## After the appointment {since=0.17.0}

In the **Afterwards** tab of a type you set what happens after a booking.

**Once the appointment is firm**, the page shows the confirmation, with a text of your own below it if you like. Write links as an address or as `[text](https://…)`. With **Your own page** the visitor goes on to an `https://` address of yours after a few seconds. Flowplan passes nothing on to it, neither the name nor the time nor the page the visitor comes from.

**Say thank you** sends an e-mail with your text after the appointment, right after its end or up to two weeks later. It applies to appointments booked after you switch it on.

**Who did not show up:** in the settings under **Past bookings** you mark an appointment as **Did not show up**. **Undo** takes it back. If you like, the person then gets an e-mail with your text and a link to book again. It only goes out after ten minutes, so you can change your mind.

Both e-mails start switched off. Each goes out once at most, never about a cancelled appointment and never after the person's details have been deleted. Whoever did not show up gets no thank-you.

### Your numbers

**Your numbers** shows bookings, cancellations, moves and no-shows of the last year, per type and month. They stay when the visitors' details are deleted. Only you see them. Flowplan doesn't count visits to your page.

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
- **Deleted after 30 days.** Name, e-mail address, answers and reason are deleted 30 days after the appointment, or 30 days after it was cancelled. Requests that were not confirmed disappear after a day. The time, the type and whether someone showed up stay for your numbers, with no link to the person.
- **When you leave.** If you leave the workspace or delete your account, upcoming appointments are cancelled and your page is deleted with its bookings. [Team appointments](/team-appointments#when-somebody-leaves) go to others.
- **One-time links.** Only a fingerprint (SHA-256) of the link is stored, along with your note.
- **Protection against spam.** An invisible calculation and limits per address and type slow down automated requests. IP addresses are only counted in memory, hashed.

Your booking page, the types, the one-time links, the chosen calendars and the bookings are part of your data export.

## Through the API {since=0.17.0}

The commands `appointments.page`, `appointments.create`, `appointments.update` and `appointments.delete` set up your own page through the [API](/api-and-webhooks); `appointments.calendars` and `appointments.calendarAnswer` choose calendars and answer changes made in them. Accounts are connected in the browser only. `appointments.link` creates a one-time link and returns its address in the answer, `appointments.linkDelete` withdraws it, `appointments.noShow` marks who did not show up. `GET /api/scheduling/appointments?workspace=…` reads everything with the upcoming and past bookings and your numbers. Only people on the page itself can book.
