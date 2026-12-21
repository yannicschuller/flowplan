---
keywords: CRM, sales, pipeline, deals, opportunities, forecast, customers, companies, contacts
---

# CRM with Flowplan

Flowplan becomes a CRM from building blocks it already has: linked databases for contacts, companies and deals, a board as the pipeline and a dashboard for the forecast and closed deals.

**Related:** [Templates](/templates) · [Contacts](/contacts) · [Dashboards](/dashboards) · [Properties and formulas](/properties-and-formulas#formulas) · [Mail client](/mail-client)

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
- **calls**, **meetings** and **notes** someone noted,
- **appointments** and **tasks** of other databases that link the record: records with a date and a [relation](/properties-and-formulas) to it, such as appointments from a calendar. When their database has a rule for "done" (a status property with "Done" or a checkbox "Done"), they count as tasks,
- the **tasks** in the record's content that have a due date,
- the record's **comments** and **changes**.

Above them are **Last contact** and **Next step**. With **Call**, **Meeting** and **Note** below the history you note something yourself: when (default: now) and what. Flowplan keeps who noted it. Everyone who may edit the record may edit and delete entries; everyone who may read it reads them. Appointments and tasks from databases you may not open do not show.

## Last contact and Next step {since=0.16.0}

Flowplan fills two property types itself – add them like any [property](/database-properties):

- **Last contact**: the newest of calls, meetings, notes, attached mails and linked appointments that have begun. Comments and changes do not count. Mails that are only live in your mailbox are unknown to the server: attach a mail to count it.
- **Next step**: the earliest open appointment or open task linked to the record – an overdue one too. The history names its title.

Both are date values: you filter ("Last contact more than 30 days ago", "Next step is empty"), sort and show them in every view like a date. Flowplan works them out again as soon as an entry of the history or a linked appointment changes, and every few minutes, so past appointments and tasks in the content count too. They cannot be typed.
