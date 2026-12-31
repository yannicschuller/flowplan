---
keywords: mail, email, mail client, mailbox, IMAP, SMTP, Gmail, Outlook, Microsoft 365, OAuth, privacy, encryption, relay, passphrase, shared mailbox, mail card, send later, snooze, filter rules, unsubscribe, invitation
---

# Mail client

With the mail client everyone reads and writes their own email in Flowplan – built so that neither the server nor the instance's admins can read mails or credentials.

**Related:** [Mail: privacy and the relay](/mail-privacy) · [Tasks](/tasks-in-documents) · [Running the instance](/administration) · [Features of the instance](/instance-features) · [Encrypted spaces](/encrypted-spaces) · [AI](/ai)

## Switching it on {since=0.16.0}

The mail client is **off** on every instance at first. Admins switch it on under **Settings → Instance → Name & version → Mail → Switch on the mail client**. Then everyone gets a **Mail** tab next to **Pages**, **Chat** and **Calendar** and connects their own mail accounts there. Who does not need the tab hides it for themselves in the tab row's menu (right click or long press).

Switched off, there is no tab, and the server answers mail requests with "not found". The environment variable `FLOWPLAN_MAIL_CLIENT=off` switches it off for good, even when it is on in the settings. Demo accounts never get the mail client, and neither do accounts that still have to set up two-factor sign-in.

Mail is also the building block **Email**: admins switch it off under **Settings → Instance → Features of this instance** ([Features of the instance](/instance-features)), owners hide it for their workspace, everyone for themselves under **Settings → Features**. Hiding deletes nothing.

## Setting up mail {since=0.16.0}

Open the **Mail** tab in the sidebar (or **Open mail** in the search). The first time, Flowplan walks you through **Set up mail**:

1. Choose a **mail passphrase** – at least 10 characters, not your sign-in password. A sentence of several words is strong and easy to remember.
2. Flowplan shows your **recovery key** once. Copy or download it and keep it safe, then confirm.
3. **Add account** connects your first mailbox.

After a reload and after a while without activity, mail is **locked**: the keys are gone from the browser's memory. Unlock with the passphrase, a passkey or – if you forgot the passphrase – with the recovery key and a new passphrase. The **Mail settings** (the gear) set after how long, 30 minutes by default. There you also change the passphrase, create a new recovery key, add a **passkey to unlock** or delete the vault.

**Unlock faster with Touch ID, Face ID or Windows Hello:** if your device has a built-in fingerprint or face sign-in, Flowplan asks once after you unlock with the passphrase: **Unlock with … next time?**. **Set up** creates a passkey on this device that opens the vault; from then on the lock screen shows **Unlock with a passkey**. **Later** asks again next time, **Don't ask again** is remembered on this device. Until then, a line on the lock screen leads to the setting. Without WebAuthn's PRF extension (most current browsers have it), the passphrase stays the way in.

In the iPhone, iPad and Android app, **Face ID**, **Touch ID** or the **fingerprint** open the vault instead of a passkey: when unlocking with the passphrase, tick **Unlock with Face ID in this app from now on**, or choose **Unlock with Face ID in this app** in the mail settings. The app keeps a random key behind the device's biometrics that opens the vault key – the server never sees it. The mail settings list the apps; **Remove** takes an app's access away. The desktop app from 1.6.0 does the same with **Touch ID** on a Mac; passkeys can't open the vault there.

## Adding accounts {since=0.16.0}

Enter your e-mail address: Flowplan looks up the server settings in your browser – in a built-in list of well-known providers and in Thunderbird's public provider database. If it finds nothing, it guesses (`imap.` and `smtp.` before the domain); with **Set up manually** you enter the servers yourself.

Many providers need an **app password** for mail programs, which you create in your mail account's security settings ([Common providers](/mail-privacy#common-providers)). **Sign in with Microsoft** opens a Microsoft window; Flowplan only gets the sign-in token, not your password.

**Test connection and save** signs in to IMAP and SMTP as a test and only then puts the account into your vault. You can connect several accounts; **All inboxes** then shows their inboxes together. With **…** next to an account you edit it (own label, signature, password) or remove it – the mail at the provider stays.

### Collapsing accounts {since=0.17.1}

A click on an account's heading in the **Mail** tab collapses it: only the inbox and the open folder stay. **…** → **Folders when collapsed …** picks other folders. The number beside the name counts unread mail in hidden folders. Both apply only to you, also for shared mailboxes. Your vault keeps the choice of folders, each device what is collapsed.

## Reading mail {since=0.16.0}

The list shows the newest mail first, grouped into conversations, with sender, subject, text preview, date, flag and paper clip for attachments. Unread mail is bold, counted at the folder and the **Mail** tab (phones: the menu). **Load older** fetches more. While unlocked, new mail arrives by itself.

HTML mail shows cleaned up in a sealed-off frame: no scripts, no forms, links open in a new tab. **External images** are blocked at first: they tell senders when you open it. **Load once** or **Always for this sender** allows them. {since=0.18.0} A click on an attachment opens pictures and PDFs, anything else is saved. For mails over 1 MB Flowplan first fetches text and embedded pictures, bigger attachments when needed.

