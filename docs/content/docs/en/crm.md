---
keywords: CRM, sales, customers, companies, contacts, invitation, event, attendees
---

# CRM with Flowplan

Flowplan becomes a CRM from building blocks it already has: linked databases for contacts, companies and deals, the calendar and the mail client.

**Related:** [Contacts](/contacts) · [Databases](/databases) · [Properties and formulas](/database-properties) · [Mail client](/mail-client)

## Linking invitations to contacts {since=0.16.0}

When a calendar invitation (`.ics`) arrives by mail, **Add to calendar** in the [mail client](/mail-client#newsletters-and-invitations) makes it a record of a database with a date. Under **Link contacts** you pick your **Contacts database** once; Flowplan remembers the choice, encrypted, in the mail settings.

The dialog lists the invitation's organizer and attendees, without your own addresses and without rooms:

- Anyone with the same email address in the contacts database (in an email property) is ticked and linked to the new event. Untick anyone who shouldn't be.
- Anyone who isn't a contact yet becomes a new record with name and email address with **Add as contact** – and is then ticked as well.

The link is a relation from the event's database to the contacts database. If there is none, **Add a “Contacts” property** creates it (you need to be allowed to edit the database); if there are several, choose under **Link through**. The event then shows on every linked contact under **Linked from** (see [Databases](/databases)) and in its history.

Only the record with its title, time and linked contacts reaches the server – not the mail or the invitation itself. No answer goes to the sender.
