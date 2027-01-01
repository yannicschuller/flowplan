---
keywords: e-mail, mail to flowplan, mailgun, postmark, imap, inbound, service desk, requester, reply by e-mail
---

# Inbound e-mail

Workspace owners create addresses with **Create address** under **Settings → General → Inbound e-mail** that file incoming e-mail in Flowplan:

- **Target page**: every e-mail becomes a new subpage. The subject is the title, the text (cleaned HTML or plain text) the content, with sender and date above it. {since=0.18.0} What Flowplan adds is in the language of the person who created the address, the date in their time zone and clock format. Attachments become files of the new page; embedded images (`cid:`) appear in place, all other attachments as a list below.
- **Target database**: every e-mail becomes a record. The subject is the title, the text the record's content, the sender address goes into the first e-mail property (if there is one), the e-mail's date is the creation date, and attachments go into the first files property (otherwise as a list into the content).
- **Allowed senders**: addresses (`ada@example.org`) or domains (`example.org`, exactly that domain). E-mails from other senders are not stored but noted in the audit log.
- **Signing key** (optional): see below.

The address acts with the permissions of the person who created it. If they lose write access to the target or the target is locked, the address stops accepting mail (the list shows the error).

Security and limits:

- Every address has a random 32-character token. **Generate a new token** invalidates the current address at once.
- HTML from e-mails is cleaned like guest content: no scripts, forms, styles or frames; remote images (e.g. tracking pixels) are removed, links stay.
- Attachments: at most 20 per e-mail, 10 MB per file, 25 MB together; larger ones are named in the text. The file type is checked against the content, photos lose their location; only images and PDFs open in the browser, everything else is downloaded. Attachments count towards the workspace's storage quota and the daily budget for anonymous uploads (200 MB per address and day, plus `FLOWPLAN_ANONYMOUS_UPLOAD_MB` for the whole instance).
- {since=0.18.0} Flowplan does not accept an e-mail above 40 MB. The list of addresses then says who sent it, as far as that is known.
- At most 60 e-mails per address and hour (rejected ones count too); beyond that Flowplan answers 429 and the provider retries later.
- The same `Message-ID` is stored only once per address. Without a `Message-ID`, sender, subject, date and text count.
- The sender address of an e-mail can be forged. The sender list is a pre-filter; above all the token must stay secret. For webhooks the signing key adds protection.

## Via webhook (Mailgun, Postmark, SendGrid, Cloudflare)

Without further setup Flowplan accepts e-mail as a `POST` to the webhook address shown in the list:

```
https://flowplan.example.com/api/inbound-mail/<token>
```

Flowplan recognises the format from the content:

| Provider | Setup |
| --- | --- |
| **Mailgun** | *Receiving → Create Route*: an expression such as `match_recipient("flowplan@mg.example.com")`, action *Forward* to the webhook address. Enter Mailgun's *HTTP webhook signing key* as the signing key; Flowplan then checks `timestamp`, `token` and `signature` (at most 15 minutes old). |
| **Postmark** | Server → *Inbound* stream → *Webhook URL* = the webhook address. Postmark sends JSON with `FromFull`, `TextBody`, `HtmlBody` and `Attachments`. |
| **SendGrid** | *Settings → Inbound Parse → Add Host & URL*: domain and webhook address. With *POST the raw, full MIME message* the whole e-mail arrives (`email`), otherwise the fields `from`, `subject`, `text`, `html`, `attachment-info` and `attachment1…`. |
| **Cloudflare Email Routing** | An Email Worker rule that passes on the raw e-mail (example below). |
| **Your own scripts** | JSON or `multipart/form-data` with `from`, `to`, `subject`, `text`, `html`, `messageId`, `date` and `attachments` (JSON: `[{ "filename", "contentType", "content" (base64), "contentId" }]`, multipart: file fields) – or the whole e-mail as `raw` (text) or `rawBase64`, or as the body with `Content-Type: message/rfc822`. |