The mail's bar replies, forwards, archives, deletes (into the trash), flags or moves it. {since=0.17.1} **Undo** reverses that. The mail settings decide whether opening marks it read.

Right-clicking a mail in the list (on phones long press, then **More**; context menu key or `Shift`+`F10`) opens the same actions as a menu, plus **Mark as read**, **As a task …**, **As a page …** and **Download as .eml**.

| Key | |
| --- | --- |
| `J` / `K` | Next / previous mail |
| `R` / `A` / `F` | Reply / reply all / forward |
| `E` / `#` | Archive / delete |
| `S` / `U` | Flag / mark as unread |
| `C` / `/` | New mail / search |
| `Enter` | Continue the open draft |

### Selecting several mails {since=0.17.1}

`Ctrl`-click (Mac: `⌘`) selects a row, `Shift`-click a range; keyboard: `X`, `Shift`+`X`. `Delete` or `#` deletes the selection, `E` archives it, else the open mail; `Esc` clears it. Deleting for good asks first.

On phones, long-press a mail, tap others. Below: **Move**, **More**, **Delete**. Back ends the selection.

See also: [new mail while locked](/mail-privacy#new-mail-checked-by-the-server), [Website icons](/mail-privacy#website-icons-beside-messages), [switching off single-key shortcuts](/settings#single-key-shortcuts).

## Conversations {since=0.16.0}

Replies share one row with the mails before them, with the count and everyone involved. Flowplan finds them by the mails' headers and, if possible, the server's grouping; otherwise a reply ("Re:", "AW:") with the same subject joins if the conversation rested at most 14 days.

Opened, read older mails are folded to a line; a click opens one, a click on its sender folds it. Quoted text waits behind **…**. An open mail's bar acts on that mail only; in the list and the right-click menu, mark as read, flag, move, archive and delete apply to the whole conversation. **Show as conversations** in the mail settings turns this off for you on this device.

## Writing and sending {since=0.16.0}

**Compose** opens a window (on phones the whole screen). For **To**, **Cc** and **Bcc** Flowplan suggests people of your workspace and addresses you have written to before. Drag attachments in or pick them, up to 20 MB together. Your signature is already in it. Meanwhile, Flowplan saves the draft in your account's **Drafts** folder.

To continue a saved draft, click it in **Drafts**: it opens in the compose window with its recipients (Bcc too), subject, text and attachments. In the reader, use **Edit** or `Enter`. The next save replaces the old draft, sending removes it. HTML drafts from other mail programs come in as text.

After **Send** (`Ctrl`/`⌘` + `Enter`) the mail waits a few seconds – 5 by default – and **Undo** takes it back. Then it goes out over SMTP, and a copy lands in **Sent** (with Gmail and Microsoft the provider files it itself). The wait is set under **Undo send**.

### Sending from an alias {since=0.17.0}

**From** shows the address a mail goes out from. Add more addresses of the same mailbox with **…** next to the account → **Edit account** under **More sender addresses (aliases)**, one per line, then pick one under **From**. Replies go out from the address you were written to. The alias must be set up with the provider (Gmail and Google Workspace: **Send mail as**); otherwise it refuses the mail or puts in your main address.

## Send later, snooze, filter {since=0.16.0}

The arrow next to **Send** offers **Send later …** (the mail waits in **Drafts**) and **Remind if no answer**. **Snooze …** in a mail's menu parks it in the **Snoozed** folder until the chosen time. **Scheduled** (the clock next to the gear) lists what waits. **Mail settings → Filter rules …** mark, flag, label or move new inbox mail by sender, recipient, subject, text or List-Id; **Apply to existing mail** runs a rule once.

> [!IMPORTANT]
> Times and rules are encrypted in your mail vault; the server can't act on them. They only run while a device has **Flowplan open and Mail unlocked**; overdue mail is sent only after asking.

## Newsletters and invitations {since=0.16.0}

**Unsubscribe** above a newsletter sends exactly the unsubscribe mail it asks for, or opens its unsubscribe page in a new tab. One-click unsubscribe (RFC 8058) isn't possible: Flowplan's pages only talk to their own server, which never gets the link. A calendar invitation (`.ics`) shows as a card; **Add to calendar** makes it a record of a database with a calendar view and, if you like, links the attendees to your contacts (see [CRM with Flowplan](/crm#linking-invitations-to-contacts)).

## Signature, text snippets and contacts {since=0.16.0}

Set the **signature** per account under **Edit account**, as text or HTML. In replies it goes above the quote or, with **Below the quote**, at the end. An HTML signature goes out as the mail's HTML part.

Add **text snippets** in the mail settings. While writing, type `/` and the start of the name, or click **Insert a text snippet**. Under **Contacts from a database** pick a database whose records (title and e-mail properties) are suggested as recipients. All of it is kept encrypted in your mail vault.

## Searching {since=0.16.0}

The search field above the list searches the folder: at once the mail already on the device, then the mail server itself. **Search all folders** adds every folder. The search doesn't go through Flowplan.

## Using mail in Flowplan {since=0.16.0}

In a mail's **…** menu:

- **As a task …** creates a task in **My tasks** with the subject as its title, with a due date if you like. Only the title is saved.
- **As a page …** creates a page with the sender, date and the mail's text as a quote.
- **To a record …** makes it a record of a database you choose.
- **Insert into a page …** puts a mail card into a document (see below).

What you save in Flowplan this way is an **ordinary page or task**: it is stored unencrypted on the server and visible to everyone with access to the place. The dialog always says so.

A contact's record shows the mails with them; attach single ones on purpose ([CRM with Flowplan](/crm#mails-with-a-record)).

## Mail cards in pages {since=0.16.0}

**Insert into a page …** shows a preview of the card: subject, sender and date. It shows a **short excerpt of the text** only when you tick it (default: off). Choose a document and **Insert**; the card lands at the end of the page. **Copy** puts it on the clipboard for any page with blocks.

What the card shows is stored like ordinary page content and visible to everyone with access to the page. Flowplan stores the folder and the Message-ID only as a checksum. People who have the mailbox (their own or a shared one) open the whole mail with **Open mail** (if mail is locked, after unlocking). Everyone else sees only the card and that the mail is in someone's mailbox. In the Markdown export the card becomes a quote with subject, sender and date.

## Sharing mailboxes {since=0.16.0}

Share an account you connected with single people or a whole workspace: **…** next to the account → **Share …**. Everyone with access reads the mail, sends as this address, moves and flags mail. Only the person who shared it changes, shares on and deletes it.

Shared mailboxes appear in the **Mail** tab under **Shared mailboxes**, with “Shared by …” or “Shared with …”; **All inboxes** includes them. Mail is sent as the mailbox's address; Flowplan does not store who sent it.

Shared, too, the server never sees the sign-in data: your browser encrypts the account with the mailbox's own key and seals that key for each person's mail vault. People without one get access once they have set up mail and someone with access opens mail. Guests never.

**Manage sharing …** removes people and gives the mailbox a new key right away. But who had it may already know the password: change it at the provider and enter it again under **Edit account** (with **Sign in with Microsoft**: sign in again and end old sessions). **Stop sharing** puts the account back into your vault; members can **leave** a mailbox.

Assigning, statuses and internal notes: [Team inbox](/crm#team-inbox).

Admins switch sharing off under **Mail** with **Allow sharing mailboxes** (default: on). Then nothing new is shared; existing shared mailboxes stay until their owners stop sharing.

## Notifications {since=0.16.0}

Switch on **Announce new mail** in the mail settings and allow notifications in the browser. While Flowplan is open and mail is unlocked, the browser announces new mail with sender and subject – put together in the browser, not on the server. With **Do not disturb** in the chat the notifications stay quiet.

In the [desktop app](/desktop-app) (1.6.0 and later) Flowplan also announces new mail while its window is closed or mail is locked: switch on **Announce new mail also when Flowplan is closed (only on this Mac/PC)** per account in the mail settings. The page then hands this one account's sign-in (IMAP server, user name and password, for Microsoft the sign-in token) straight to the app on this computer, never to the server. The app keeps it encrypted in the system's key store and connects to the mail server itself. While it runs, also only in the menu bar or notification area, it announces new mail with sender and subject; a click opens the mail, and the app icon counts these inboxes' unread mail too. It never loads a mail's content.

It stays quiet during **Do not disturb** in the chat, the app or the system's Focus, and while Flowplan is open with mail unlocked. Switching it off, **Sign out**, **Delete vault** and removing the profile in the app delete the stored sign-in. Without a key store (for example Linux without the Secret Service) it can't be switched on.

On phones and tablets: [background check](/mail-privacy#new-mail-in-the-background-on-phone-and-tablet).

## AI in the mail client {since=0.16.0}

When the admins have switched on **AI for mail**, an open mail offers **Summarise**, **Suggest tasks** (you tick which ones are created) and **Draft a reply** (friendly, short or formal); while writing, **Write or improve with AI** helps. Before the first action on a mail you see: “This mail is sent to the instance's AI service. Flowplan does not store it.” **Don't ask again** switches the notice off. Only the tokens count towards the [AI quota](/ai).

## Offline {since=0.16.0}

Mail needs a connection to the Flowplan server. Lists and opened mails stay cached on the device, encrypted; offline there is no new mail and nothing is sent. **Delete the vault** also clears the cache.

## Limits {since=0.16.0}

- The mail server must support **TLS 1.3**; servers with only TLS 1.2 can't be connected.
- IMAP only on port **993** (TLS), SMTP on **465** (TLS) or **587** (STARTTLS), never unencrypted.
- You write mail as plain text; HTML mail you read, but answer as text.
- Mail only works while Flowplan is open; only the apps announce mail when it is closed ([Notifications](#notifications)).

## Privacy and the relay {since=0.16.0}

What the server sees, the mail vault, AI for mail, signing in with Microsoft and the relay's limits: [Mail: privacy and the relay](/mail-privacy).
