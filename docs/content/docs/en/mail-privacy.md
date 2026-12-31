---
keywords: mail, email, mail client, privacy, encryption, relay, mail vault, passphrase, recovery key, AI for mail, Microsoft 365, OAuth, PKCE, Gmail app password, Outlook, iCloud, GMX, WEB.DE, Yahoo, Fastmail, Posteo, mailbox.org, Telekom, open proxy, WebSocket, reverse proxy
---

# Mail: privacy and the relay

What the server sees of the [mail client](/mail-client) and what not, how admins set up AI for mail and the sign-in with Microsoft, how you sign in at common providers, and the limits that keep the relay from becoming an open proxy.

**Related:** [Mail client](/mail-client) · [Encrypted spaces](/encrypted-spaces) · [Features of the instance](/instance-features) · [AI](/ai) · [Running the instance](/administration)

## What the server sees – and what not {since=0.16.0}

Browsers cannot talk to a mail server themselves. Flowplan therefore passes the connection through its own server (a **relay**) – but encrypted: the browser sets up the TLS connection to the mail server itself, and the server only hands the encrypted bytes on.

| | Visible to the server |
| --- | --- |
| Content of the mails, subject, sender, recipients, attachments | no, unless the person lets [the server check](#new-mail-checked-by-the-server) the account |
| Passwords and sign-in tokens of the mail accounts | no, with the same exception |
| That a person uses the mail client | yes |
| When a connection is open and how many bytes flow | yes |
| Which mail server (host name) is connected to | yes, while connecting – in memory, not stored per person |
| Size of the encrypted vault | yes |
| Domains of the messages shown (`example.com`) | only with [website icons](#website-icons-beside-messages) switched on |

A person's mail accounts are kept in their **mail vault**: encrypted in the browser with a separate **mail passphrase** the server never learns – not the sign-in password, so even an admin who resets the password cannot open anything. When setting up, Flowplan shows a **recovery key** once; a passkey can open the vault as well. Who loses both passphrase and recovery key resets the vault and connects the accounts again – the mails themselves stay with the mail provider. Cached mails are kept only on the device, encrypted as well.

> [!IMPORTANT]
> As with [encrypted spaces](/encrypted-spaces): a web app runs the code the server delivers. The encryption does not protect against an instance that deliberately ships modified code. It protects against reading along on the server, in logs and in backups. If you do not trust an instance's operator at all, do not connect mail accounts there.

## New mail in the background on phone and tablet

In the app for iPhone, iPad and Android (newer than 1.6.2) you switch on **Check for new mail in the background (this device only)** per account in the mail settings. The app then asks the mail server itself, also while Flowplan is closed or mail is locked, and announces new mail with sender and subject, never the content. A tap opens the mail, and the app icon counts the unread ones too. During **Do not disturb** it stays quiet.

**How often it checks is up to the system.** Android checks about every 15 minutes, less often in battery saver. On iPhone and iPad, iOS picks the time: hours often pass, and after you swipe the app away in the app switcher it only checks again once you have opened it. It is not suited to urgent mail.

- **What the app gets:** the sign-in of this one account, straight from the unlocked mail vault. The server never sees it.
- **Where it is kept:** on this device only, in the system's keychain or key store. The device protects it, but your mail passphrase and Face ID do not.
- **When it is deleted:** when you untick the setting, remove the account, delete the vault, sign out or remove the profile.
- **New password or Microsoft:** the app gets the new sign-in when you open and unlock Mail. A Microsoft sign-in lasts only about a day; after that the check pauses until then.
- **Not possible:** mail servers with a private address, and more than 10 inboxes per device.

## New mail checked by the server {since=0.18.0}

While Mail is locked, nobody but you can open your accounts, so the Mail tab has no number then. If you want one, tick **Check for new mail on the server** in the mail settings, per account (default: off). The server then checks the inbox about every five minutes, and the tab shows the unread mails even while Mail is locked. Once you unlock it, your browser counts itself again.

> [!WARNING]
> This gives up the encryption for this one account. The server gets its sign-in and could use it to read the whole mailbox, and so could whoever runs the server. All your other accounts stay encrypted in the vault.

- **What the server gets:** mail server, user name and password of the account, from your unlocked vault.
- **What it reads:** the number of unread mails in the inbox. It marks nothing as read, stores no mails, subjects or senders, and logs none of this.
- **How it keeps the sign-in:** encrypted with the instance's key, in the database and so in backups too. No page and no API shows it again, not even to you or an admin.
- **How it connects:** encrypted, with the certificate checked, and only to servers the [relay](#limits-of-the-relay) allows. This data counts towards your daily limit.
- **When the sign-in is deleted:** when you untick the setting, remove or share the account or delete the vault, and when your Flowplan account is disabled, merged or deleted. Backups made before still contain it. If in doubt, change the password or revoke the app password at your provider.
- **When it pauses:** if the mail server refuses the sign-in, for example after a password change, the mail settings say so. Change the password in the account and it goes on. If the server cannot be reached, it tries again, less and less often.

Only you can switch it on, in your browser; admins and API tokens cannot. It is not available for **shared mailboxes** or for accounts with **Sign in with Microsoft**: Microsoft ends such a sign-in after about a day and changes it with every use.

Admins forbid it for the whole instance with `FLOWPLAN_MAIL_FETCH=off` ([Configuration](/configuration#operations)); the server then deletes the sign-ins it has. If they switch off the mail client in the settings, the checks only pause.

### Saving attachments

Below it you can tick **Save attachments on the server**. The server then saves the attachments of mails that arrive from then on in the inbox as files in the folder **Mail attachments** in your private space, in the workspace you are in at that moment. Only you see the folder. If you share it or its space, the next attachments go to a new private folder.

- The files count towards your storage, and the size limit for uploads applies. If an attachment is too large, it is left out; if your storage is full, new attachments wait until there is room. The mail settings show both.
- Each file is saved once. Pictures that belong to the text, such as logos in signatures, are left out.
- When you switch it off, the files stay. They are normal files, not encrypted like the mail vault.

## Website icons beside messages {since=0.17.1}

In the mail settings you switch on **Show website icons beside messages** per mail account (default: off). Each row then starts with the initials and, as soon as it is there, the website's icon: the sender's in the inbox, the first recipient's in **Sent**.

No icon service is involved. Your Flowplan server asks the domain's own website, first the exact domain (`news.example.com`), then the main one (`example.com`). This means:

- **Your server** learns the domains of the messages shown, not the addresses and nothing of the content. It does not log them, and it keeps the icons for 30 days, encrypted and separately for each person. When you switch off every account, it deletes them.
- **The website** sees a request from your server, not from you. A sender who uses a subdomain of its own for every recipient can tell from it that the mail was in the list.
- **Spam**: Flowplan never asks for the spam folder. Spam that lands in another folder does cause a request to its domain.

The server only asks public websites over HTTPS and draws every icon anew as a small picture. If a website has none, or only an SVG file, the initials stay.

{since=0.18.0} **Switching them off for the whole instance:** admins switch off **Allow website icons beside messages** under **Settings → Instance → Name & version → Mail** (default: on). The server then asks no website any more and deletes the icons it kept. The mail settings say why the switch is not available; everyone's own choice applies again once admins allow it.

## AI for mail {since=0.16.0}

With **AI for mail** (default: off) a person can turn a mail into a summary, tasks or a reply draft. That happens only on a click and after a notice: then the text of that one mail goes through the server to the instance's [AI provider](/ai) – for exactly this action it leaves the encryption. Without the switch the mail client offers no AI.

## Signing in with Microsoft, Gmail with an app password {since=0.16.0}

Without further setup, people connect their accounts with IMAP and SMTP and a password (an app password for Gmail). For **Sign in with Microsoft**, admins enter the **application ID** of an app registration of their own – the GUID, as a public client (platform “single-page application”, redirect URI `https://<your instance>/mail/oauth`).

The sign-in runs entirely in the browser (OAuth with PKCE); a client secret is never needed and cannot be entered. Only with an application ID does the pages' Content Security Policy allow requests to `https://login.microsoftonline.com`.

There is deliberately no sign-in with Google: Google wants a client secret for web apps, so the exchange for the token would have to go through the server – and the server would see the token. Gmail therefore connects with an app password, which is kept only encrypted in the vault.

## Common providers {since=0.16.0}

Flowplan knows these providers and fills in the servers itself.

| Provider | Sign-in |
| --- | --- |
| **Gmail**, Google Workspace | App password (2-Step Verification on, then `myaccount.google.com/apppasswords`); IMAP on in the Gmail settings. Workspace: **Set up manually**. |
| **Outlook.com**, Hotmail, Live, **Microsoft 365** | **Sign in with Microsoft** (Microsoft mostly refuses plain passwords), once the admins have entered an application ID. |
| **iCloud** | App password from `account.apple.com` (Sign-In and Security). |
| **Yahoo**, **Fastmail** | App password. |
| **GMX**, **WEB.DE** | Your password; first switch on POP3/IMAP in the web mail settings. |
| **Posteo**, **mailbox.org**, **Telekom** | Your password (Telekom: the e-mail password). |
| **Your own server** | **Set up manually** (see [Limits](/mail-client#limits)). |

A server reachable only from a company network or VPN can't be connected.

## Limits of the relay {since=0.16.0}

So that the relay does not become an open proxy, it only connects to the mail ports **993** (IMAP), **465** and **587** (SMTP) and only to public addresses: internal networks, loopback, link-local (also `169.254.169.254`), CGNAT, multicast and reserved ranges – also as IPv4 in IPv6 – are always blocked. The server resolves the host name itself and connects to exactly the address it checked.

| Setting | Default | |
| --- | --- | --- |
| **Connections per person** | 4 | Connections to mail servers at once, per server process |
| **Data per person and day** | 2048 MB | Both directions together; 0 = unlimited |
| **Only these mail servers** | empty | Empty: every public one. Otherwise one host name (also covers subdomains), `*.domain`, IP address or CIDR range per line |
| **Blocked mail servers** | empty | Same notation; wins over the list above |

A connection without data ends after 30 minutes, connecting gives up after 15 seconds. When the person's session ends or the mail client is switched off, the relay closes their connections within a few minutes.

A reverse proxy in front of Flowplan must pass WebSockets on `/api/mail/relay` (the `Upgrade` and `Connection` headers); most do so by themselves.
