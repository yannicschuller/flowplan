---
keywords: CRM, customers, contacts, team inbox, shared mailbox, assignment, status, internal note, helpdesk, support, companies, serial mail, mail merge, template, placeholder, unsubscribe, newsletter, mail, history, sales, invitation, event, attendees
---

# CRM with Flowplan

With databases, the mail client and tasks, Flowplan becomes a CRM: contacts and companies as records, mails and appointments with them, a team inbox in shared mailboxes, templates and serial mail to a filtered view – without the server reading your mail.

**Related:** [Mail client](/mail-client) · [Contacts](/contacts) · [Databases](/databases) · [Properties](/database-properties)

## Team inbox {since=0.16.0}

In a [shared mailbox](/mail-client#sharing-mailboxes) the team works on conversations together. Above the open conversation (on phones below it) you find:

- **Assigned to** – someone with access to the mailbox, or **Nobody**.
- **Status** – **Open**, **Waiting** or **Done**. When a new mail arrives after **Waiting** or **Done**, the conversation is open again (“New reply”).
- **Internal note** – notes for the team only. They are never sent; the sender never sees them. Everyone can delete their own.

Above the list you choose the view: **All**, **Mine**, **Unassigned**, **Open**, **Waiting** and **Done**. Each row shows whom it is assigned to and its status. The loaded mail counts; **Load older** fetches more.

What is assigned to you shows as soon as you unlock mail: as a notice and in the Mail tab below the mailbox (“2 conversations assigned to you”). The server sends nothing for it – it does not know the assignments.

**Privacy.** Your browser stores assignments, statuses and notes encrypted with the shared mailbox's key. The server only sees that something changed – never who, what or about which mail. Someone removed from the mailbox can read none of it after the new key. When sharing ends or the mailbox is deleted, the assignments and notes are gone.

## Templates and placeholders {since=0.16.0}

A **template** is a text snippet with a subject. You add it in the **Mail settings → Text snippets**: name, **Subject (makes it a template)** and text. While writing you insert it like any snippet (`/` and its name, or **Insert a text snippet**); an empty subject is filled with the template's.

Subject and text can hold **placeholders** from the recipient's record:

- `{First name}`, `{Company}` or any other property of the database, by its name in curly braces. Upper and lower case don't matter.
- `{First name|there}` puts in "there" when the value is empty.
- Select and multi-select values are joined with commas, dates written in your language, people by their names, checkboxes as "yes" or "no". Relations, rollups and formulas stay empty – give them a fallback.

When writing a normal mail, the values come from the database chosen under **Contacts from a database** (see [Mail client](/mail-client#signature-text-snippets-and-contacts)): with exactly one recipient who has a record there, the placeholders are filled; otherwise the fallbacks apply when the mail is sent.

## Serial mail to a view {since=0.16.0}

In a database with an e-mail property, **Send to this view …** (the envelope in the view's toolbar) sends every record of the view a mail of its own – filtered, sorted and searched as the view is right now. Nobody is in To or Cc with others.

1. If mail is locked, unlock it in the dialog with your mail passphrase or a passkey.
2. Pick the account under **From**, with several e-mail properties the one with the address, and a **Template**, or write subject and text. The buttons below the text insert the properties as placeholders.
3. The **Preview** shows each person's mail; the arrows page through. Unknown placeholders hold sending back; the dialog also says for how many people a placeholder without a fallback stays empty.
4. **Send to … people** starts. A progress bar shows how many are out; **Stop** ends the run, the rest gets no mail.

Mails go out from **your browser through your own mail account** while the tab is open; a copy goes to "Sent" as usual. The server sees neither the text nor the mails. After each mail sent, Flowplan notes **subject, time and who sent it** on the record – visible to everyone who may read the record.

### Limits {since=0.16.0}

- **At most 200 recipients per run** and a few runs an hour. If the view shows more, filter it.
- A **pause** lies between two mails, 10 seconds by default (2 to 600). Many providers limit how many mails may go out per minute or day.
- After three failures in a row the run stops; failed addresses are listed.
- Records without a valid address, duplicate addresses and people who unsubscribed are skipped.
- The view needs edit rights; encrypted databases don't send serial mail.

## Unsubscribing {since=0.16.0}

Every serial mail ends with an **unsubscribe line** (required, its text can be changed) and a personal link. The mail also carries the `List-Unsubscribe` header for one-click unsubscribing in mail programs. Who opens the link and presses **Unsubscribe** is unsubscribed: Flowplan ticks the record's checkbox you chose under **Tick unsubscribes in** – without one, the first run adds the property **Unsubscribed**. Every later run skips ticked records and unsubscribed addresses. Untick it like any other checkbox when someone wants mail again.

There is no open tracking: Flowplan never learns who read a mail.

## Linking invitations to contacts {since=0.16.0}

When a calendar invitation (`.ics`) arrives by mail, **Add to calendar** in the [mail client](/mail-client#newsletters-and-invitations) makes it a record of a database with a date. Under **Link contacts** you pick your **Contacts database** once; Flowplan remembers the choice, encrypted, in the mail settings.

The dialog lists the invitation's organizer and attendees, without your own addresses and without rooms:

- Anyone with the same email address in the contacts database (in an email property) is ticked and linked to the new event. Untick anyone who shouldn't be.
- Anyone who isn't a contact yet becomes a new record with name and email address with **Add as contact** – and is then ticked as well.

The link is a relation from the event's database to the contacts database. If there is none, **Add a “Contacts” property** creates it (you need to be allowed to edit the database); if there are several, choose under **Link through**. The event then shows on every linked contact under **Linked from** (see [Databases](/databases)) and in its history.

Only the record with its title, time and linked contacts reaches the server – not the mail or the invitation itself. No answer goes to the sender.

## For admins {since=0.16.0}

**Settings → Instance → Name & version → Mail → Allow serial mail** is on while the mail client is on. Switched off, **Send to this view …** is gone and the server starts no new run; the unsubscribe links of mails already sent keep working.
