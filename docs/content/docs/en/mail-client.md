---
keywords: mail, email, mail client, mailbox, IMAP, SMTP, Gmail, Outlook, Microsoft 365, OAuth, privacy, encryption, relay, passphrase, shared mailbox, mail card, send later, snooze, filter rules, unsubscribe, invitation
---

# Mail client

With the mail client everyone reads and writes their own email in Flowplan – built so that neither the server nor the instance's admins can read mails or credentials.

**Related:** [Mail: privacy and the relay](/mail-privacy) · [Tasks](/tasks-in-documents) · [Running the instance](/administration) · [Features of the instance](/instance-features) · [Encrypted spaces](/encrypted-spaces) · [AI](/ai)

## Switching it on {since=0.16.0}

The mail client is **off** on every instance at first. Admins switch it on under **Settings → Instance → Name & version → Mail → Switch on the mail client**. Then everyone gets a **Mail** tab next to **Pages**, **Chat** and **Calendar** and connects their own mail accounts there. Who does not need the tab hides it for themselves in the tab row's menu (right click or long press).

Switched off, there is no tab, and the server answers every request to the mail client with "not found". The environment variable `FLOWPLAN_MAIL_CLIENT=off` switches it off for good, even when it is on in the settings. Demo accounts never get the mail client.

## Setting up mail {since=0.16.0}

Open the **Mail** tab in the sidebar (or **Open mail** in the search). The first time, Flowplan walks you through **Set up mail**:

1. Choose a **mail passphrase** – at least 10 characters, not your sign-in password. A hint below the field shows how strong it is; a sentence of several words is easy to remember and strong.
2. Flowplan shows your **recovery key** once. Copy or download it and keep it safe, then confirm and finish the setup.
3. **Add account** connects your first mailbox.

After a reload and after a while without activity, mail is **locked**: the keys are gone from the browser's memory. Unlock with the passphrase, a passkey or – if you forgot the passphrase – with the recovery key and a new passphrase. How many minutes until mail locks itself is set in the **Mail settings** (the gear), 30 minutes by default. There you also change the passphrase, create a new recovery key, add a **passkey to unlock** or delete the vault.

**Unlock faster with Touch ID, Face ID or Windows Hello:** if your device has a built-in fingerprint or face sign-in, Flowplan asks once after you unlock with the passphrase: **Unlock with … next time?**. **Set up** creates a passkey on this device that opens the vault; from then on the lock screen shows **Unlock with a passkey**. **Later** asks again at the next unlock, **Don't ask again** is remembered on this device for you. While no passkey is set up, a line on the lock screen leads to the setting. The passkey needs WebAuthn's PRF extension (most current browsers have it); if it lacks it, Flowplan says so and the passphrase stays the way in. The iPhone and Android app does not ask: its web view cannot use such passkeys. {since=0.16.0}

{since=0.16.0} In the app for iPhone, iPad and Android, whose window offers no passkeys, **Face ID**, **Touch ID** or the **fingerprint** open the vault: when unlocking with the passphrase, tick **Unlock with Face ID in this app from now on**, or choose **Unlock with Face ID in this app** in the mail settings. The app keeps a random key behind the device's biometrics that opens the vault key – the server never sees it. The mail settings list the apps; **Remove** takes an app's access away.

## Adding accounts {since=0.16.0}

Enter your e-mail address: Flowplan looks up the server settings in your browser – in a built-in list of well-known providers and in Thunderbird's public provider database. If it finds nothing, it guesses (`imap.` and `smtp.` before the domain); with **Set up manually** you enter the servers yourself.

- **Password:** many providers (Gmail, iCloud, Yahoo, Fastmail) need an **app password** for mail programs, which you create in your mail account's security settings. With GMX and WEB.DE you first have to switch on IMAP.
- **Gmail:** only with an **app password**. Switch on 2-Step Verification in your Google account, create an app password at `myaccount.google.com/apppasswords` and enter it as the password; IMAP must be on in the Gmail settings. Flowplan shows this while setting up.
- **Sign in with Microsoft:** only when the admins have entered an application ID (see below). A Microsoft window opens; Flowplan only gets the sign-in token, not your password.

