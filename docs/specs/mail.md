# Mail client – server side

Status: part 1 (server) implemented. Code: `modules/mail/mail-client-config.ts`
(switch, policy, bootstrap), `modules/mail/mail-relay.ts` + `modules/mail/mail-relay-install.ts`
(the relay), `modules/instance/mail-relay-filter.ts` (where it may connect),
`modules/mail/mail-vault.ts` (vault cryptography, shared with the browser),
`modules/mail/mail-vault-server.ts` + `app/api/mail/vault/handler.ts` (vault storage),
`modules/settings/ui/admin/mail-client.tsx` (administration). Tests:
`tests/mail-relay-filter.test.ts`, `tests/mail-relay.test.ts`,
`tests/mail-vault.test.ts`. The browser's TLS, IMAP, SMTP and MIME code lives
in `modules/mail/` (part 2).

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

Instance settings (`modules/instance/instance-settings.ts`), edited under Administration
→ Name & version → Mail:

| Key | Default | |
| --- | --- | --- |
| `mailClient` | `false` | The switch. `FLOWPLAN_MAIL_CLIENT=off` wins. |
| `mailClientAi` | `false` | "KI für Mail". The AI routes check `requireMailClientAi()`. |
| `mailClientGoogleId` | `""` | Public client id, must end in `.apps.googleusercontent.com` (secrets are refused by shape). |
| `mailClientMicrosoftId` | `""` | Application (client) id, a GUID. |
| `mailRelayConnections` | `4` | Connections at once per person (per process). |
| `mailRelayDailyMb` | `2048` | Bytes per person and UTC day, both directions; 0 = unlimited. |
| `mailRelayDenyHosts` | `[]` | Host names (with subdomains), `*.domain`, IPs, CIDRs. |
| `mailRelayAllowHosts` | `[]` | Same; when not empty, only these. |

Changing `mailClient` or `mailClientAi` writes a security event.

The browser reads `boot.instance.mailClient` (`MailClientBoot`):
`{ relay: "/api/mail/relay", ai, oauth: { google, microsoft }, connections, dailyMb }`;
missing while off, for demo accounts and accounts that still have to set up
two-factor sign-in. Off, the relay refuses the upgrade with 404 and the vault
API answers 404.

Per person: the sidebar tab `mail` (`modules/chat/sidebar-tabs.ts`) is available only
with `available.mail === true` (the browser passes
`!!boot.instance.mailClient`); hiding it is the tab row's menu, stored in
`users.sidebar_tab_layout` like the other tabs.

## Relay

`GET /api/mail/relay` with `Upgrade: websocket` (same origin, ws:// or
wss://). Taken from the Node HTTP server's `upgrade` event before Next.js
(`installMailRelay`, from `instrumentation.ts`); the WebSocket protocol
(RFC 6455) is spoken in `modules/mail/mail-relay.ts` without a dependency – no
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

Where it may connect (`modules/instance/mail-relay-filter.ts`): the server resolves the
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

Format (`modules/mail/mail-vault.ts`, WebCrypto only, run by the tests as well):

- Vault key: 32 random bytes, never leaves the browser unwrapped.
- `passphrase`: PBKDF2-SHA256, 600 000 iterations (the server refuses
  fewer), 16-byte salt → AES-256-GCM; JSON
  `{alg:"PBKDF2-SHA256/AES-256-GCM", v, salt, iterations, iv, ct}` (the shape
  of `modules/auth/e2ee.ts`'s wraps). The passphrase is the person's own, at least 10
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
as `ws(s)://<host>` (for browsers whose `'self'` does not cover WebSockets)
and the OAuth token endpoints of the providers with a client id:
`https://oauth2.googleapis.com`, `https://login.microsoftonline.com`
(`mailClientConnectOrigins`, `proxy.ts`, cached for 10 s).

## Operations

A reverse proxy must pass WebSocket upgrades on `/api/mail/relay`. The relay
logs nothing per connection; errors are answered to the browser only.
