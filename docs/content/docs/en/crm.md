---
keywords: CRM, customers, contacts, team inbox, shared mailbox, assignment, status, internal note, helpdesk, support
---

# CRM with Flowplan

Flowplan connects databases, boards, dashboards, forms, automations, tasks, the calendar and the mail client into a CRM – and the mail client stays end-to-end encrypted.

**Related:** [Mail client](/mail-client) · [Contacts](/contacts) · [Databases](/databases)

## Team inbox {since=0.16.0}

In a [shared mailbox](/mail-client#sharing-mailboxes) the team works on conversations together. Above the open conversation (on phones below it) you find:

- **Assigned to** – someone with access to the mailbox, or **Nobody**.
- **Status** – **Open**, **Waiting** or **Done**. When a new mail arrives after **Waiting** or **Done**, the conversation is open again (“New reply”).
- **Internal note** – notes for the team only. They are never sent; the sender never sees them. Everyone can delete their own.

Above the list you choose the view: **All**, **Mine**, **Unassigned**, **Open**, **Waiting** and **Done**. Each row shows whom it is assigned to and its status. The loaded mail counts; **Load older** fetches more.

What is assigned to you shows as soon as you unlock mail: as a notice and in the Mail tab below the mailbox (“2 conversations assigned to you”). The server sends nothing for it – it does not know the assignments.

**Privacy.** Your browser stores assignments, statuses and notes encrypted with the shared mailbox's key. The server only sees that something changed – never who, what or about which mail. Someone removed from the mailbox can read none of it after the new key. When sharing ends or the mailbox is deleted, the assignments and notes are gone.