**Test connection and save** signs in to IMAP and SMTP as a test and only then puts the account into your vault. You can connect several accounts; **All inboxes** then shows their inboxes together. With **…** next to an account you edit it (own label, signature, password) or remove it – the mail at the provider stays.

## Reading mail {since=0.16.0}

The list shows the newest mail first, replies grouped into conversations, with sender, subject, the start of the text, date, flag and a paper clip for attachments. Unread mail is bold; the count shows at the folder, on the **Mail** tab and on phones on the menu. **Load older** fetches more. While mail is unlocked, new mail comes in by itself.

To keep you safe, Flowplan shows HTML mail cleaned up and in a sealed-off frame: scripts never run, there are no forms, links open in a new tab. **External images** are blocked at first, because senders could see when you open the mail. **Load once** or **Always for this sender** allows them. Attachments download one by one; pictures show a preview. For large mails (over 1 MB) Flowplan first fetches only the text and the embedded pictures, so they open quickly; bigger attachments come from the server when you download or forward them.

The mail's bar replies, forwards, archives, deletes (into the trash), flags or moves it. Whether an opened mail counts as read is set in the mail settings.

Right-clicking a mail in the list (a long press on phones, the context menu key or `Shift`+`F10` on the keyboard) opens the same actions as a menu without opening the mail, plus **Mark as read**, **As a task …**, **As a page …** and **Download as .eml**. For a conversation, mark as read, flag, move, archive and delete apply to all its mails. {since=0.16.0}

| Key | |
| --- | --- |
| `J` / `K` | Next / previous mail |
| `R` / `A` / `F` | Reply / reply all / forward |
| `E` / `#` | Archive / delete |
| `S` / `U` | Flag / mark as unread |
| `C` / `/` | New mail / search |
| `Enter` | Continue the open draft {since=0.15.1} |

## Conversations {since=0.16.0}

Replies share one row with the mails before them, with the count and everyone involved. Flowplan finds them by the mails' headers and, where the server can do it, by its grouping; otherwise a reply ("Re:", "AW:") with the same subject joins if the conversation rested at most 14 days.

Opened, read older mails are folded to a line; a click opens one, a click on its sender folds it. Quoted text waits behind **…**. An open mail's bar acts on that mail only; in the list and the right-click menu, flag, move, archive and delete apply to the whole conversation. **Show as conversations** in the mail settings turns this off for you on this device.

## Writing and sending {since=0.16.0}

**Compose** opens a window (on phones the whole screen). For **To**, **Cc** and **Bcc** Flowplan suggests people of your workspace and addresses you have written to before. Drag attachments in or pick them, up to 20 MB together. Your signature is already in it. While you write, Flowplan saves the draft in your account's **Drafts** folder.

To continue a saved draft, click it in **Drafts**: it opens in the compose window with its recipients (Bcc too), subject, text and attachments. If it is already open in the reader, use **Edit** or `Enter`. The next save replaces the old draft, and sending removes it. Drafts with HTML from other mail programs come in as text. {since=0.15.1}

After **Send** (`Ctrl`/`⌘` + `Enter`) the mail waits a few seconds – 5 by default – and **Undo** takes it back. Then it goes out over SMTP, and a copy lands in **Sent** (with Gmail and Microsoft the provider files it itself). The wait is set under **Undo send**.

## Send later, snooze, filter {since=0.15.1}

The arrow next to **Send** offers **Send later …** (the mail waits in **Drafts**) and **Remind if no answer**. **Snooze …** in a mail's menu parks it in the **Snoozed** folder until the chosen time. **Scheduled** (the clock next to the gear) lists what waits. **Mail settings → Filter rules …** mark, flag, label or move new inbox mail by sender, recipient, subject, text or List-Id; **Apply to existing mail** runs a rule once.

> [!IMPORTANT]
> Times and rules are encrypted in your mail vault; the server can't act on them. They only run while a device has **Flowplan open and Mail unlocked**; overdue mail is sent only after asking.

## Newsletters and invitations {since=0.15.1}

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

What you save in Flowplan this way is an **ordinary page or task**: it is stored unencrypted on the server and visible to everyone with access to the place. The dialog says so every time.

## Mail cards in pages {since=0.16.0}

**Insert into a page …** shows a preview of the card: subject, sender and date. It shows a **short excerpt of the text** only when you tick it (default: off). Choose a document and **Insert** – the card lands at the end of the page. **Copy** puts it on the clipboard, so you paste it anywhere in any page with blocks.

