---
keywords: report content, report, reports, abuse, illegal, copyright, phishing, spam, DSA, Digital Services Act, notice and action, statement of reasons, suspend account
---

# Reports of public content

How visitors report published and shared pages and public forms, how the administration decides on them and who hears about it.

**Related:** [Publish on the web](/publishing) · [Sharing](/sharing) · [Forms](/forms#share-a-form) · [Administering the instance](/administration)

## Background {since=0.12.4}

Whoever makes other people's content available on the web is a hosting provider. The EU's Digital Services Act (DSA, Regulation (EU) 2022/2065) requires hosting providers, among other things, to offer an easy electronic way for anyone to report illegal content (Art. 16), to confirm receipt, to decide in a timely and diligent way, to tell the notifier about the decision and to give the affected person a statement of reasons when their content is restricted (Art. 17).

Flowplan brings such a procedure to every instance – self-hosted ones too: the **Report content** link under public pages, a list of the reports for the admins, the decision in one click and the notices to everyone involved. Whether, when and how content is restricted is decided by the instance's admins, never by Flowplan itself – there is no automatic review and no automatic blocking.

> [!IMPORTANT]
> This page describes the feature; it is not legal advice. Whether and which obligations of the DSA or other laws apply to your instance – such as a point of contact (Art. 11, 12), transparency reports (Art. 15, 24) or notifying authorities of suspected serious criminal offences (Art. 18) – depends on who runs the instance and for whom. If in doubt, ask a lawyer.

For child sexual abuse material: download nothing and forward nothing, end the publication and contact the competent authority – the police or an internet hotline in your country.

## Where visitors report {since=0.12.4}

Under every publicly reachable page, the footer row – next to **Legal notice** and **Privacy** if the instance has them – holds an unobtrusive **Report content** link:

- under [published pages](/publishing) and their sub-pages, also with a password or expired,
- under pages shared through a [link with its own permissions](/sharing#links-with-their-own-permissions),
- under [individually shared or published records](/sharing#share-a-single-record),
- under [public forms](/forms#share-a-form) – not under **Members only** forms,
- on the page of a [link to collect files](/folders#collect-files), {since=0.17.0}
- under publications on a [custom domain](/publishing#custom-domain): there the link leads to the instance's own address, because the custom domain shows only the publication.

Not reportable are the [public template gallery](/templates) (filled by the admins themselves) and files someone linked to directly – for those, report the page they are on.

## The report form {since=0.12.4}

The link opens a page of its own under `/report`. Which page is reported is part of its address and shown at the top; it cannot be changed. The form needs no account, works on phones and also without JavaScript.

| Field | |
| --- | --- |
| **Reason** | Illegal content · Child sexual abuse material · Copyright infringement · Fraud or phishing · Personal data without consent · Spam · Other |
| **What is wrong with the content?** | Required, at most 5000 characters: which part of the page is affected and why |
| **Name** and **E-mail address** | Required – except for the reason **Child sexual abuse material**: for it, one may report without either (DSA Art. 16(2)(c)). The address is used only for the receipt and the decision. |
| **I am convinced in good faith that the information is correct and complete.** | Required |

After **Send report**, the page shows a confirmation with the **report number** (such as `R-7K3M-PX2D`). With an e-mail address, the same number arrives as a receipt by e-mail – provided the instance [sends e-mail](/administration#e-mail). Whoever published never learns who reported.

If something is entered under **Contact for reports** (see [Switching reports off](#switching-reports-off)), it is shown below the form.

### Protection against abuse

So that nobody floods the administration with reports, limits apply; beyond them the form answers “Too many reports in a short time”:

- per visitor 5 reports an hour and 20 a day – counted by a hash of the address, in memory only, never stored,
- per e-mail address 10 a day,
- per page 30 a day,
- for the whole instance 300 an hour.

A field invisible to people catches scripts: reports with it filled in are answered as if accepted and discarded. There is no captcha, and the form sets no cookies.

## Notifying the admins {since=0.12.4}

Every new report goes to all of the instance's admins as a notification of the kind **Reports of public content** – to the inbox, as push and with the e-mail summary; chat apps are off. Each admin changes that for themselves under **Settings → Notifications** ([Notifications](/notifications)). Reports with the reason abuse material are marked critical. A tap on the notification opens the report.

While reports are open, they show under [Instance at a glance](/administration#instance-at-a-glance) in the live strip among the notices (with abuse material among the problems), the **Reports** section shows their number, and a dot marks it in the settings sidebar.

## Handling reports {since=0.12.4}

The reports are under **Settings → Instance → Reports** in the **Security** group (`/#settings/instance/reports`). Only the instance's admins see them – signed in in the browser, never with an API token.

### The list

At the top you choose **Status** (**Open**, **Decided**, **All**) and **Reason** and search by the report's number, title, address or text. Open reports come first, the oldest on top; decided ones follow, the newest decision first. Each row shows the state, reason, number, the page's title, the kind of address and when it was reported – and “no longer public” when the address no longer works, for instance because the publication has already ended. **Load more** fetches the next 30.

### One report

A click opens the report on a page of its own (`/#settings/instance/reports/report/<id>`):

- **Reported address** – as a link while it is public, so you check the content as visitors see it.
- **Kind:** publication, share link, shared record or public form.
- **Page** with its workspace. The link opens it in the app – only if you have access there; admin rights alone give none ([What administrators can see](/user-management#what-administrators-can-see)).
- **Made public by:** who published, created the link or (for forms) is responsible for the page – and, if that is someone else, the **Owner of the page**.
- **Notifier:** name and e-mail address, until it is decided.
- **Other reports** about the same page and the **Explanation of the notifier**.

### Deciding

Under **Decide** you may write a **Note**; it goes with the statement of reasons to the person who published and to the notifier. Then one of three decisions:

| Decision | What happens |
| --- | --- |
| **End publication** / **Disable sharing** / **Close form** | The same as the person's own switch: a publication ends completely, with all sub-pages and a custom domain; a share link or a shared record is revoked; a public form is switched off. The address then answers “not found”. |
| **Suspend account** | In addition, the account that made the content public is suspended: it is signed out and cannot sign in until you unlock it under [Users](/user-management). Your own account cannot be suspended. |
| **Dismiss** | Nothing changes; the content stays available. |

Flowplan asks before the first two. Each report is decided exactly once – if two admins decide at the same time, the first decision counts. Every decision is in the [activity log](/administration#activity-log) (`report.restricted`, `report.suspended`, `report.dismissed`, with number and note); a suspension also as a security event ([Security](/security-monitoring#security)).

> [!NOTE]
> Whoever published can publish a page again afterwards or create a new link – Flowplan does not remember blocked content. If that keeps happening, **Suspend account** remains.

## Automatic notices {since=0.12.4}

After the decision, Flowplan sends on its own, each in the recipient's language:

**To the person who made the content public** – and to the page's owner if that is someone else –, for **End publication** and **Suspend account**, a statement of reasons by e-mail and in the inbox (kind **Security notices**). It says:

- what was restricted, such as “The publication of “Guide” was ended.”, and whether the account was suspended,
- the affected address and the reason of the report,
- that the decision is based on a report – without saying whose – and that a person decided, not an automated process,
- the administration's note, if there is one,
- where to turn to if one thinks the decision is wrong, with the report number.

The e-mail goes out even if the person switched e-mails for security notices off; without e-mail delivery on the instance only the inbox remains. Dismissing sends them nothing.

**To the notifier**, if they gave an e-mail address, the outcome: that the content was restricted and is no longer public at the address, or that the administration found no reason to restrict it – with the note, where to turn to if they disagree, and that their name and address have now been deleted. A suspension of the account is not mentioned to them. The language is the one they filled in the form in.

## What is stored and for how long {since=0.12.4}

For each report, Flowplan stores the number, the kind and address of the reported content with its page (and record), who made it public, reason, explanation, the form's language, the time and later the decision with its note, who decided and when.

- **The notifier's name and e-mail address** are deleted as soon as the report is decided. Open reports keep them until then.
- **Decided reports** are deleted two years after the decision; until then they remain, without the notifier's data, as a record of what was decided.
- **No IP address**, no cookies, no tracking. The per-visitor limits count in memory only.
- Sent e-mails stay in the instance's queue for seven days like all e-mails; [backups](/storage-and-backups) contain the reports until they are replaced.

## Switching reports off {since=0.12.4}

The switch is under **Settings → Instance → Reports → Reports on public pages** – on unless you change it. Off, the **Report content** link disappears from all public pages, and the form and its interface answer “not found”. Existing reports stay in the list and can still be decided. Switching is recorded in the activity log.

Below it, under **Contact for reports**, you may enter a contact – such as `abuse@example.org` or a page's address, at most 300 characters. It is shown below the report form and in all notices as the contact for questions and objections. Empty, they say “the administration of this instance”.

Both settings belong to the instance settings that [Export / import settings](/administration#instance) takes along (`contentReports`, `contentReportsContact`).