Cloudflare Email Worker:

```js
export default {
  async email(message, env) {
    const raw = await new Response(message.raw).arrayBuffer();
    const body = new Uint8Array(raw);
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.FLOWPLAN_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, body))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const res = await fetch(env.FLOWPLAN_URL, {
      method: "POST",
      headers: { "Content-Type": "message/rfc822", "X-Flowplan-Signature": `sha256=${sig}` },
      body,
    });
    if (!res.ok) message.setReject(`Flowplan: ${res.status}`);
  },
};
```

**Signing key**: when an address has one, every delivery needs either the header `X-Flowplan-Signature: sha256=<hex>` (HMAC-SHA256 of the unchanged body with the key, as with Flowplan's own webhooks) or Mailgun's signature fields. Otherwise Flowplan answers 401.

Answers: `200` with `{"status": "stored" | "duplicate" | "rejected"}` – rejected and duplicate e-mails get 200 too, so the provider does not retry. `401` invalid signature, `404` unknown token, `409` target not writable, `413` too large or daily budget reached, `415` unknown format, `429` hourly limit.

## Via an IMAP mailbox

Instead of a provider, Flowplan can poll a mailbox of your own (every two minutes, unread e-mail). The administrators set `INBOUND_IMAP_HOST`, `INBOUND_IMAP_USER`, `INBOUND_IMAP_PASSWORD` and `INBOUND_MAIL_DOMAIN` for it ([Configuration](/configuration-integrations#inbound-e-mail-imap)). Each address in the list then reads

```
inbox+<token>@mail.example.com
```

(plus addressing: the part before `+` is the mailbox's user name). Flowplan looks for the token in `To`, `Cc`, `Delivered-To` and `X-Original-To`. Processed, duplicate, rejected and unroutable e-mails are marked as read; when the hourly limit or daily budget is reached they stay unread for the next round.

## Via the API

With an owner's **write token**: `GET /api/inbound-mail?workspace=<id>` lists the addresses; `POST /api/command` with `inbound.save` (create or change: `pageId`, `senders`, optionally `label`, `secret`, `id`), `inbound.rotate` and `inbound.delete` manages them.

Since 0.14.3 `inbound.save` also takes `replies`, `requesterField` and `repliesUnknown` (replies to requesters), and `senders` may contain `*` (every sender); `inbound.review` with `id`, `review` and `decision` (`approve` or `reject`) decides on a held-back e-mail. The listing adds `everyone`, `replies`, `repliesUnknown`, the property and the review list (`review`). {since=0.14.3}

## Accept every sender {since=0.14.3}

For a public support address, switch on **Accept every sender** when you create or **edit** the address (pencil in the list). Enter whole domains as `@company.com`; senders on the list still get in without review. For everyone else:

- Each sender has its own limits: at most 5 e-mails per hour and 20 per day to this address. Beyond that the e-mail is dropped. Only a hash of the address is counted, never the address itself, and deleted after a day.
- Flowplan checks the mail server's verdict (SPF, DKIM, DMARC from `Authentication-Results`; with SendGrid and Mailgun from their fields). Only a pass that matches the sender's domain counts – and only when it comes from your own IMAP mailbox with `INBOUND_MAIL_AUTHSERV_ID` or the webhook delivery is signed.
- E-mails without a passed check wait in the **review list** below the address: sender, subject, time and reason. **Approve** files the e-mail as if it had passed; **Reject** drops it. After 14 days it disappears on its own. Flowplan keeps nothing more about rejected senders.

## Replies to requesters {since=0.14.3}

For an address that leads into a database, **Replies to requesters** switches on answering by e-mail. The sender's address then goes into the chosen e-mail property; without a choice Flowplan uses one called “Requester” and creates it if it is missing. The instance needs outgoing mail (SMTP) and `INBOUND_MAIL_DOMAIN` for this ([configuration](/configuration-integrations#inbound-e-mail-imap)).

In the comment box of such a record you then choose between **Internal** (the default) and **Reply to requester** – provided the record has an address and you may edit it. **Send by e-mail** sends the comment:

- from the instance's address (`SMTP_FROM`, with the workspace as name), with the subject `[SD-42] Title of the record` – the [ticket number](/projects-and-tickets#ticket-numbers), otherwise a short reference to the record;
- with the reply address `inbox+<token>-sd-42@<INBOUND_MAIL_DOMAIN>`; the token belongs to this record only;
- only to the known address(es) in the property (see below), one e-mail per person. Only this text goes out (as text and simple HTML) with attachments up to 10 MB – never internal notes, properties or the names of other requesters. Replies can't mention people or pages.

Sent replies are marked “Sent to requester by e-mail” and, like [locked comments](/collaboration#comments-can-39-t-be-changed-after-sending), can't be changed; owners can remove them. At most 10 replies per record and 30 per person per hour.

### Only to known addresses

Replies only go to addresses that already wrote to this address (the e-mail a record came from, or an answer to one – on this record or another), came in through a form of the database, or already got a reply. An address typed in by hand gets nothing: **Reply to requester** is greyed out, with the reason. If a record holds several addresses, replies only go to the known ones.

As an owner, **Replies also to newly entered addresses** (when editing the address, off by default) allows such addresses too. The first reply to each of them is noted in the audit log, without address or text. A workflow with **Reply to requester** skips a record without a known address, with a warning in the run log.

### Answers come back

When the person answers, Flowplan finds the record by the reply address, otherwise by `In-Reply-To` and `References`. The e-mail becomes a comment “External · by e-mail” with the sender's address: quoted history (“On … wrote:”, “-----Original Message-----”, `>` lines, signature) is cut off, **Show full e-mail** shows the whole text. HTML only shows as text. Attachments become files of the comment, with the limits above. Whoever follows the record, is assigned to it or commented on it is notified; the [activity](/databases) shows “answered by e-mail”.

If the answer comes from another address than the record's, or the sender check failed, it waits in the address's review list.

### Privacy and retention

The requester's address is an ordinary property: visible, exportable, deletable. In the database's `⋯` menu, **Delete requester addresses** sets how long after “done” (the database's [done rule](/projects-and-tickets#when-is-a-record-done)) Flowplan deletes the address, the reply address's token, the known addresses (stored only as a hash) and the senders of received answers. E-mails already sent stay sent.

As the operator you are responsible: tell requesters – for example in an automatic reply or on your website – that their address and messages are stored, why and for how long (Art. 13 GDPR), and choose a retention that fits your purpose.

## Set up a service desk {since=0.14.3}

The quickest way is the [template](/templates#templates-of-several-databases) **Service desk**: it creates *Tickets* with a [ticket number](/projects-and-tickets#ticket-numbers) (SD-1, SD-2 …), status (New, In progress, Waiting for reply, Resolved, Closed – the last two count as done), priority, category, assignee and the e-mail property **Requester**. Comments are [locked](/collaboration#comments-can-39-t-be-changed-after-sending), addresses are deleted 180 days after “done”. The views **Open**, **My tickets** and **New and unassigned** organise the work; the **Request form** asks for subject, description, e-mail address, category and priority.

1. Under **Settings → General → Inbound e-mail**, create an address with *Tickets* as its target, enter allowed domains or **Accept every sender**, and switch on **Replies to requesters**. Forward your support address there (webhook or IMAP).
2. The form is enabled for members only. To share it publicly, switch off **Members only** in the view **Request form**.
3. Open the workflow **When resolved: reply to requester** below the start page, adjust the text and **Activate** it. It replies as the person who activates it – no e-mail goes out before.
4. Only people who may edit tickets can reply: set that in the [permissions](/workspaces-and-permissions#how-permissions-work-together) of *Tickets*. Write internal notes as **Internal**.

Without the template: create a database with a status, a ticket number and a done rule, do step 1, and choose the retention under `⋯` → **Delete requester addresses**.
