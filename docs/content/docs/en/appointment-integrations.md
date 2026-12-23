---
keywords: embed booking page, iframe, website, homepage, appointment workflow, appointment booked, visitor as contact, CRM, webhook, booking API, MCP, list bookings, cancel a booking, frame-ancestors
---

# Website, contacts and workflows for appointments

Show your booking page on your own website, enter visitors as contacts and let bookings start workflows, webhooks or your own scripts. All of it is off until you set it up. The basics are under [Appointments](/appointments) and [Team appointments](/team-appointments).

## On your website {since=0.17.0}

Under **Settings → Workspace → Appointments → On your website** you decide which websites may show your booking page inside themselves. A team page has a list of its own in its settings.

1. Enter the website's address, for example `https://www.example.com`, and choose **Allow**.
2. Open **Show code** and choose what it is about: **The whole booking page** or a single type.
3. **Copy code** and put it into the HTML code of your website.

```html
<iframe src="https://flowplan.example.com/book/anna/introduction?embed=type" title="Introduction" width="100%" height="720" style="border:0" loading="lazy" referrerpolicy="strict-origin"></iframe>
```

This is what the code looks like in principle; always copy your own from the dialog.

| Option | What it does |
| --- | --- |
| **Colours** | **As the device**, **Light** or **Dark**. |
| **Without its own background** | Your website's background shows through. Choose light or dark colours to match it. |
| **Height** | The frame's height in pixels. What does not fit can be scrolled inside it. |

**Which addresses work:** only the website itself, with `https://` and without a path. With and without `www` are two websites, enter both if you use both. `http://` works for `localhost` only, for trying it out. Up to 20 websites can be on the list.

Without an entry no website can show the page. If you remove one, the frame there stays empty from the next visit on. The frame holds no script, sets no cookies and tracks nobody. The list isn't secret: the browser needs it, so anyone who opens the page can find the allowed websites in the technical details of the answer.

**What can't be embedded:** [one-time links](/appointments#one-time-links) and the links from the e-mails to confirm, move or cancel. They belong to one person and always open in a tab of their own. If you chose **Your own page** for after the booking, it opens in the whole window instead of the frame.

If you use a proxy of your own in front of Flowplan, it must not add an `X-Frame-Options` or `frame-ancestors` header to `/book`.

## Visitors as contacts {since=0.17.0}

Flowplan can enter whoever books as a record in a database, for example in the contacts of your [CRM](/crm). Choose the database in the appointment type under **Booking → Enter visitors in**. By default it says **Do not enter**.

You can choose databases with an e-mail property that you may write to. Encrypted and locked databases are not offered; if none fits, the setting is missing.

**What is entered:** name, e-mail address and phone number, as far as the database has properties for them. The answers to your questions are not copied.

**Nobody is there twice:** Flowplan looks for the e-mail address first. If it is there already, only empty fields are filled; what you entered stays. If you switched **Firm only after a click in the e-mail** off, the address is unchecked. Then only new visitors are added and existing records don't change at all.

**Whose rights count:** those of the member who has the appointment, at the moment it becomes firm. Anybody who may not write to the database then enters nobody. With several members the first one who may write counts.

The visitor sees no difference, whether they were there already or not. The page only says beforehand that name, e-mail address and phone number are saved as a contact. A contact **stays** when the booking's details are deleted after 30 days; if somebody asks you to delete their data, delete the record too.

## Starting workflows {since=0.17.0}

Three [triggers](/workflow-nodes#triggers) start a [workflow](/workflows):

| Trigger | When |
| --- | --- |
| **Appointment booked** | The appointment is firm, not already when it is only held. |
| **Booking moved** | It gets another time, by the visitor or by you. |
| **Booking cancelled** | It is called off, by the visitor or by you. |

In the trigger you choose **My booking page** or a team page and, if you like, only certain types. Later nodes get the time, the type, the visitor and the answer to each of your questions as placeholders, for a moved one the previous time too, and the reason if one was given.

**Who may:** a workflow runs for the person who activated it. With **My booking page** it only sees that person's bookings, never those of other members. For a team page the person must manage it, and Flowplan checks that again with every booking. Those workflows also get the answers the visitor gave; the booking page tells visitors so.

When a team hands an appointment over to another member, no workflow starts: nothing changes for the visitor. Workflows after that name the new member.

A workflow's runs show the values they worked with, only to the person it runs for. Runs are deleted on their own, after 30 days by default. What a workflow writes elsewhere, for example into a record or a message, stays there.

## Webhooks {since=0.17.0}

A [webhook](/api-and-webhooks#webhooks) can report `booking.created`, `booking.moved` and `booking.cancelled`. It only gets what the person who set it up may see:

| Whose booking | What the webhook gets |
| --- | --- |
| Their own, on a team page too | Time, type, name, e-mail address, time zone, phone number, answers, reason |
| Others', on a team page they manage | Time, type, members and the visitor's name |
| Everybody else's | Nothing |

So only the person who set up a webhook can switch these events on. As long as they are on, no other owner can change it, but they can switch them off or delete the webhook. A webhook for a single database gets no bookings. [Chat messages](/chat-notifications) name only the type, the visitor's name and the time, because many people read them.

## API and MCP {since=0.17.0}

Everything works with your own rights, as in the interface. Reading needs a token with read access, changing one with write access ([API](/api-and-webhooks)).

| What for | Through the API |
| --- | --- |
| Your page, types, numbers | `GET /api/scheduling/appointments?workspace=…`, for a team page you manage `?team=…` |
| Bookings of a time span | `GET /api/scheduling/bookings?workspace=…&from=…&to=…`, times in milliseconds |
| Cancel a booking | `appointments.cancel` with `bookingId`; the visitor gets an e-mail |
| Set up your page | `appointments.page` (with `websites`), `appointments.create`, `appointments.update`, `appointments.delete` |
| One-time links | `appointments.link` returns the address in the answer, `appointments.linkDelete` withdraws it |
| Calendars | `appointments.calendars`, `appointments.calendarAnswer`; accounts are connected in the browser only |
| Who did not show up | `appointments.noShow` |
| Team pages | `appointments.team`, `appointments.teamDelete`, `appointments.teamMember`, `appointments.teamAnswer` |
| Hand a booking over | `appointments.host` |

For a team type, `appointments.create` takes `teamId`, `together` and `hosts`. You move a booking like a meeting. Only people on the page itself can book.

Through [MCP](/mcp) an AI assistant lists types and bookings with `list_appointment_types` and `list_bookings` and cancels one with `cancel_booking`.
