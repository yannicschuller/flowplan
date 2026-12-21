---
keywords: mail, email, mail client, mailbox, IMAP, SMTP, Gmail, Outlook, Microsoft 365, OAuth, privacy, encryption, relay, passphrase, shared mailbox, mail card
---

# Mail client

With the mail client everyone reads and writes their own email in Flowplan – built so that neither the server nor the instance's admins can read mails or credentials.

**Related:** [Tasks](/tasks-in-documents) · [Running the instance](/administration) · [Features of the instance](/instance-features) · [Encrypted spaces](/encrypted-spaces) · [AI](/ai)

## Switching it on {since=0.15.1}

The mail client is **off** on every instance at first. Admins switch it on under **Settings → Instance → Name & version → Mail → Switch on the mail client**. Then everyone gets a **Mail** tab next to **Pages**, **Chat** and **Calendar** and connects their own mail accounts there. Who does not need the tab hides it for themselves in the tab row's menu (right click or long press).

Switched off, there is no tab, and the server answers every request to the mail client with "not found". The environment variable `FLOWPLAN_MAIL_CLIENT=off` switches it off for good, even when it is on in the settings. Demo accounts never get the mail client.

## Setting up mail {since=0.15.1}

Open the **Mail** tab in the sidebar (or **Open mail** in the search). The first time, Flowplan walks you through **Set up mail**:

1. Choose a **mail passphrase** – at least 10 characters, not your sign-in password. A hint below the field shows how strong it is; a sentence of several words is easy to remember and strong.
2. Flowplan shows your **recovery key** once. Copy or download it and keep it safe, then confirm and finish the setup.
3. **Add account** connects your first mailbox.

After a reload and after a while without activity, mail is **locked**: the keys are gone from the browser's memory. Unlock with the passphrase, a passkey or – if you forgot the passphrase – with the recovery key and a new passphrase. How many minutes until mail locks itself is set in the **Mail settings** (the gear), 30 minutes by default. There you also change the passphrase, create a new recovery key, add a **passkey to unlock** or delete the vault.

**Unlock faster with Touch ID, Face ID or Windows Hello:** if your device has a built-in fingerprint or face sign-in, Flowplan asks once after you unlock with the passphrase: **Unlock with … next time?**. **Set up** creates a passkey on this device that opens the vault; from then on the lock screen shows **Unlock with a passkey**. **Later** asks again at the next unlock, **Don't ask again** is remembered on this device for you. While no passkey is set up, a line on the lock screen leads to the setting. The passkey needs WebAuthn's PRF extension (most current browsers have it); if it lacks it, Flowplan says so and the passphrase stays the way in. The iPhone and Android app does not ask: its web view cannot use such passkeys. {since=0.15.1}

## Adding accounts {since=0.15.1}

Enter your e-mail address: Flowplan looks up the server settings in your browser – in a built-in list of well-known providers and in Thunderbird's public provider database. If it finds nothing, it guesses (`imap.` and `smtp.` before the domain); with **Set up manually** you enter the servers yourself.

- **Password:** many providers (Gmail, iCloud, Yahoo, Fastmail) need an **app password** for mail programs, which you create in your mail account's security settings. With GMX and WEB.DE you first have to switch on IMAP.
- **Gmail:** only with an **app password**. Switch on 2-Step Verification in your Google account, create an app password at `myaccount.google.com/apppasswords` and enter it as the password; IMAP must be on in the Gmail settings. Flowplan shows this while setting up.
- **Sign in with Microsoft:** only when the admins have entered an application ID (see below). A Microsoft window opens; Flowplan only gets the sign-in token, not your password.

**Test connection and save** signs in to IMAP and SMTP as a test and only then puts the account into your vault. You can connect several accounts; **All inboxes** then shows their inboxes together. With **…** next to an account you edit it (own label, signature, password) or remove it – the mail at the provider stays.

## Reading mail {since=0.15.1}

The list shows the newest mail first, replies grouped into conversations, with sender, subject, the start of the text, date, flag and a paper clip for attachments. Unread mail is bold; the count shows at the folder, on the **Mail** tab and on phones on the menu. **Load older** fetches more. While mail is unlocked, new mail comes in by itself.

To keep you safe, Flowplan shows HTML mail cleaned up and in a sealed-off frame: scripts never run, there are no forms, links open in a new tab. **External images** are blocked at first, because senders could see when you open the mail. **Load once** or **Always for this sender** allows them. Attachments download one by one; pictures show a preview. For large mails (over 1 MB) Flowplan first fetches only the text and the embedded pictures, so they open quickly; bigger attachments come from the server when you download or forward them.

The mail's bar replies, forwards, archives, deletes (into the trash), flags or moves it. Whether an opened mail counts as read is set in the mail settings.

