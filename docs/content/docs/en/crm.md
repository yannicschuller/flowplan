---
keywords: CRM, sales, pipeline, deals, opportunities, forecast, customers, companies, contacts
---

# CRM with Flowplan

Flowplan becomes a CRM from building blocks it already has: linked databases for contacts, companies and deals, a board as the pipeline and a dashboard for the forecast and closed deals.

**Related:** [Templates](/templates) · [Contacts](/contacts) · [Dashboards](/dashboards) · [Properties and formulas](/properties-and-formulas#formulas) · [Mail client](/mail-client)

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
- **Duplicates**: **Contacts → Find duplicates** shows records with the same e-mail, the same phone number or a similar name and merges them – per property the value you pick; comments, history, notes and relations (to deals, for instance) move to the record that stays ([Find and merge duplicates](/contacts#find-and-merge-duplicates)).
- **On the phone**: **Contacts → Subscribe as address book (CardDAV)** brings the contacts read-only into Apple Contacts, Thunderbird or DAVx⁵, with a password of its own and only the properties you tick ([CardDAV](/contacts#subscribe-as-an-address-book-carddav)).