What the card shows is stored like ordinary page content and visible to everyone with access to the page. Flowplan stores the folder and the Message-ID only as a checksum. People who have the mailbox – their own or a shared one – open the whole mail with **Open mail** (if mail is locked, after unlocking). Everyone else sees only the card with a note that the mail is in someone's mailbox. In the Markdown export the card becomes a quote with subject, sender and date.

## Sharing mailboxes {since=0.16.0}

Share an account you connected with single people or a whole workspace: **…** next to the account → **Share …**. Everyone with access reads the mail, sends as this address, moves and flags mail. Only the person who shared it changes, shares on and deletes it.

Shared mailboxes appear in the **Mail** tab under **Shared mailboxes**, with “Shared by …” or “Shared with …”; **All inboxes** includes them. Mail is sent as the mailbox's address; Flowplan does not store who sent it. The relay's limits still count per person.

Shared, too, the server never sees the sign-in data: your browser encrypts the account with a key of the mailbox's own and seals that key for each person's mail vault separately. People without a mail vault yet get access once they have set up mail and someone with access opens mail – new members of a shared workspace as well. Guests never.

**Manage sharing …** removes people. The mailbox then gets a new key right away. But who had it may already know the password: change it at the provider and enter it again under **Edit account** (with **Sign in with Microsoft**: sign in again and end old sessions). **Stop sharing** puts the account back into your vault; members can **leave** a mailbox.

Assigning, statuses and internal notes: [Team inbox](/crm#team-inbox).

Admins switch sharing off under **Mail** with **Allow sharing mailboxes** (default: on). Then nothing new is shared; existing shared mailboxes stay until their owners stop sharing.

## Notifications {since=0.16.0}

Switch on **Announce new mail** in the mail settings and allow notifications in the browser. While Flowplan is open and mail is unlocked, the browser announces new mail with sender and subject – put together in the browser, none of it goes to the server. With **Do not disturb** in the chat the notifications stay quiet.

In the [desktop app](/desktop-app) (1.5.2 and later) Flowplan can also announce new mail while its window is closed or mail is locked: the mail settings offer, per account, **Announce new mail also when Flowplan is closed (only on this Mac/PC)**. Switching it on, the page hands this one account's sign-in – IMAP server, user name and password, for Microsoft the sign-in token – straight to the app on this computer, never to the server. The app keeps it encrypted in the system's key store (Keychain, DPAPI on Windows, Secret Service on Linux) and connects to the mail server itself, without the relay. While it runs (also only in the menu bar or notification area), it announces new mail with sender and subject; a click opens the mail. The number on the app icon counts the unread mail of these inboxes too. It never loads a mail's content.

It stays quiet during **Do not disturb** in the chat, in the app and in the system's Focus, and while Flowplan is open and mail unlocked announces mail itself. Switching it off, **Sign out**, **Delete vault** and removing the profile in the app delete the stored sign-in. Without a key store (for example Linux without the Secret Service) it can't be switched on.

## AI in the mail client {since=0.16.0}

When the admins have switched on **AI for mail**, an open mail offers **Summarize**, **Suggest tasks** (you tick which ones are created) and **Draft a reply** (friendly, short or formal); while writing, **Write or improve with AI** helps. Before the first action on a mail you see: “This mail is sent to the instance's AI service. Flowplan does not store it.” **Don't ask again** switches the notice off. Only the tokens count towards the [AI quota](/ai).

## Limits {since=0.16.0}

- The mail server must support **TLS 1.3**; older servers that only speak TLS 1.2 can't be connected.
- IMAP only on port **993** (TLS), SMTP on **465** (TLS) or **587** (STARTTLS). There are no unencrypted connections.
- You write mail as plain text; HTML mail you read, but answer as text.
- Mail only works while Flowplan is open – there is no fetching in the background and no push notifications through the server. This holds for **Send later**, **Snooze** and filter rules, too. Only the desktop app can announce new mail with its window closed (see [Notifications](#notifications)).

## Privacy and the relay {since=0.16.0}

What the server sees of your mail, how the mail vault protects your accounts, AI for mail, signing in with Microsoft and the relay's limits for admins: [Mail: privacy and the relay](/mail-privacy).
