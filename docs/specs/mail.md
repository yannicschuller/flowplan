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
  ("KI für Mail", only on a click, after a notice).

**Never:** mail content, headers, addresses, attachments, passwords, OAuth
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
   15 s, at most 1 KiB).
2. Answer, text: `{"ok":true}` or `{"error": code, "message": text}` and close.
   Codes: `bad_request`, `port_not_allowed`, `host_invalid`, `host_denied`,
   `address_blocked`, `dns_failed`, `connect_failed`, `connect_timeout`,
   `limit_connections`, `limit_bytes`.
3. After ok: binary messages both ways are raw TCP bytes. Backpressure in
   both directions (a full socket pauses the other side). A text message from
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
  465/587, password or OAuth refresh token, signature, whether the provider
  files sent mail itself), settings with personal data (senders whose images
  load, "KI-Hinweis nicht mehr zeigen", open = read, undo seconds,
  notifications) and the recent recipients. Settings without personal data
  that must work while locked (auto-lock, conversations) are kept per person
  in `localStorage` (`lib/mail-app/prefs.ts`).
- **Runtime** (`components/mail/runtime.ts`): one IMAP connection per account
  (commands serialized per account, reconnect once on a lost connection),
  the encrypted device cache (`lib/mail/cache.ts`, keys derived from the vault
  key with HKDF), SEARCH ALL + the newest 50 per page, snippets from the
  first 600 bytes of the first text part, IDLE in the folder shown (else the
  inbox; STATUS of the inbox every two minutes), sending through the undo
  queue (`lib/mail-app/send-queue.ts`), a copy appended to Sent unless the
  provider files it, drafts appended to Drafts while writing. Locking clears
  the key, contents, tokens and connections; the mails waiting in their undo
  time go out first.
- **Reading:** HTML through `sanitizeMailHtml` and then in an iframe with
  `sandbox="allow-popups allow-popups-to-escape-sandbox"` (no scripts, no same
  origin) and its own CSP (`default-src 'none'; img-src data: blob:` plus
  `https:` only after "Bilder laden"); embedded `cid:` pictures become data
  URLs (an opaque origin cannot read the page's blob URLs).
- **Flowplan links:** "Als Aufgabe" (`task.add`, title only), "Als Seite"
  (`page.import` Markdown: sender, date, quoted text), "Zu Datensatz" (that
  page, then `page.toRecord`), "In Seite verlinken" (a Markdown link to the
  mail's address, copied). Only on a click, each dialog says what is stored.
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
