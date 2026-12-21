---
keywords: mail, email, mail client, privacy, encryption, relay, mail vault, passphrase, recovery key, AI for mail, Microsoft 365, OAuth, PKCE, Gmail app password, open proxy, WebSocket, reverse proxy
---

# Mail: privacy and the relay

What the server sees of the [mail client](/mail-client) and what not, how admins set up AI for mail and the sign-in with Microsoft, and the limits that keep the relay from becoming an open proxy.

**Related:** [Mail client](/mail-client) · [Encrypted spaces](/encrypted-spaces) · [Features of the instance](/instance-features) · [AI](/ai) · [Running the instance](/administration)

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
