---
keywords: end-to-end, e2e, encryption, password, private, protected page, protection password, lock a page, protect with password
---

# Encrypted spaces

An encrypted space is meant for journals, passwords and other confidential notes. Content, files and – if you choose – titles are encrypted and decrypted in your browser. The server – and with it the operators, backups and the storage provider – only sees ciphertext.

## What is protected – and what is not

| | Encrypted |
| --- | --- |
| Text of the documents | yes |
| Files and images in the documents | yes, including file name and type |
| Files in [folders](#folders), their names and thumbnails | yes |
| Page titles | only with **Encrypt titles** when creating the space |
| Page structure, icons, times, sizes | no |
| Name of the space and who is a member | no |

The encryption protects against reading along on the server and in backups. It does **not** protect against a server that deliberately serves modified program code: a web app runs the code the server sends. If you do not trust the operator of an instance at all, do not edit confidential data on that instance.

## Set up your keys

With your first encrypted space – or under **Settings → Account & security → End-to-end encryption** – you set up your keys:

::: steps

1. Choose a **passphrase** (at least 10 characters, ideally a whole sentence). It is not your sign-in password and never leaves your browser.
2. Keep the **recovery key** safe: 52 characters in groups of four, to **Download** or **Print**. Setup only completes once you confirm you have stored it safely.

:::

> [!WARNING]
> whoever loses the passphrase **and** the recovery key loses access to their encrypted data. Neither the administrators nor the operator can restore it – the server never saw the keys.

Under **Settings → Account & security → End-to-end encryption** you can change the passphrase and create a new recovery key. {since=0.17.2} The old one works until you confirm that you have stored the new one safely and choose **Replace the key**. Only if both are lost: **Reset keys …** at the very bottom, in the **Danger zone**. Afterwards a member has to give you access to each encrypted space again. You confirm a new passphrase, a new recovery key and the reset once more for security – with your password, a code from the authenticator app, a passkey or a fresh sign-in. {since=0.16.0}

## Unlock and automatic locking

Encrypted pages first show **Unlock**. With the passphrase (or the recovery key plus a new passphrase) you decrypt your keys – only in this browser tab and only in memory. Reloading, **Lock now** or a period without activity (15 minutes by default, adjustable to 5, 15, 30 or 60) locks again. No readable copy stays on the device; that is why encrypted pages cannot be opened offline.

{since=0.16.1} If the connection drops while you write, the device keeps the changes – only encrypted – and sends them as soon as the instance answers again ([Unsent changes](/what-works-offline#unsent-changes)). If the space's key was renewed in the meantime, they wait until you unlock.

During a call in an encrypted space nothing locks by itself, so the captions keep running; afterwards the time starts again. {since=0.16.0}

## Create a space

**Add space** → name → tick **Encrypted space**, optionally **Encrypt titles** → **Create space**. An encrypted space is always private. In the sidebar it carries a green lock.

Encrypted spaces hold **documents and folders**. Databases, whiteboards, dashboards and journals are not possible here (yet) – write a journal as documents, e.g. one page per month.

## Members

The lock next to the space name (or **Members** on a page) opens **Members and keys**:

- **Add**: owners of the space or of the workspace give a member the key (**Give key**). This works only while unlocked, and only for people who have already set up their own keys. New members also read all older content.
- **Remove** or **Leave space**: the space gets a new key right away; the removed person cannot read new content. **What they could decrypt before, they may have kept** – old content is not re-encrypted. Whoever is removed from the workspace loses the keys as well.
- **New key**: a space's key is renewed by its owners and the workspace's; while a new key is still due after a removal or a member leaving, also by members who may write – never by members who only read. When someone else renews the key, the space's owner gets a notification. {since=0.16.0}

## Folders {since=0.17.0}

A [folder](/folders) in an encrypted space looks like any other. Your device encrypts files, names, types and thumbnails before uploading; sorting, searching, previews and the ZIP are made on the device too.

- **What works:** upload files and whole folders, rename, move, copy, [versions](/folders), trash, download as a ZIP. Images, PDFs, videos, audio and text files open in Flowplan, everything else is downloaded.
- **Location:** photos and videos keep the place they were taken at here, because the server cannot look into them. {since=0.17.1}
- **Limits:** 50 MB per file, 500 MB per ZIP. A folder shows the newest 5,000 files.
- **Moving or copying to a normal space:** your device decrypts the files; the server and everyone with access to the target folder can read them afterwards.
- **From a normal space** into it: your device encrypts them. The readable original is in the trash afterwards, unless you choose **Delete the original for good right away**. In older backups it can stay longer, and its file name stays in the instance's [activity log](/administration#activity-log).
- Between spaces only the current version comes along.

The server sees how many files there are, their approximate size, who uploaded them when, and the names of the folders (without **Encrypt titles**).

## What does not work in encrypted spaces

Everything that would need the server to read the content is switched off here and refused by the server:

- Search, AI, previews, "Related pages" and unlinked mentions
- Comments and text comments, mentions with notifications
- Share links, sharing single pages and publishing
- Version history, templates, duplicating, moving to other spaces (in or out)
- [Tags and page properties](/page-tags#tags-and-properties)
- For [folders](#folders): collecting files, the network drive and office editing {since=0.17.0}
- Export as PDF, DOCX, EPUB, server-side Markdown, Git export
- Webhooks only receive the page ID, MCP clients only metadata
- Captions through the server: in calls they come here only from devices that [recognise speech themselves](/call-features#captions-from-your-own-device) {since=0.16.0}

## Export and backup

The editor offers two ways:

- **Markdown (decrypted)**: the browser turns the page into Markdown and saves the file – the plaintext does not pass through the server.
- **Encrypted archive**: all pages of the space as ciphertext, plus your encrypted space keys and your key secured with passphrase and recovery key. Without passphrase or recovery key it is unreadable.

Regular instance backups also contain encrypted spaces only as ciphertext.

## Protected pages {since=0.13.4}

Not every confidential page needs an encrypted space. A **protected page** sits in a normal space and opens only with the space's **protection password** or a passkey – much like locked notes on the iPhone. Databases, whiteboards and everything else work there as usual.

> [!WARNING]
> Protected pages protect against prying eyes but are **not encryption**: the server stores the content in plain text, and anyone with access to the server or its backups can read it. For real encryption use an [encrypted space](#create-a-space).

### Set a protection password

Under **Space settings … → Protection password**, whoever manages the space – its owner and the workspace's owners – sets a password of at least 8 characters. Changing and removing it needs the current password; after a change every other session is locked again. Once the password is removed, every protected page of the space is open again. If there is none yet when you want to protect a page, **Set protection password** in the message opens this place. {since=0.17.1}

### Protect a page

Anyone who may edit a page chooses **Protect with password** in the page menu or in the sidebar's context menu. This works for documents, databases, whiteboards, notebooks and dashboards and covers everything below: sub-pages, records and their documents. In the sidebar the page carries a key, its title stays visible. You switch the protection off in the same place (up to 0.17.0 **Remove password protection**), but only while the space is unlocked.

Protecting a page revokes every share link and publication of the page and the pages below it and switches off public forms of its databases. New ones cannot be created – not even while the space is unlocked.

### Unlock

A protected page first shows **This page is protected**. With the protection password or **Unlock with passkey** the whole space opens for this session – in this browser or this app, not on your other devices. It stays open until no protected page was opened for 15 minutes, or until you choose **Ask for the password again** in the page menu.

The passkey has to recognise you: Face ID, Touch ID, Windows Hello, a fingerprint or the device PIN. A security key that only checks for a touch does not do. You add a passkey under **Settings → Account & security → Passkeys**. In the app for iPhone, iPad and Android, whose window offers no passkeys, you unlock with Face ID, Touch ID or the fingerprint instead (see below); the desktop app offers the passkey where its window can use passkeys (Windows Hello, Touch ID in newer versions for the Mac), otherwise only the password as well.

{since=0.16.0} **Face ID, Touch ID or fingerprint in the app:** when unlocking with the protection password, tick **Unlock with Face ID in this app from now on** (on Android it says fingerprint or face unlock). From then on **Unlock with Face ID** opens the space in this app. The app keeps a random key behind the device's biometrics, the server knows only its checksum. It holds only for this app's sign-in and for the spaces you unlocked there once with the password. A new protection password, new fingerprints or faces, signing the app out or **Settings → Account & security → Unlocking in the app → Remove** end it.

After five wrong passwords there is a five-minute pause, after twenty in a day it stops until the next day. When someone enters a wrong password five times, the space's owner and the person who set the password are notified.

If the password is forgotten, workspace owners remove it on the lock screen with **Reset protection password**. They confirm this once more – with their password, a code from the authenticator app, a passkey or a fresh sign-in. The reset is recorded in the activity log and the security log, and whoever set the password is notified.

### What stays locked

While the space is not unlocked, the server delivers none of the content: not the page, nor its sub-pages, records and files, no previews, backlinks, comments, versions or exports, no content archive and no duplicating. Always – even while unlocked:

- Search finds protected pages only by their title. Text, records, comments and files never go into the search index.
- The AI does not read them, nor do workflows; notifications about them show no text.
- API tokens and MCP get nothing of them: they cannot unlock and receive “This page is protected”.
- The offline copy on the device does not contain them.
- They can only be moved to a space with a protection password, and copies of protected pages are protected again.

## Technical details

X25519 key pairs, AES-256-GCM, PBKDF2-SHA256 with 600,000 iterations for the passphrase, all through the browser's WebCrypto interface (current versions of Chrome, Edge, Firefox and Safari). The full design with the threat model is in [`docs/e2ee-design.md`](https://github.com/yannicschuller/flowplan/blob/main/docs/e2ee-design.md).