Right-clicking a mail in the list (a long press on phones, the context menu key or `Shift`+`F10` on the keyboard) opens the same actions as a menu without opening the mail, plus **Mark as read**, **As a task …**, **As a page …** and **Download as .eml**. For a conversation, mark as read, flag, move, archive and delete apply to all its mails. {since=0.15.1}

| Key | |
| --- | --- |
| `J` / `K` | Next / previous mail |
| `R` / `A` / `F` | Reply / reply all / forward |
| `E` / `#` | Archive / delete |
| `S` / `U` | Flag / mark as unread |
| `C` / `/` | New mail / search |

## Writing and sending {since=0.15.1}

**Compose** opens a window (on phones the whole screen). For **To**, **Cc** and **Bcc** Flowplan suggests people of your workspace and addresses you have written to before. Drag attachments in or pick them, up to 20 MB together. Your signature is already at the bottom. While you write, Flowplan saves the draft in your account's **Drafts** folder.

After **Send** (`Ctrl`/`⌘` + `Enter`) the mail waits a few seconds – 5 by default – and **Undo** takes it back. Then it goes out over SMTP, and a copy lands in **Sent** (with Gmail and Microsoft the provider files it itself).

## Searching {since=0.15.1}

The search field above the list searches the folder: at once the mail already on the device, then the mail server itself. The search doesn't go through Flowplan.

## Using mail in Flowplan {since=0.15.1}

In a mail's **…** menu:

- **As a task …** creates a task in **My tasks** with the subject as its title, with a due date if you like. Only the title is saved.
- **As a page …** creates a page with the sender, date and the mail's text as a quote.
- **To a record …** makes it a record of a database you choose.
- **Insert into a page …** puts a mail card into a document (see below).

What you save in Flowplan this way is an **ordinary page or task**: it is stored unencrypted on the server and visible to everyone with access to the place. The dialog says so every time.

## Mail cards in pages {since=0.15.1}

**Insert into a page …** shows a preview of the card: subject, sender and date. It shows a **short excerpt of the text** only when you tick it (default: off). Choose a document and **Insert** – the card lands at the end of the page. **Copy** puts it on the clipboard, so you paste it anywhere in any page with blocks.

What the card shows is stored like ordinary page content and visible to everyone with access to the page. Flowplan stores the folder and the Message-ID only as a checksum. People who have the mailbox – their own or a shared one – open the whole mail with **Open mail** (if mail is locked, after unlocking). Everyone else sees only the card with a note that the mail is in someone's mailbox. In the Markdown export the card becomes a quote with subject, sender and date.

## Sharing mailboxes {since=0.15.1}

Share an account you connected with single people or a whole workspace: **…** next to the account → **Share …**. Everyone with access reads the mail, sends as this address, moves and flags mail. Only the person who shared it changes, shares on and deletes it.

Shared mailboxes appear in the **Mail** tab under **Shared mailboxes**, with “Shared by …” or “Shared with …”; **All inboxes** includes them. Mail is sent as the mailbox's address; Flowplan does not store who sent it. The relay's limits still count per person.

Shared, too, the server never sees the sign-in data: your browser encrypts the account with a key of the mailbox's own and seals that key for each person's mail vault separately. People without a mail vault yet get access once they have set up mail and someone with access opens mail – new members of a shared workspace as well. Guests never.

**Manage sharing …** removes people. The mailbox then gets a new key right away. But who had it may already know the password: change it at the provider and enter it again under **Edit account** (with **Sign in with Microsoft**: sign in again and end old sessions). **Stop sharing** puts the account back into your vault; members can **leave** a mailbox.

Admins switch sharing off under **Mail** with **Allow sharing mailboxes** (default: on). Then nothing new is shared; existing shared mailboxes stay until their owners stop sharing.

## Notifications {since=0.15.1}

Switch on **Announce new mail** in the mail settings and allow notifications in the browser. While Flowplan is open and mail is unlocked, the browser announces new mail with sender and subject – put together in the browser, none of it goes to the server. With **Do not disturb** in the chat the notifications stay quiet.

In the [desktop app](/desktop-app) (1.5.2 and later) Flowplan can also announce new mail while its window is closed or mail is locked: the mail settings offer, per account, **Announce new mail also when Flowplan is closed (only on this Mac/PC)**. Switching it on, the page hands this one account's sign-in – IMAP server, user name and password, for Microsoft the sign-in token – straight to the app on this computer, never to the server. The app keeps it encrypted in the system's key store (Keychain, DPAPI on Windows, Secret Service on Linux) and connects to the mail server itself, without the relay. While it runs (also only in the menu bar or notification area), it announces new mail with sender and subject; a click opens the mail. The number on the app icon counts the unread mail of these inboxes too. It never loads a mail's content.

