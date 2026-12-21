---
keywords: CRM, sales, pipeline, deals, opportunities, forecast, customers, companies, contacts
---

# CRM with Flowplan

Flowplan becomes a CRM from building blocks it already has: linked databases for contacts, companies and deals, a board as the pipeline and a dashboard for the forecast and closed deals.

**Related:** [Templates](/templates) · [Contacts](/contacts) · [Dashboards](/dashboards) · [Properties and formulas](/properties-and-formulas#formulas) · [Mail client](/mail-client)

## Bring in and keep up contacts {since=0.16.0}

A CRM is only as good as its contacts. In a [contacts database](/contacts):

- **Import**: address books as vCard (`.vcf`) through **Contacts → Import vCard** or as CSV through **Import**; Flowplan matches the usual columns of Google, Outlook and Thunderbird to the contact properties ([Import CSV](/contacts#import-csv)). When the company is a relation to the companies database, the import finds the company by its name; the vCard import adds missing ones.
- **Duplicates**: **Contacts → Find duplicates** shows records with the same e-mail, the same phone number or a similar name and merges them – per property the value you pick; comments, history, notes and relations (to deals, for instance) move to the record that stays ([Find and merge duplicates](/contacts#find-and-merge-duplicates)).
- **On the phone**: **Contacts → Subscribe as address book (CardDAV)** brings the contacts read-only into Apple Contacts, Thunderbird or DAVx⁵, with a password of its own and only the properties you tick ([CardDAV](/contacts#subscribe-as-an-address-book-carddav)).
