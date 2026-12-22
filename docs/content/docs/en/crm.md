---
keywords: CRM, sales, pipeline, deals, opportunities, forecast, customers, companies, contacts, team inbox, shared mailbox, assignment, status, internal note, helpdesk, support, serial mail, mail merge, template, placeholder, unsubscribe, newsletter, mail, history, invitation, event, attendees
---

# CRM with Flowplan

Flowplan becomes a CRM from building blocks it already has: linked databases for contacts, companies and deals, a board as the pipeline and a dashboard for the forecast and closed deals. With the mail client come mails and appointments with your contacts, a team inbox in shared mailboxes, templates and serial mail to a filtered view – without the server reading your mail.

**Related:** [Templates](/templates) · [Contacts](/contacts) · [Dashboards](/dashboards) · [Properties and formulas](/properties-and-formulas#formulas) · [Mail client](/mail-client) · [Databases](/databases) · [Properties](/database-properties)

## CRM template {since=0.16.0}

**Templates → Other → CRM** creates a start page with three linked [databases](/databases) and a [dashboard](/dashboards) below it. The start page explains how they fit together and links to everything; the example records show it in action and are easy to delete. The template comes in the language you use Flowplan in.

- **Deals**: every sales opportunity with **Stage** (Lead, Qualified, Proposal, Negotiation, Won, Lost), **Amount**, **Probability** in percent, **Expected close**, **Owner**, **Next step** and the relations **Company** and **Contact**. **Weighted value** is a [formula](/properties-and-formulas#formulas): amount × probability.
- **Contacts**: a [contacts database](/contacts) with the contact card, position, email and phone, plus the person's company and deals.
- **Companies**: type (customer, prospect, partner), industry, website and city, their contacts and deals; **Deal volume** adds up the amounts of their deals (a [rollup](/properties-and-formulas#rollups)).

The relations work both ways: add a contact to a deal and the deal shows up with the contact.

### Pipeline and views

In **Deals**, **Pipeline** is a board by stage: drag a deal into the next column as soon as it moves on. Next to it are the tables **Open** (without won and lost, with the sums of amount and weighted value), **Won**, **Lost** and **Closed**, and the calendar **Close dates** by expected close. Won and lost deals count as done.

Add stages of your own like with any select property. Enter the probability per deal, for example 60 % for a proposal.

### The sales dashboard

The dashboard **Sales dashboard** shows across the deals:

- **Open pipeline** and **Weighted forecast**: the sums of the amounts and weighted values of all open deals.
- **Won** and **Lost**: the sums of the amounts.
- **Pipeline value per stage**: a bar chart of the open deals.
- **Forecast per month**: the weighted value by the month of the expected close.
- **Won and lost**: a donut chart of the closed deals.
- The **Pipeline** as a board to work in.

Everyone sees in the dashboard only what they may see in the deals. If dashboards are switched off for the workspace, the template creates the three databases only.

The template is only created with a connection to the server and is not available as a marketplace package.

## Bring in and keep up contacts {since=0.16.0}

A CRM is only as good as its contacts. In a [contacts database](/contacts):

- **Import**: address books as vCard (`.vcf`) through **Contacts → Import vCard** or as CSV through **Import**; Flowplan matches the usual columns of Google, Outlook and Thunderbird to the contact properties ([Import CSV](/contacts#import-csv)). When the company is a relation to the companies database, the import finds the company by its name; the vCard import adds missing ones.
- **Duplicates**: **Contacts → Find duplicates** shows records with the same e-mail, the same phone number or a similar name and merges them – per property the value you pick; comments, history (calls, notes and attached mails too), text and relations (to deals, for instance) move to the record that stays ([Find and merge duplicates](/contacts#find-and-merge-duplicates)).
- **On the phone**: **Contacts → Subscribe as address book (CardDAV)** brings the contacts read-only into Apple Contacts, Thunderbird or DAVx⁵, with a password of its own and only the properties you tick ([CardDAV](/contacts#subscribe-as-an-address-book-carddav)).

## Mails with a record {since=0.16.0}

When a record has an **Email** property with an address – a contact, a company –, it shows a **Mail** section below its content: the mails from, to and in copy to these addresses, newest first. Several email properties (or several addresses in one, separated by commas) all count.

- They are searched **live in your unlocked mailboxes** – your own and the ones shared with you – in the inbox, **Sent** and the archive (in Gmail "All Mail"). The search runs in your browser only; the server sees neither the mails nor which were found, and none of it is stored. So everyone sees the mails of their own mailboxes.
- When mail is **locked** (or not opened in this tab yet), it shows **Unlock**, which opens Mail. Once unlocked, the record shows the mails.
- A click on a mail opens it in the **mail client**. **Write** starts a new mail to the record's (first) address.
- **Attach** attaches a mail to the record **on purpose**. As with a [mail card](/mail-client#mail-cards-in-pages), its subject, sender, date and – only if you tick it – a short excerpt are then stored **unencrypted in the workspace**, visible to everyone who may read the record; the dialog says so before saving. Only people who have the mailbox open the whole mail. Attached mails are listed under **Attached**; the bin icon detaches them again. Everyone who may edit the record may attach and detach.

The section shows for people who have the [mail client](/mail-client) switched on. Everyone with access to the record also sees attached mails in the **History**.

## History on a record {since=0.16.0}

Above the comments of every record you choose **Comments**, **Activity** or **History**. The **History** shows everything that happened with the record, by day and in time order:

- the **mails** with its addresses – live from your unlocked mailboxes, as in the [Mail](#mails-with-a-record) section – and the attached ones,
- **serial mails** sent to the record, with the subject and who sent them,
- **calls**, **meetings** and **notes** someone noted,
- **appointments** and **tasks** of other databases that link the record: records with a date and a [relation](/properties-and-formulas) to it, such as appointments from a calendar. When their database has a rule for "done" (a status property with "Done" or a checkbox "Done"), they count as tasks,
- the **tasks** in the record's content that have a due date,
- the record's **comments** and **changes**.

Above them are **Last contact** and **Next step**. With **Call**, **Meeting** and **Note** below the history you note something yourself: when (default: now) and what. Flowplan keeps who noted it. Everyone who may edit the record may edit and delete entries; everyone who may read it reads them. Appointments and tasks from databases you may not open do not show.

## Last contact and Next step {since=0.16.0}

Flowplan fills two property types itself – add them like any [property](/database-properties):

- **Last contact**: the newest of calls, meetings, attached mails and linked appointments that have begun. Notes, comments and changes do not count. Mails that are only live in your mailbox are unknown to the server: attach a mail to count it. Serial mails do not count either.
- **Next step**: the earliest open appointment or open task linked to the record – an overdue one too. The history names its title.

Both are date values: you filter ("Last contact more than 30 days ago", "Next step is empty"), sort and show them in every view like a date. Flowplan works them out again as soon as an entry of the history or a linked appointment changes, and every few minutes, so past appointments and tasks in the content count too. They cannot be typed.

Everyone who reads the record sees the same values. So what not everyone may know does not count: private records, properties with their own reading rights, and databases in another space that is not open to the whole workspace or behind a PIN. The history shows it to the people who may read it.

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
