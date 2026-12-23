---
keywords: team booking page, team appointments, in turn, round robin, joint appointment, appointment with several people, priority, hand over an appointment, change the host, stand-in, support appointment, job interview, advice
---

# Team appointments

One booking page for a whole team: whoever books gets an appointment with a member who is free, or with several together. Everything else works as with your own [appointments](/appointments).

## Creating a team page {since=0.17.0}

The owners of the workspace create team pages, under **Settings → Workspace → Appointments → Team booking pages**. A new page is off.

1. Enter the team's name and **Create team page**.
2. Under **Members**, choose somebody and **Ask** them. You add yourself with **Join in**.
3. **Add type** and set in the **Team** tab whom the appointment is with.
4. **Switch the booking page on** and pass its address on.

With **Let manage** the owners decide who else may change the page. Whoever manages it changes the page, its types, members and one-time links, sees the team's bookings and can hand them over. Only the owners create and delete pages and decide who manages them.

### Members agree themselves

Only those who agreed can be booked. The member who is asked gets a notification and answers in their own settings with **I'm in** or **Decline**. Until then the name is marked **Asked**. With **Leave** every member can step out again at any time. Only full members of the workspace can take part, no guests.

Nobody in the team learns when or why somebody is busy, not even whoever manages the page.

## In turn or together {since=0.17.0}

| Setting | When a time is free | Who gets the appointment |
| --- | --- | --- |
| **In turn** | At least one chosen member is free. | One free member. Flowplan spreads the bookings evenly. |
| **Together** | All chosen members are free. | All of them together. |

**How it goes in turn:** among the free members the priority counts first: **First**, **Normal** or **Only if nobody else can**. Then the appointment goes to whoever had the fewest bookings of this type in the last 30 days. If that member is no longer free when the booking is confirmed, another one steps in.

A type is bookable **together** once everybody chosen has agreed, **in turn** from the first one on.

Times, gaps and **At most per day** apply to the type as a whole, not per member. Flowplan checks whether somebody is free as on their own page, with every member's connected [calendars](/appointments#your-calendars). If a member's calendar doesn't answer for more than an hour, they are left out in turn until it does. Together, nobody can book then. Only the member themselves is told.

## What others see {since=0.17.0}

At first the page names nobody: whoever books learns with the firm appointment whom it is with. If you switch **Show members** on, the members' names and pictures are on the page.

One-time links, **One-time link only**, public holidays and everything under **Afterwards** work as on [your own page](/appointments#one-time-links).

## Handing bookings over {since=0.17.0}

Another member can take over an upcoming appointment: in the meeting under **Booking**, or for whoever manages the page under **Upcoming bookings**. **Hand over** goes to a certain member or to **Whoever is free and next in turn**. For joint appointments you also choose who hands over.

Only somebody who agreed and is free can take over. If it doesn't work, Flowplan gives no reason. The person who booked gets a changed invitation: time, place and calendar entry stay, only the name changes. Both members are told, and the entry moves to the new member's connected calendar.

When the other person moves the appointment, it stays with the same members. Flowplan enters joint appointments in every member's calendar. If somebody deletes or moves it there, Flowplan asks only that member how to go on.

## When somebody leaves {since=0.17.0}

- **The team:** new bookings go to the others. What is already booked stays until somebody takes it over.
- **The workspace, or their account is deleted:** Flowplan hands upcoming appointments to a free member. The others keep the joint ones. If nobody can take over, the appointment is cancelled and the other person gets an e-mail.
- **The team page is deleted:** its types and links go with it. Booked appointments stay with the members.

## The team's numbers {since=0.17.0}

Whoever manages the page sees bookings, cancellations, moves and no-shows per type and month under **The team's numbers**, for everyone together and not per member. They stay when a member leaves. Under **Your numbers** every member sees their own, including the team's appointments they had.

Only the members an appointment is with see the answers to your questions. The settings of the team page show only the name of the person, neither the e-mail address nor the answers.

## Through the API {since=0.17.0}

`appointments.team` creates or changes a team page, `appointments.teamDelete` deletes it. `appointments.teamMember` asks a member or lets them manage the page, `appointments.teamAnswer` is their own answer. Types are made with `appointments.create` and `teamId`; `together` and `hosts` set whom they are with. `appointments.host` hands a booking over. `GET /api/scheduling/appointments?team=…` reads a team page you manage ([API](/api-and-webhooks)).