It stays quiet during **Do not disturb** in the chat, in the app and in the system's Focus, and while Flowplan is open and mail unlocked announces mail itself. Switching it off, **Sign out**, **Delete vault** and removing the profile in the app delete the stored sign-in. Without a key store (for example Linux without the Secret Service) it can't be switched on.

## AI in the mail client {since=0.15.1}

When the admins have switched on **AI for mail**, an open mail offers **Summarize**, **Suggest tasks** (you tick which ones are created) and **Draft a reply** (friendly, short or formal); while writing, **Write or improve with AI** helps. Before the first action on a mail you see: “This mail is sent to the instance's AI service. Flowplan does not store it.” **Don't ask again** switches the notice off. Only the tokens count towards the [AI quota](/ai).

## Limits {since=0.15.1}

- The mail server must support **TLS 1.3**; older servers that only speak TLS 1.2 can't be connected.
- IMAP only on port **993** (TLS), SMTP on **465** (TLS) or **587** (STARTTLS). There are no unencrypted connections.
- You write mail as plain text; HTML mail you read, but answer as text.
- Mail only works while Flowplan is open – there is no fetching in the background and no push notifications through the server. Only the desktop app can announce new mail with its window closed (see [Notifications](#notifications)).

## What the server sees – and what not {since=0.15.1}

Browsers cannot talk to a mail server themselves. Flowplan therefore passes the connection through its own server (a **relay**) – but encrypted: the browser sets up the TLS connection to the mail server itself, and the server only hands the encrypted bytes on.

| | Visible to the server |
| --- | --- |
| Content of the mails, subject, sender, recipients, attachments | no |
| Passwords and sign-in tokens of the mail accounts | no |
| That a person uses the mail client | yes |
| When a connection is open and how many bytes flow | yes |
| Which mail server (host name) is connected to | yes, while connecting – in memory, not stored per person |
| Size of the encrypted vault | yes |

A person's mail accounts are kept in their **mail vault**: encrypted in the browser with a separate **mail passphrase** the server never learns – not the sign-in password, so even an admin who resets the password cannot open anything. When setting up, Flowplan shows a **recovery key** once; a passkey can open the vault as well. Who loses both passphrase and recovery key resets the vault and connects the accounts again – the mails themselves stay with the mail provider. Cached mails are kept only on the device, encrypted as well.

> [!IMPORTANT]
> As with [encrypted spaces](/encrypted-spaces): a web app runs the code the server delivers. The encryption does not protect against an instance that deliberately ships modified code. It protects against reading along on the server, in logs and in backups. If you do not trust an instance's operator at all, do not connect mail accounts there.

## AI for mail {since=0.15.1}

With **AI for mail** (default: off) a person can turn a mail into a summary, tasks or a reply draft. That happens only on a click and after a notice: then the text of that one mail goes through the server to the instance's [AI provider](/ai) – for exactly this action it leaves the encryption. Without the switch the mail client offers no AI.

## Signing in with Microsoft, Gmail with an app password {since=0.15.1}

Without further setup, people connect their accounts with IMAP and SMTP and a password (an app password for Gmail). For **Sign in with Microsoft**, admins enter the **application ID** of an app registration of their own – the GUID, as a public client (platform “single-page application”, redirect URI `https://<your instance>/mail/oauth`).

The sign-in runs entirely in the browser (OAuth with PKCE); a client secret is never needed and cannot be entered. Only with an application ID does the pages' Content Security Policy allow requests to `https://login.microsoftonline.com`.

There is deliberately no sign-in with Google: Google wants a client secret for web apps, so the exchange for the token would have to go through the server – and the server would see the token. Gmail therefore connects with an app password, which is kept only encrypted in the vault.

## Limits of the relay {since=0.15.1}

So that the relay does not become an open proxy, it only connects to the mail ports **993** (IMAP), **465** and **587** (SMTP) and only to public addresses: internal networks, loopback, link-local (also `169.254.169.254`), CGNAT, multicast and reserved ranges – also as IPv4 in IPv6 – are always blocked. The server resolves the host name itself and connects to exactly the address it checked.

| Setting | Default | |
| --- | --- | --- |
| **Connections per person** | 4 | Connections to mail servers at once, per server process |
| **Data per person and day** | 2048 MB | Both directions together; 0 = unlimited |
| **Only these mail servers** | empty | Empty: every public one. Otherwise one host name (also covers subdomains), `*.domain`, IP address or CIDR range per line |
| **Blocked mail servers** | empty | Same notation; wins over the list above |

A connection without data ends after 30 minutes, connecting gives up after 15 seconds. When the person's session ends or the mail client is switched off, the relay closes their connections within a few minutes.

A reverse proxy in front of Flowplan must pass WebSockets on `/api/mail/relay` (the `Upgrade` and `Connection` headers); most do so by themselves.
