# Mail client

Status: part 1 (server), part 2 (browser engine) and part 3 (interface)
implemented. Part 1: Code: `lib/mail-client-config.ts`
(switch, policy, bootstrap), `lib/mail-relay.ts` + `lib/mail-relay-install.ts`
(the relay), `lib/mail-relay-filter.ts` (where it may connect),
`lib/mail-vault.ts` (vault cryptography, shared with the browser),
`lib/mail-vault-server.ts` + `app/api/mail/vault/handler.ts` (vault storage),
`components/settings/admin/mail-client.tsx` (administration). Tests:
`tests/mail-relay-filter.test.ts`, `tests/mail-relay.test.ts`,
`tests/mail-vault.test.ts`. The browser's TLS, IMAP, SMTP and MIME code lives
in `lib/mail/` (part 2).

Every person connects their own mail accounts. The decisions of the
maintainer: TLS in the browser with the server only relaying bytes; the
cache only on the device, encrypted; credentials encrypted with an own mail
passphrase the server never gets; OAuth only in the browser with PKCE; AI
only on a click with a clear notice; an instance switch (off by default) and
a per-person way to hide the tab.

## Threat model

**Protected against:** the instance's administrators and the server operator
reading mails or mail credentials – in the database, the logs, backups and
memory dumps of the relay, which only ever holds TLS ciphertext.

**What the server sees:**

- that a person uses the mail client (a vault row, relay connections);
- when connections open and close, and how many bytes flow (per person and
  day, in memory, for the limit);
- the target host and port of a connection while it is being set up (in
  memory; it is never logged or stored, there is no per-person host list);
- the size of the encrypted vault and when it changed;
- the mail text of one mail when the person starts an AI action on it
  ("KI für Mail", only on a click, after a notice);
- with website icons switched on (off by default, see "Website icons"): the
  domains of the senders, in Sent of the first recipients, of the messages
  shown – in memory while the icon is fetched, never logged, stored only as
  a keyed hash.

- for an account a person lets the server check (off by default, see
  "Fetching on the server"): its sign-in, and with it whatever the server
  chooses to read in that mailbox.

**Never** (but for the three lines above): mail content, headers, addresses, attachments, passwords, OAuth
access or refresh tokens, the mail passphrase or recovery key.

**Not protected against (stated plainly in the docs):** a malicious or
compromised server that ships modified JavaScript – the same limit as
encrypted spaces (`docs/e2ee-design.md`). Also: the mail provider itself,
malware on the device, an unlocked browser tab, traffic analysis by the
operator (timing and sizes), and denial of service (the server can refuse
to relay or drop the vault).

## Switch and settings

Instance settings (`lib/instance-settings.ts`), edited under Administration
→ Name & version → Mail:

