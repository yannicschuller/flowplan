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