| Key | Default | |
| --- | --- | --- |
| `mailClient` | `false` | The switch. `FLOWPLAN_MAIL_CLIENT=off` wins. |
| `mailClientAi` | `false` | "KI für Mail". The AI routes check `requireMailClientAi()`. |
| `mailClientIcons` | `true` | "Website-Symbole neben Mails erlauben" (#1995). Off: no icon is fetched, kept ones are deleted, see "Website icons". |
| `mailClientMicrosoftId` | `""` | Application (client) id, a GUID. |
| `mailRelayConnections` | `4` | Connections at once per person (per process). |
| `mailRelayDailyMb` | `2048` | Bytes per person and UTC day, both directions; 0 = unlimited. |
| `mailRelayDenyHosts` | `[]` | Host names (with subdomains), `*.domain`, IPs, CIDRs. |
| `mailRelayAllowHosts` | `[]` | Same; when not empty, only these. |

Changing `mailClient` or `mailClientAi` writes a security event.

The browser reads `boot.instance.mailClient` (`MailClientBoot`):
`{ relay: "/api/mail/relay", ai, oauth: { microsoft }, connections, dailyMb }`;
missing while off, for demo accounts and accounts that still have to set up
two-factor sign-in. Off, the relay refuses the upgrade with 404 and the vault
API answers 404.

Per person: the sidebar tab `mail` (`lib/sidebar-tabs.ts`) is available only
with `available.mail === true` (the browser passes
`!!boot.instance.mailClient`); hiding it is the tab row's menu, stored in
`users.sidebar_tab_layout` like the other tabs.

## Relay

`GET /api/mail/relay` with `Upgrade: websocket` (same origin, ws:// or
wss://). Taken from the Node HTTP server's `upgrade` event before Next.js
(`installMailRelay`, from `instrumentation.ts`); the WebSocket protocol
(RFC 6455) is spoken in `lib/mail-relay.ts` without a dependency – no
extensions, no subprotocols, client frames up to 1 MiB.

Before the upgrade (plain HTTP status, no body worth reading): 404 mail
client off, 400 malformed upgrade, 403 wrong `Origin` (must be `APP_URL`'s
origin or an `APP_ALIASES` origin on its own host) or an account that may not
use it (demo, two-factor setup pending), 401 no session. Only the session
cookie counts, never API tokens. Blocked addresses (security centre) get no
session.

Contract:

1. First message, text: `{"host": string, "port": 993 | 465 | 587}` (within
   15 s, at most 1 KiB, in at most 64 pieces). Until it is connected, a
   longer frame is refused by its header alone.
2. Answer, text: `{"ok":true}` or `{"error": code, "message": text}` and close.
   Codes: `bad_request`, `port_not_allowed`, `host_invalid`, `host_denied`,
   `address_blocked`, `dns_failed`, `connect_failed`, `connect_timeout`,
   `limit_connections`, `limit_bytes`.
3. After ok: binary messages both ways are raw TCP bytes. Backpressure in
   both directions (a full socket pauses the other side, and answers to pings
   that the client does not fetch pause reading from it). A text message from
   the browser is a protocol error (close 1003). The server may send one last
   text message `{"error":"limit_bytes"}` before closing.
4. Closes: 1000 the mail server closed, 1003 text after ok, 1008 refused
   after the first message, 1009 frame too large, 1011 TCP error, 4401 the
   session ended (checked every 5 minutes), 4404 the mail client was switched
   off, 4408 idle for 30 minutes, 4429 a limit. Closing either side closes
   both.

Where it may connect (`lib/mail-relay-filter.ts`): the server resolves the
host itself (`dns.lookup`, all addresses); local names (`localhost`,
`.local`, `.internal`, `.lan`, `.home.arpa` …) are refused before the lookup;
every resolved address must be public – IPv4 outside the IANA special-purpose
blocks (0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24,
192.0.2/24, 192.88.99/24, 192.168/16, 198.18/15, 198.51.100/24,
203.0.113/24, 224/4, 240/4 …), IPv6 only in 2000::/3 without 2001::/23,
2001:db8::/32, 2002::/16 and 3fff::/20; IPv4-mapped addresses are judged and
connected as IPv4. Then the deny list, then the allow list. The TCP
connection goes to exactly the checked addresses (in DNS order, one 15 s
deadline), never through a second lookup.

Limits are counted in memory per server process: with
`FLOWPLAN_PROCESSES` > 1 or several instances, a person can have that many
connections per process, and the daily bytes are per process too. Counters
(`mailRelayStats()`): opened, refused, bytes up/down, open – no hosts, no
people.

Test hooks (`setMailRelayTestOptions`: loopback, extra ports, a DNS stand-in)
throw when `NODE_ENV=production` and are not reachable from any setting or
variable.

## Vault

Table `mail_vault` (one row per person, `ON DELETE CASCADE`; removed with the
account, moved on an account merge unless the target has one):
`user_id, version, format, wrapped_key_passphrase, wrapped_key_recovery,
wrapped_key_prf, ciphertext, size, created_at, updated_at` – text fields with
JSON. No new schema number: an older version ignores the table.

Format (`lib/mail-vault.ts`, WebCrypto only, run by the tests as well):

- Vault key: 32 random bytes, never leaves the browser unwrapped.
- `passphrase`: PBKDF2-SHA256, 600 000 iterations (the server refuses
  fewer), 16-byte salt → AES-256-GCM; JSON
  `{alg:"PBKDF2-SHA256/AES-256-GCM", v, salt, iterations, iv, ct}` (the shape
  of `lib/e2ee.ts`'s wraps). The passphrase is the person's own, at least 10
  characters, not the sign-in password.
- `recovery`: a 256-bit recovery key shown once (52 base32 characters in
  groups, `formatRecoveryKey`) → HKDF-SHA256 (info "flowplan mail recovery
  v1") → AES-256-GCM; `{alg:"HKDF-SHA256/AES-256-GCM", v, salt, iv, ct}`.
- `prf`: up to 10 passkeys, `{credentialId (base64url), input (base64, the
  PRF eval input), wrap}` – the WebAuthn PRF output → HKDF-SHA256 (info
  "flowplan mail prf v1") → AES-256-GCM.
- `devices` (column `wrapped_key_devices`): up to 10 iPhone/iPad/Android
  apps, whose web view has no WebAuthn, and Mac apps, whose passkeys give no
  PRF output (`FlowplanDesktop.touchId`), `{id (base64url), label, createdAt,
  wrap}` – a random 32-byte secret the app keeps behind Face ID, Touch ID or
  the fingerprint (`lib/app-biometric.ts`, slot "mail") → HKDF-SHA256 (info
  "flowplan mail app device v1") → AES-256-GCM. Left out of a PUT (an older
  build) the stored ones stay; removing an entry revokes that app.
- `data`: `{alg:"AES-256-GCM", v, iv, ct}`, the JSON of the account list
  (hosts, ports, user names, passwords, OAuth refresh tokens – whatever the
  client keeps), encrypted with the vault key.
- Associated data: `flowplan:mail:vault-key:v1` for the wraps,
  `flowplan:mail:vault-data:v1` for the data – apart from encrypted spaces'.
  Not bound to the user id, so a merge keeps it usable.
- Device cache key: `deriveCacheKey(vaultKey, scope)` (HKDF, info "flowplan
  mail device-cache v1"), records as `0x01 | IV | ct` with
  `mailCacheContext(accountId, kind, id)` as associated data.

API (session cookie only, same-origin for writes, 404 while off):

- `GET /api/mail/vault` → `{ vault: null | { version, updatedAt, format,
  passphrase, recovery, prf, data } }`
- `PUT /api/mail/vault` `{ baseVersion: null | number, format: 1, passphrase,
  recovery, prf, data }` → `{ version, updatedAt }`. `baseVersion: null`
  creates (version 1), otherwise it must equal the stored version (version
  + 1). Mismatch: 409 `{ error, version }` (the stored version, null for
  none) – reload, merge, retry. 400 for any other shape (strict), 413 above
  256 KB of stored text, 429 above 60 writes a minute.
  An optional `identity: { publicKey, privateKey }` (the vault's key pair
  for shared mailboxes) is kept when left out; a new public key deletes the
  mailbox keys sealed for the old one. An optional `icons: boolean` (column
  `icons`) says that website icons are on for one of the accounts; left out
  it stays, `false` deletes the icons kept.
- `DELETE /api/mail/vault` → `{ deleted }`: the reset after losing both
  passphrase and recovery key.

The vault is the person's data export of the mail client: GET returns all
that is stored, ciphertext only (there is no account-wide personal export to
add it to).

## Content Security Policy

Pages get `connect-src 'self'` plus, while the mail client is on, the relay
as `ws(s)://<host>` (for browsers whose `'self'` does not cover WebSockets),
Thunderbird's ISPDB `https://autoconfig.thunderbird.net` (server settings
looked up from the browser; a domain's own `autoconfig.<domain>` cannot be
listed ahead, so the client skips it and uses its built-in table, the ISPDB
and guesses) and, with a Microsoft client id, Microsoft's token endpoint
`https://login.microsoftonline.com` (`mailClientConnectOrigins`, `proxy.ts`, cached for 10 s).

## Operations

A reverse proxy must pass WebSocket upgrades on `/api/mail/relay`. The relay
logs nothing per connection; errors are answered to the browser only.

## Interface (part 3)

Code: `components/mail/` (all in chunks loaded on demand: the sidebar's Mail
tab and the screen `#mail…`; the shell only has `lib/mail-unread.ts` for the
badges), `lib/mail-app/` (pure logic, `tests/mail-app.test.ts`),
`lib/mail-ai.ts` + `app/api/mail/ai/handler.ts` (`tests/mail-ai.test.ts`),
`app/mail.css`, `app/mail/oauth` (the OAuth return page). Browser spec:
`tests/browser/mail.spec.ts` with a local fake IMAP/SMTP server
(`tests/helpers/fake-mail-server.ts`).

- **Addresses:** `#mail` (unified inbox), `#mail/<account>/<folder>[/<uid>]`,
  `#mail/all/INBOX/<account>-<uid>` (`lib/mail-app/route.ts`). Never sent to
  the server.
- **Vault contents** (`lib/mail-app/accounts.ts`): accounts (IMAP 993, SMTP
  465/587, password or OAuth refresh token, signature as text and optionally
  HTML with its place above or below the quote, whether the provider
  files sent mail itself), settings with personal data (senders whose images
  load, "KI-Hinweis nicht mehr zeigen", open = read, undo seconds,
  notifications, the contacts database's id), the recent recipients and the
  text snippets. Settings without personal data
  that must work while locked (auto-lock, conversations) are kept per person
  in `localStorage` (`lib/mail-app/prefs.ts`).
- **Runtime** (`components/mail/runtime.ts`): one IMAP connection per account
  (commands serialized per account in a queue, `lib/mail-app/command-queue.ts`:
  opening a message, an attachment or a linked message goes before the
  background work still waiting, after the command running now; the folder
  counts are one STATUS task each; reconnect once on a lost connection),
  the encrypted device cache (`lib/mail/cache.ts`, keys derived from the vault
  key with HKDF), the newest 50 per page by position (`FETCH n:* (UID
  FLAGS)`, never the numbers of the whole folder; cached older ones are
  checked with `UID SEARCH UID`), then as tasks of their own conversations,
  the unread count (ESEARCH COUNT where the server has it) and snippets from
  the first 600 bytes of the first text part, IDLE in the folder shown (else the
  inbox; STATUS of the inbox every two minutes), sending through the undo
  queue (`lib/mail-app/send-queue.ts`), a copy appended to Sent unless the
  provider files it, drafts appended to Drafts while writing (4 s after a
  pause; with more than 1 MB of attachments 30 to 60 s apart, and at once on
  closing or leaving). Locking clears
  the key, contents, tokens and connections; the mails waiting in their undo
  time go out first.
- **Opening** (`lib/mail/partial.ts`): from memory (the last 20 parsed) or
  the device cache, else from the server. A message up to 1 MB
  (RFC822.SIZE, known from the list) or without attachments comes whole
  (`BODY.PEEK[]`, one FETCH). A larger one: `RFC822.SIZE BODYSTRUCTURE`
  first, then in one FETCH the top header, the parts' MIME headers and the
  bodies of the text parts, parts up to 256 KB and inline pictures (cid:)
  up to 5 MB; the message is rebuilt with the same boundaries and parsed as
  usual, the attachments left out are listed (`ParsedMail.omitted`) and
  fetched one by one on download (`BODY.PEEK[<section>]`, decoded in the
  browser). Forwarding and "Als .eml herunterladen" take the whole message.
  Only whole messages go into the device cache, written after the content
  is shown. The reader under IMAP (`StreamReader`, lib/mail/transport.ts)
  grows its buffer by doubling, so a large literal costs linear time (before:
  a copy of everything read so far per TLS record, 16 MB in ~3 s).
- **Reading:** HTML through `sanitizeMailHtml` and then in an iframe with
  `sandbox="allow-popups allow-popups-to-escape-sandbox"` (no scripts, no same
  origin) and its own CSP (`default-src 'none'; img-src data: blob:` plus
  `https:` only after "Bilder laden"); embedded `cid:` pictures become data
  URLs (an opaque origin cannot read the page's blob URLs).
- **Flowplan links:** "Als Aufgabe" (`task.add`, title only), "Als Seite"
  (`page.import` Markdown: sender, date, quoted text), "Zu Datensatz" (that
  page, then `page.toRecord`), "In Seite einfügen" (a mail card, see "Mail
  cards"). Only on a click, each dialog says what is stored.
- **AI** (`POST /api/mail/ai`, `requireMailClientAi`): summarize, tasks,
  reply, compose, improve through `aiComplete` (features `summarize` and
  `write`: the instance's provider, quotas, rate limits and rules). The text
  is data in a block with a random boundary; nothing is stored or logged,
  the statistics keep tokens only. The notice appears before the first
  action per mail unless "Nicht mehr fragen".
- **OAuth:** a popup to the provider, back to `/mail/oauth` on this origin,
  which hands code and state to the tab over a `BroadcastChannel` and closes;
  the code is exchanged in the browser with the PKCE verifier. The code
  passes the server once as a query parameter of `/mail/oauth`, useless
  without the verifier. Microsoft only (a "single-page application"
  registration works as a public client). No Google sign-in (maintainer's
  decision): Google's token endpoint wants a client secret for web clients,
  so the exchange would have to run on the server, which would then see the
  token. Gmail uses an app password; the setup shows how to make one. A
  `mailClientGoogleId` stored by an earlier beta is ignored, and settings
  files that carry it still import.

## Choosing several rows

Code: `lib/mail-app/selection.ts` (pure, `tests/mail-selection.test.ts`),
`components/mail/mail-view.tsx`. Ctrl-click (Cmd on a Mac) toggles a row,
Shift-click adds the range from the last one; `x` and Shift+`x` do the same
for the focused row, else the open one. A middle click still opens a tab. The
choice holds envelope keys; a row is chosen while one of its mails is, and
actions take all mails of the row, by account and folder (`mailGroups`, as
the row's menu). Another folder, account, search or team view clears it, and
what leaves the list leaves it (`pruneChosen`). Delete, Backspace on a Mac
and `#` act on the choice, else on the open mail, through `runtime.remove`;
where that is for good (`removesForGood`: in the trash, or without one),
`confirmDanger` asks first. No undo, as for a single mail. The rows are links
in a list, where `aria-selected` has no meaning: a chosen row says ",
ausgewählt" in its name, and a status region announces the count.

On phones (`components/mail/mail-select-bar.tsx`) a long press selects the
row instead of opening its menu, as with the cards of a database, and further
taps toggle rows (then `role="checkbox"`). The bar above the tab bar has
**Move** (the folders as a sheet; `moveChoice`: only within one account),
**More** and **Delete** (`removeMails`, the same question). With one row
selected **More** is that row's whole menu, so nothing of it is lost; with
several it marks them read or unread. An action ends the selection, and so
does back (`useBackLayer`). Wider touch screens keep the menu on a long press.

## Collapsed accounts

Maintainer's decision for #1911. Code: `lib/mail-app/sidebar-folders.ts`
(pure, `tests/mail-sidebar-folders.test.ts`), `components/mail/mail-sidebar.tsx`,
`components/mail/collapsed-folders-dialog.tsx`.

- **Which folders stay:** `settings.collapsedFolders` in the person's own
  vault, `{ <account id>: [key] }`; a folder's key is its use (`:sent`) or its
  path (`/Work/2026`). No entry: only the inbox. The open folder always shows.
  Keys without a folder (deleted, renamed) are skipped, with none left the
  inbox stands in. Shared mailboxes too: the shared account itself is not
  touched. Chosen from the account's menu, which members have as well.
- **What is collapsed:** `localStorage`, per person, account ids only
  (`flowplan-mail-collapsed:<user>`). No vault write per click.
- **Unread:** the heading's count adds up the hidden folders the sidebar has
  counts for, without trash, junk, "All mail" and "Flagged".
- **Older clients:** `normalizeContents` builds the settings anew from what it
  knows, so a tab from before 0.17.1 that saves the vault drops the choice
  (back to the inbox). What is collapsed is not affected.

## Website icons

Maintainer's decision for #1903: fetched by the Flowplan server from the
domain's own website, no icon service. Code: `lib/mail-icons.ts`,
`app/api/mail/icons/handler.ts`, `safeGet` in `lib/safe-fetch.ts`,
`lib/mail-app/site-icons.ts` (browser), `components/mail/row-avatar.tsx`.
Tests: `tests/mail-icons.test.ts`, `tests/mail-selection.test.ts`.

- **Switch:** `settings.iconAccounts` in the vault, account ids, empty by
  default. The server only knows `mail_vault.icons`; without it the route
  answers 403. The instance setting `mailClientIcons` off wins
  (`mailIconsOn`, `policy.icons`): 403 before anything is looked up,
  `mail_icons` emptied; the person's switch is shown disabled with the
  reason, their choice stays in the vault.
- **Route:** `POST /api/mail/icons { domains }` (up to 25) → `{ icons:
  { domain: PNG data URL | null }, pending }`. A POST, so no domain is in an
  access log. Answers after at most 4 s, the browser asks again for
  `pending`. 60 requests a minute and 300 new domains an hour per person.
- **Domains:** only below a known public suffix (`tldts`), no IP address or
  local name; the exact one, then the registrable one. The browser never
  asks for the junk folder.
- **Fetching:** https on port 443, at most three redirects, each hop's
  addresses checked and pinned, 8 s per domain, 200 KB, no cookies. The page's
  `<link rel="icon">` on the same registrable domain, then `/favicon.ico`.
  The picture is recognised by its bytes (no SVG, no HTML), at most
  2048 × 2048 pixels, and drawn anew as a PNG of 64 px. One request per domain
  at a time, 3 per person, 8 in the process. Refused addresses leave no
  security event, which would name the domain.
- **Kept:** `mail_icons`, 30 days for icons and misses, an hour after
  trouble; at most 500 per person and 10,000 in all. Per person on purpose: a
  shared cache would answer faster for a domain somebody else has mail from.
  Key: HMAC of person and domain; the picture is sealed. What remains is the
  one request per domain at a time, which can make a second person wait for a
  first one's request to a slow website.
- **What the website can tell:** a request from the server. A sender with one
  subdomain per recipient learns that the mail was listed.

## Fetching on the server

"Auf dem Server nach neuen Mails sehen" (#1981, `lib/mail-fetch.ts`,
`/api/mail/fetch`, `components/mail/server-fetch*.ts*`): per account, off by
default. It gives up the vault's protection for that account, so the settings
say so beside the switch.

- **Hand-over:** `on` with `{ accountId, host, user, password }` from the
  unlocked vault. The server signs in once first and keeps nothing of a
  sign-in that fails. After each unlock and each change of the account the
  browser sends `renew`, which never switches on. No revision of the password
  is stored: a hash could be guessed offline. Session cookie only.
- **Stored:** `mail_fetch`, one row per person and account; the sign-in sealed
  with `lib/secret-box.ts`, bound to `mail-fetch:<user>:<account>`. No answer
  carries it, no log names host, user or content. Restored without the
  instance's key it opens nothing: the state is `auth` until the next unlock.
- **Deleted:** switched off, account removed or shared, vault deleted, person
  disabled (also by the round), merged (`drop`) or deleted,
  `FLOWPLAN_MAIL_FETCH=off`. The switch `mailClient` off only pauses.
- **Connecting:** `openMailServer` (`lib/mail-relay.ts`): port 993, the lists
  and address checks of the relay, connected to the checked address; bytes
  count for the person's day, connections beside the browser's. TLS 1.3,
  certificate always checked; the client is `lib/mail/imap.ts` over Node's TLS.
- **Checks:** leader duty `mail-fetch`, a round a minute, each mailbox every
  5 minutes, 4 at once, at most 10 minutes each. A row is claimed (`next_at`)
  before its check. Failures double the pause up to 6 hours; a refused sign-in
  (`auth`) pauses until a new one comes. `STATUS`, `EXAMINE` and `BODY.PEEK`
  only.
- **The count:** `boot.instance.mailClient.fetch` (`null`: forbidden) and `GET
  /api/mail/fetch` every 5 minutes while locked; the live count replaces it
  once unlocked. At locking the browser's last count stays until a newer check.
- **Attachments:** from the UIDNEXT at switching on. Parts by BODYSTRUCTURE
  (`lib/mail-fetch-parts.ts`), stored through `acceptUpload`. A changed
  UIDVALIDITY starts from there anew. The UID moves on after each mail, and a
  content already in the folder is not saved again. Storage full: waits at the
  same mail. The folder has to be in a private space of the person without
  grants or publications, checked every time; else a new one is made.
- **Not offered:** shared mailboxes (several people's mailbox, one person's
  consent) and OAuth: a refresh token for single-page applications lasts 24
  hours and rotates, so browser and server would take it from each other.

## Conversations

Code: `lib/mail-app/threads.ts` (grouping), `lib/mail-app/inbox.ts`
(`threadRows`), `lib/mail-app/quotes.ts` (quote folding),
`components/mail/mail-thread.tsx` (the view, loaded when the first
conversation of more than one mail opens). Tests: `tests/mail-threads.test.ts`,
`tests/browser/mail.spec.ts`. Maintainer's decision: one row per thread with
count and participants, a conversation view, on by default ("Als
Unterhaltungen anzeigen", per person in `localStorage`, `DevicePrefs.threads`).

- **Grouping** per account and list (the unified inbox groups per account):
  union of Message-ID, In-Reply-To and References (fetched with the envelope
  as `BODY.PEEK[HEADER.FIELDS (REFERENCES)]`, kept in the device cache, the
  newest 30 ids); a parent outside the list still joins its replies. Where
  the server announces `THREAD=REFERENCES`, `UID THREAD REFERENCES UTF-8 UID
  <page>` after each sync adds its groups (kept in memory per list, never
  stored). Without a link, a reply or forward (subject with a prefix) joins
  the newest conversation with the same normalised subject if that one's last
  mail is at most 14 days older (`THREAD_WINDOW_MS`); a subject without prefix
  starts a conversation of its own.
- **Row:** the newest mail's subject, date and snippet, the senders in order,
  the count, unread when any is. Read, flag, move, archive and delete from
  the row (menu) act on all its mails; "Als ungelesen" on the newest.
- **View:** the mails oldest first; open are the newest, the one in the
  address and the unread ones, the others one line (sender, start of the
  text, date). Each open mail is the reader in its embedded form: the sender
  as heading (folds it), its own bar acting on that mail (archived alone, the
  view keeps the rest), the trailing quote folded behind "…": in text the
  ">" lines at the end with the line that introduces them ("On … wrote:",
  "Am … schrieb …:", …) or an Outlook header block; in HTML the containers of
  Gmail, Outlook, Apple Mail, Thunderbird and Yahoo or a last `<blockquote>`
  with nothing after it – never when nothing would be left. Folding works on
  the sanitized HTML before it goes into the sandboxed frame.

## Writing

Code: `lib/mail-app/compose.ts` (pure), `components/mail/mail-compose.tsx`,
`components/mail/compose-helpers.tsx` (loaded on first use: the snippet list
and picker, the contacts, the settings' editors). Tests:
`tests/mail-threads.test.ts`, `tests/browser/mail.spec.ts`.

- **Sender addresses** per account: the account's own (`email`) and its
  aliases (`aliases`, at most 30, lower case), all sent with the account's
  sign-in. "Von" is always shown; an answer takes the address the mail was
  sent to (`addressedTo`, lib/mail-app/accounts.ts), and all of them count as
  one's own in "reply all".
- **Signature** per account: text, or HTML (`signatureHtml`, sanitized with
  `sanitizeMailHtml` when saved and again when sent; its text, from the DOM,
  in `signature`). In new mail at the end; in replies and forwards right
  below one's own text and above the quote, or at the very end
  (`signaturePlacement`). With an HTML signature the mail gets an HTML part:
  the text as simple HTML ("> " lines as blockquotes) with the signature block
  replaced by the HTML one – only while the block is unchanged in the text.
- **Text snippets** (`snippets` in the vault, at most 200, name 80 and text
  5 000 characters): "/" at the start of a line or after a space and the
  start of a name lists them below the text (arrows, Enter or Tab, Escape);
  the footer's "Textbaustein einfügen" opens a search.
- **Recipients:** recent addresses (vault), the workspace's people, and the
  records of a database chosen in the settings (`settings.contactsDatabase`,
  only the id in the vault): read with `GET /api/pages/<id>` like any page,
  the first property as name, every `email` property (without one: text
  properties holding an address) as address, at most 5 000, kept five
  minutes in memory.

## Organising

Code: `lib/mail-app/organise.ts` (vault part, rules, due work, times),
`lib/mail-app/unsubscribe.ts`, `lib/mail-app/invite.ts` (pure,
`tests/mail-organise.test.ts`), `components/mail/organise.ts` (the
`Organiser`, loaded with the mail screen), `components/mail/organise-ui.tsx`
and `components/mail/mail-extras.tsx` (dialogs and the reader's extras, each
loaded on first use). Browser spec: the organising test in
`tests/browser/mail.spec.ts`.

Everything runs in the browser while the vault is unlocked; the server
gets nothing new (no rule, no due time, no address). Maintainer's
decision: no server-side scheduling, the limitation is stated in the
interface and the docs.

- **Vault:** `organise: { rules, scheduled, snoozed, followUps }` in the
  vault contents (normalized like the rest; an older client that does not
  know it drops it on its next write). Limits: 100 rules of 10 conditions,
  50 scheduled sends, 300 snoozed entries, 200 reminders.
- **Undo send:** as before (`undoSeconds`: 0, 5, 10, 20, 30).
- **Send later:** the message is built and APPENDed to the account's
  Drafts folder (`\Draft \Seen`); the vault keeps folder, UID, Message-ID,
  the SMTP envelope (Bcc only there), subject and recipients for the list,
  due time and the reminder days. The draft the editor saved goes. Due: the
  tab claims the entry in the vault first (`claim: {by: tab id, at}`,
  versioned write, so two tabs never both send; a claim older than 5
  minutes is taken over), fetches the draft (by UID, else `SEARCH HEADER
  Message-ID`), replaces its Date header and sends the bytes as they are
  (`runtime.deliverRaw`: SMTP, a copy in Sent, \Answered), then deletes the
  draft. A failure is kept on the entry and sent again only on a click.
  A send due more than 10 minutes before the tab unlocked is not sent
  without asking ("überfällig" bar).
- **Snooze:** the messages (a row's in one folder) move into a folder named
  "Zurückgestellt" or "Snoozed" (created in the interface's language when
  missing); the vault keeps their Message-IDs, where they came from and the
  due time. Due (or "Jetzt zurückholen"): `SEARCH HEADER Message-ID` in that
  folder, `-FLAGS \Seen`, MOVE back.
- **Reminder when no answer:** after sending, an entry with the Message-ID
  and due time; due, `SEARCH HEADER In-Reply-To`/`References` in the inbox,
  the archive and "All Mail" (and the cached inbox); none: shown as fired
  until dismissed.
- **Filter rules:** for one account or all (a move only for one). Each
  condition is one `UID SEARCH` (FROM, TO, SUBJECT, TEXT, HEADER List-Id) –
  the provider matches; "all" intersects, "any" unites. Plan: \Seen,
  \Flagged and keywords first, then one MOVE per target; a message moved by
  a rule is left to no later rule. Run on new inbox mail (`runtime.arrivals`)
  and at unlock on the UIDs after a per-device marker in `localStorage`
  (`flowplan-mail-rules:<user>:<account>` = `{v: UIDVALIDITY, u: UID}`, only
  numbers); the first time from now on. "Auf vorhandene Mails anwenden": the
  whole inbox. Labels are IMAP keywords (letters, digits, `_-.`), shown in
  the list without the system ones.
- **Search in all folders:** the cache over every folder at once, then
  `SEARCH TEXT` per selectable folder (not \All), the newest 50 per folder;
  a hit opens in its folder and the hits stay.
- **Unsubscribe:** `List-Unsubscribe` (angle brackets only, mailto: and
  https: without user info) and `List-Unsubscribe-Post`. mailto: a mail with
  exactly the subject and body of the URL (RFC 6068) through the undo queue,
  after a confirmation that names the address. https: opened in a new tab
  with `noopener,noreferrer`. The RFC 8058 one-click POST is not sent: the
  pages' CSP allows `connect-src`/`form-action` only to this origin, and the
  link must not go to the server.
- **Invitations:** a `text/calendar` part or `.ics` file is read in the
  browser (`parseInvite`: the first VEVENT, TZID by IANA name, other names
  and floating times in the person's zone; the server's reader in
  `lib/caldav-client.ts` is Node-only). "In Kalender übernehmen": a database
  the person may write to, its first view with a date (a calendar view
  first), `row.create` with the title and the view's start/end
  (`scheduleFields`): all-day as dates with an inclusive end, timed as UTC
  to the minute, a date property without time gets the day. No iTIP answer.
  Attendees as contacts (#1445, `lib/mail-app/invite-contacts.ts`,
  `components/mail/invite-contacts.tsx`): the organizer and the ATTENDEE
  lines with a mailto: address (not CUTYPE ROOM/RESOURCE, not the person's
  own account addresses) are matched by e-mail with the records of the
  contacts database (`settings.contactsDatabase` in the vault, the same key
  as the editor's contact suggestions); matched ones are ticked and go into
  the calendar database's relation to the contacts database in the same
  `row.create`. "Als Kontakt anlegen": `row.create` in the contacts database
  (title and the first e-mail property). Without a relation, "Eigenschaft
  „Kontakte“ anlegen" adds a one-way relation (`database.update`); the
  contact sees the event through its backlinks.

## Desktop watch

Code: `lib/mail-desktop-watch.ts` (the bridge contract, the hand-over),
`components/mail/desktop-watch.ts` (the runtime's side),
`components/mail/mail-settings.tsx` (the switch); the desktop app's
`mail-watch*.js` and `mail-watcher.js` (flowplan-desktop). Tests:
`tests/mail-desktop-watch.test.ts`, flowplan-desktop `test/mail-watch.mjs`.
Maintainer's decision: new mail is announced also while Flowplan is closed
or mail locked, in the desktop app only, opt-in per account, without the
server ever getting a credential.

- **Bridge** `window.FlowplanDesktop.mailWatch` (version 1; only the main
  frame of the profile's own instance): `status(userId)` →
  `{ version, available, accounts: [{ accountId, state, unread }] }` (never
  the sign-in; accounts of another person on that profile are dropped),
  `enable(handover)`, `disable(accountId)`, `reset()`, `active(on)`.
- **Hand-over** (with mail unlocked, on the person's click; again after
  every unlock when the sign-in changed, compared by a SHA-256 of it):
  `{ version: 1, userId, accountId, label, email, imap: { host, port: 993,
  user }, auth }`, `auth` the password or `{ kind: "oauth", provider:
  "microsoft", refreshToken, clientId, tokenUrl }` (the instance's client id,
  `login.microsoftonline.com` only). Not SMTP, not the signature. The app
  checks every field again and refuses local names and private or
  special-purpose addresses (the rules of `lib/mail-relay-filter.ts`: the web
  app cannot reach such servers either).
- **In the app:** kept in one file encrypted with Electron `safeStorage`
  (never in plain text; without a key store the switch cannot be turned on);
  one IMAP connection per account, TLS 1.3 with the system's trust store and
  the host name checked, straight to the mail server (not through the
  relay), the inbox opened read-only, IDLE (or a check every three minutes),
  reconnect with backoff, closed while the computer sleeps. New unread mail
  above the last UID seen: ENVELOPE and FLAGS only, never a body; a system
  notification with sender and subject (three, then "… more"), a click opens
  `#mail/<account>/INBOX/<uid>` in the profile's window; the unread count of
  the watched inboxes adds to the icon's number. Microsoft's refresh token is
  redeemed with the instance's origin (the single-page application's rule);
  a rotated one is kept.
- **Quiet:** while a page of that profile has mail unlocked and announces it
  itself (`active(true)`: unlocked, notifications on and allowed), during the
  app's "Nicht stören", the system's Do Not Disturb (read on Linux), and the
  chat status' `silenced` (`GET /api/chat/status`, which also names the
  caller's `userId`: another person or none signed in on the profile → no
  notification; unknown → not silenced).
- **Removed:** on switching off, removing the account, signing out
  (`clearAccountData`), deleting the vault, removing the profile in the app,
  and when another person's page asks for the status. On Windows and Linux
  the tray icon stays while an account is watched, so closing the window
  keeps the app running.

## Templates and serial mail

Issue #1441. Code: `lib/mail-app/placeholders.ts` and `lib/mail-app/serial.ts`
(pure), `components/mail/serial-mail-dialog.tsx` (loaded with the button),
`lib/serial-mail.ts` with `app/api/mail/serial` and `app/api/mail/unsubscribe`,
`app/unsubscribe` (the page behind the link). Tests: `tests/serial-mail.test.ts`.

- **Templates** are snippets with a `subject` (vault, at most 300 characters).
  Inserting one fills an empty subject.
- **Placeholders** `{Name}` / `{Name|fallback}` name a property; matched without
  case, accents and repeated spaces. Values: plain text, options joined with
  ", ", dates in the page's language, people by name (serial mail only: the
  server sends the names), checkboxes yes/no; relations, rollups and formulas
  are empty. An unknown name stays as written and blocks a serial mail. In
  the editor the values come from the contacts database
  (`settings.contactsDatabase`) for exactly one recipient; placeholders left
  when sending take their fallbacks.
- **Serial mail** ("An diese Ansicht senden …", database views with an `email`
  property, edit rights, instance setting `mailClientSerial`, default on):
  `POST /api/mail/serial {action:"list"}` gives the view's recipients
  (`viewRowIds`: filter, sorts, search of the view; readable properties only),
  skipping no address, duplicates, a ticked unsubscribe checkbox and addresses
  unsubscribed earlier in this database. `{action:"start", rowIds}` (≤ 200,
  6 runs an hour, the rows must still be in the list) creates one
  `serial_mail_sends` row per mail with the SHA-256 of a random token and
  returns the links (`/unsubscribe?token=…` for the text,
  `/api/mail/unsubscribe?token=…` for `List-Unsubscribe` with
  `List-Unsubscribe-Post`, https only). The browser sends one mail at a time
  (`MailRuntime.sendSerial`: no undo, a copy in Sent, recipients not added to
  the recents), waits the pause (2–600 s, default 10), stops after 3 failures
  in a row or on "Anhalten", keeps mail unlocked meanwhile
  (`MailRuntime.hold()`), and reports each mail with `{action:"sent", sendId,
  subject}`. Unsent rows are removed after 30 days. No open tracking.
- **What was sent, per record** – for the record's timeline (#1440): table
  `serial_mail_sends(id, run_id, page_id, row_id, user_id, address, subject,
  token_hash, unsubscribe_field, created_at, sent_at, unsubscribed_at)`, times
  in ms. A mail counts once `sent_at` is set. Read it with
  `serialMailHistory(user, pageId, rowId)` from `lib/serial-mail.ts` (checks
  read access to the record) or `GET /api/mail/serial?page=<db>&row=<record>`
  → `{ sends: [{ id, runId, sentAt, subject, address, sentBy: { id, name } |
  null, unsubscribedAt }] }`, newest first, at most 200. Deleting the record
  or database deletes its rows; a deleted account leaves `sentBy` null.
- **Unsubscribe**: the page's button or the one-click POST finds the row by
  the token's hash, ticks `unsubscribe_field` on the record (when it is still
  a checkbox) and sets `unsubscribed_at`. No sign-in; works while the mail
  client or serial mail is off.

## Shared mailboxes

Code: `lib/mail-shares.ts` + `app/api/mail/shares/handler.ts` (storage and
access), `lib/mail-vault.ts` (key pair, mailbox keys), `components/mail/runtime.ts`
(`loadShares`, `shareAccount` …), `components/mail/share-dialog.tsx`. Tests:
`tests/mail-shares.test.ts`, `tests/browser/mail-share.spec.ts`. Maintainer's
decision: shared end-to-end encrypted, with chosen people or a whole
workspace; owner and member roles.

**Keys.** Every vault gets an X25519 key pair (`identity` in the vault body:
the public key in the clear, the PKCS#8 private key encrypted with the vault
key, associated data `flowplan:mail:private-key:v1`; columns
`mail_vault.public_key`, `private_key`). Vaults made before get one at their
next unlock (`ensureIdentity`); without it nothing can be shared with them.
A shared mailbox has a random 256-bit **mailbox key** (versioned). It
encrypts the account – exactly the `MailAccount` of the vault (hosts, user
names, password or refresh token, signature) – as AES-256-GCM with
`flowplan:mail:share-data:v1:<share>:<version>`, and is sealed for each
person with access to their vault's public key (`sealKey` of `lib/e2ee.ts`:
ephemeral X25519, HKDF-SHA256, AES-256-GCM, context
`flowplan:mail:share-key:v1:<share>:<version>`; not bound to the user id, so
an account merge keeps it usable). There is no server-side key.

**Tables** (no new schema number: an older version ignores them):
`mail_shares(id, owner_id, workspace_id, key_version, rotate_pending,
version, ciphertext, size, …)`, `mail_share_people(share_id, user_id)`,
`mail_share_keys(share_id, user_id, key_version, sealed)`.

**Access.** The owner; the people in `mail_share_people` (only people who
share a workspace with the owner, as members, not guests); with
`workspace_id`, every member of that workspace who is not a guest and not
disabled. Roles: **owner** shares, removes people, sets the workspace, ends
the sharing (the account goes back into the owner's vault) and deletes;
**member** reads, sends as the address, moves and flags, and may leave. A
member may also write the encrypted account back (`update`), because OAuth
refresh tokens change on use; the interface offers editing to the owner only.

**Joining.** People added who have a vault public key get the sealed key at
once; the others (no vault yet, a newcomer to the workspace) are `pending`
and get it from the next browser with the key that loads the list
(`keys.seal`), the way encrypted spaces add members. A vault made anew (new
key pair) or reset loses its sealed keys; access stays and the key is
sealed again the same way.

**Removing.** `people.remove` (owner, or oneself), narrowing the workspace,
or someone leaving the workspace: their sealed key row is deleted (stale ones
when anyone with access lists the mailboxes) and `rotate_pending` is set; the
next browser with the key makes a new mailbox key, encrypts the account
again and seals it for exactly the remaining holders (`rotate`; the server
checks the set). The dialog says plainly that the removed person may have
kept the password (or an OAuth session) and to change it at the provider
(for Microsoft: sign in again and end old sessions) – a new key protects
only what is changed afterwards.

**API** (session cookie, same origin for writes, 404 while the mail client is
off; 404 for a mailbox one has no access to):

- `GET /api/mail/shares` → `{ shares: [{ id, role, owner, workspace,
  keyVersion, rotatePending, version, data, myKey, people, holders, pending,
  waiting }] }`; `?candidates=1` → `{ people: [{ userId, name, email,
  publicKey }], workspaces }`.
- `POST /api/mail/shares` `{ action, … }`: `create`, `people.add`,
  `workspace.set`, `people.remove`, `keys.seal`, `rotate`, `update`,
  `delete` (strict shapes, 64 KB of ciphertext, 20 mailboxes per owner, 500
  people per mailbox, 120 writes a minute; 409 on a stale version).

Instance setting `mailClientShare` ("Postfächer teilen erlauben", default
on): off, nothing new is shared and no one added; existing shared mailboxes
keep working until their owners end them.

**Interface.** In the Mail tab shared mailboxes come after one's own under
"Geteilte Postfächer", with "Geteilt von …" or "Geteilt mit …"; "Alle
Posteingänge" includes them. A mail sent from a shared mailbox is sent as its
address; who sent it is not recorded anywhere (Sent shows it like any other
mail). Relay limits count per person, as before.

**Threat model.**

| | sees |
| --- | --- |
| A member | the account's credentials (in their browser: they need them to connect), all mail of the mailbox, who else has access (names) |
| A removed member | everything they saw until removal, possibly the password or a token they copied; nothing encrypted after the next key – until the password is changed at the provider they can still sign in there directly |
| The server operator | that a mailbox is shared, by whom, with whom and when it changed, sizes; never credentials, addresses or mail |
| A malicious server | can hand out a wrong public key or modified JavaScript (as with encrypted spaces: not protected against) |

## Team inbox

Code: `lib/mail-app/team-inbox.ts` (the document, conversation keys, views),
`lib/mail-share-inbox.ts` (storage, through `app/api/mail/shares/handler.ts`),
`lib/mail-vault.ts` (`encryptShareInbox`), `components/mail/runtime.ts`
(`loadTeam`, `changeTeam`, the `inbox` of `rotate`), `components/mail/team-views.tsx`
(views, row badge), `components/mail/team-inbox.tsx` (the conversation's panel).
Tests: `tests/mail-team-inbox.test.ts`, `tests/browser/mail-team.spec.ts`. Issue
#1442; maintainer's decision: stored encrypted with the mailbox key.

**Document.** One per shared mailbox: `{ v: 1, items: { <key>: { assignee,
status, notes: [{ id, author, text, at }], at } } }` – `assignee` and `author`
are user ids, `status` `open` | `waiting` | `done`, `at` the last change of
assignee or status. `<key>`: 32 hex digits of SHA-256 over
`flowplan:mail:team:v1:<root Message-ID>`; the root is the first References
entry of any mail of the conversation, else what the oldest answers, else the
oldest's own Message-ID – the same in every member's browser and folder. A
mail newer than `at` shows a waiting or done conversation as open ("Neue
Antwort"). Notes at most 2,000 characters, 50 per conversation; over about
360,000 characters the conversations done longest ago go first. Encrypted as
AES-256-GCM with the mailbox key, associated data
`flowplan:mail:share-inbox:v1:<share>:<key version>`.

**Table** (no new schema number): `mail_share_inbox(share_id, key_version,
version, ciphertext, size, updated_at)`; deleted with the shared mailbox. Who
wrote is not stored.

**API.** `GET /api/mail/shares?inbox=<share>[&since=<version>]` → `{ inbox: {
keyVersion, version, data } | null }` or `{ unchanged: true }` (everyone with
access); `POST { action: "inbox.save", shareId, keyVersion, baseVersion, data }`
→ `{ version }` (holders of the current key; `baseVersion` 0 creates; 512 KB;
409 when stale – the browser reads again and applies its change anew).
`rotate` must carry `inbox: { baseVersion, data }`, the document encrypted
with the new key, when there is one (409 otherwise).

**Interface.** In a shared mailbox the list has the views Alle, Meine, Nicht
zugewiesen, Offen, Wartet, Erledigt (over the loaded mail); rows show
assignee and status (also in "Alle Posteingänge"). Above the open
conversation (on phones below) "Zugewiesen an", the status and "Interne
Notiz". No push: the document is read when mail is unlocked and when a
shared mailbox's list is opened or refreshed; then a notice and the Mail
tab say how many conversations are assigned to me.

**Threat model.** The server operator sees that a mailbox's team document
changed, when and its size – not who changed it (beyond the request's
session), whom it assigns, statuses, notes or which mail. Members see all of
it; a removed member nothing after the next key.

## Background check in the app

"Neue Mails im Hintergrund prüfen (nur auf diesem Gerät)" in the mail
settings, per account, only where the iPhone/iPad/Android app offers
`window.FlowplanApp.mailWatch` (version 1; flowplan-app `src/mail-watch.ts`,
README "New mail in the background"). Code: `lib/mail-app/app-watch.ts`
(pure), `components/mail/app-watch.tsx` (the section),
`components/mail/app-watch-sync.ts` (installed with the background).
Tests: `tests/mail-app-watch.test.ts`.

- **Handover, once per sign-in:** `watch({ accountId, label, host, port: 993,
  tls: true, user, auth: { kind: "password", password } | { kind: "oauth",
  refreshToken, tokenEndpoint, clientId, scope }, revision })` – the same
  shape as the desktop app's. `revision` is SHA-256 (base64url) of the other
  fields; `status()` answers `{ available, permission, accounts: [{ accountId,
  revision, checkedAt, error }] }`, never a secret. Microsoft accounts need
  the instance's client id (the app refreshes the token itself, sending the
  instance's origin); without it the account is not offered.
- **Kept in step while unlocked:** a changed revision (new password, rotated
  refresh token) is handed over again; an account removed here is unwatched
  at once, one missing from the vault 15 seconds after unlocking (shared
  mailboxes come later); a deleted vault (`phase: "none"`) unwatches
  everything of the profile, and so does the workspace once the instance no
  longer offers the mail client. The person's status (`GET /api/chat/status`: `dndUntil`, quiet
  hours) goes to the app with `quiet()` at start and every 10 minutes; the
  app stays silent while it holds.
- **What changes in the threat model:** the sign-in then also lives in the
  device's keychain / Keystore, readable after the first unlock without the
  mail passphrase or biometrics (a background task cannot ask). The server
  still sees nothing: the app connects to the mail server directly (implicit
  TLS, public addresses only) and only reads `STATUS` and envelopes of new
  UIDs. The app deletes it on sign-out, with the profile and when told.
- **How often** is up to the system: Android about every 15 minutes, iOS runs
  it as a processing task when it sees fit, often hours apart. Microsoft's
  refresh tokens for single-page apps end after 24 hours: the check then
  pauses until the page hands over a new one.

## Mail cards

Code: `lib/mail-card.ts` (attributes, HTML, Markdown, hashes),
`lib/document-schema.ts` (`MailCard`, block `mailCard`),
`components/mail-card-view.ts` (the editor's view), `lib/mail-known.ts` (what
the view knows of the mail client without loading it),
`app/api/mail/card/handler.ts`. Tests: `tests/mail-card.test.ts`.

"In Seite einfügen …" in a mail's menu inserts a card: appended to a chosen
document (`POST /api/mail/card { pageId, card }`, the server builds the HTML
from the checked attributes and appends it like the MCP's append), or copied
as HTML to paste into any page. The card stores subject, sender, date and,
only when the person ticks it (off by default), an excerpt of up to 280
characters – ordinary page content, visible to everyone with access to the
page; the dialog says so. The reference is the account id (random), the UID,
and the folder path and Message-ID only as SHA-256 hashes bound to the
account id (16 hex digits), so it tells no more than the card shows.

Clicking "Mail öffnen" hands the card to the mail screen (unlock first if
locked), which finds the folder by its hash, checks the message at the UID
by the hash of its Message-ID and otherwise searches the mail's day in that
folder. People without the mailbox see the card with "Diese Mail liegt im
Postfach einer Person". Markdown export: a quote with subject, sender, date
(UTC) and the excerpt.

### Test hooks (never in production)

Two hooks let the browser specs and the pull requests' screenshots use a
local fake mail server. Both need the build-time constant `e2eBuild`
(`lib/e2e-build.ts`): `next.config.ts` inlines it as `""` in every normal
build (the Docker image builds with `FLOWPLAN_E2E_BUILD=` emptied and refuses
it together with `FLOWPLAN_CHANNEL`), so both branches are dead code there.

- Server (`lib/mail-relay.ts`, `e2eMailRoutes`): with `e2eBuild`,
  `FLOWPLAN_E2E_DEMO=1` (the specs' servers only) and
  `FLOWPLAN_E2E_MAIL_RELAY={"<name>.test":{"993":…,"465":…,"587":…},…}`,
  those `.test` hosts go to 127.0.0.1 on those ports.
- Browser (`lib/mail/tls.ts`): with `e2eBuild`, a PEM in
  `window.__FLOWPLAN_E2E_MAIL_ROOTS__` (put there by the spec before the page
  loads) is trusted instead of the bundled roots.
