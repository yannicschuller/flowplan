---
keywords: environment variables, env, configuration, app_url, docker
---

# Configuration

All environment variables at a glance. Many values can also be set in the interface under **Settings → Instance** (see [In the interface](#in-the-interface)); values set there take precedence.

**More on this topic:** [Configuration: storage, database and security](/configuration-storage) · [Configuration: e-mail, integrations and workflows](/configuration-integrations) · [Configuration: AI, voice notes and push](/configuration-ai-push)

The variables for calls – STUN, TURN and the media server – are under [Media server](/media-server#variables). {since=0.14.0}

## Required

| Variable | Example | Meaning |
| --- | --- | --- |
| `APP_URL` | `https://flowplan.example.com` | The public address exactly as it appears in the browser – scheme, host, port if any, without a trailing slash. The basis for sign-in redirects, cookies, passkeys, links in e-mails and push notifications and the origin check. |

## Sign-in

| Variable | Default | Meaning |
| --- | --- | --- |
| `FLOWPLAN_LOCAL_LOGIN` | on | `false` turns off e-mail, password and passkeys; then only single sign-on remains. |
| `FLOWPLAN_SETUP_TOKEN` | *empty* (Helm: generated) | Recommended for instances reachable from the internet: the first account and the restore on the setup screen only work via `/register?setup=<token>`. No effect afterwards. If it is missing and `APP_URL` is not a local address, Flowplan warns at start in the log and on the setup screen. Placeholders like `change-me` count as unset, with the same warning; a token shorter than 16 characters still protects the setup, but Flowplan warns that it is easy to guess. {since=0.16.0} See [Sign-in](/en/sign-in#e-mail-and-password). |
| `OIDC_ISSUER` | *empty* | The login provider for single sign-on. Without it there are only e-mail, password and passkeys. |
| `OIDC_CLIENT_ID` | – | Client ID. |
| `OIDC_CLIENT_SECRET` | – | Client secret. Never put it into the image or into Git. Empty: a public client, PKCE only. |
| `OIDC_LINKED_SSO_ONLY` | off | `true`: accounts connected to SSO sign in through SSO only. A password or passkey sign-in is refused with a note; passkeys and the authenticator app stay for confirming important steps. See [Connect an existing account to SSO](/en/sso-oidc#connect-an-existing-account-to-sso). |
| `OIDC_NEW_ACCOUNTS` | on | `false`: SSO sign-in creates no new accounts – only existing, connected or SCIM-provisioned accounts sign in. At a first SSO sign-in with a known address, "Create a separate account instead" is then not offered. |
| `SESSION_HOURS` | `8` | Browser session without "Stay signed in": ends this many hours after signing in (1–24). Also under **Settings → Instance → Sign-in & SSO → Sessions**; a value saved there takes precedence (for every `SESSION_*` except `SESSION_MAX_DAYS` and `SESSION_GROUPS_HOURS`). |
| `SESSION_REMEMBER` | off | `true` offers **Stay signed in** in the browser when signing in – see [Sign-in](/sessions). The apps stay signed in regardless. |
| `SESSION_IDLE_HOURS` | `168` | With "stay signed in" in the browser: the session ends this many hours after it was last used (1–8760). |
| `SESSION_APP_REMEMBER` | on | The desktop and mobile apps stay signed in while they (or their widgets) are used – for sign-ins the app proves (hand-off through the browser, or password with the app's device key; see [Sign-in](/sessions)). `false`: their sessions end like a browser session without "Stay signed in". |
| `SESSION_APP_DAYS` | `90` | An app's session ends after this many days without use (1–365). |
| `SESSION_MAX_DAYS` | `30` / `365` | Sessions that stay signed in end at the latest this many days after signing in (1–365; default 30 in the browser, 365 in the apps; never shorter than the time without use) – with SSO just as with password and passkey. |
| `SESSION_GROUPS_HOURS` | *empty* | Only when set: SSO sessions with "stay signed in" end after this many hours already, so group changes at the provider take effect with the new sign-in. Without it they follow through SCIM, the LDAP sync or the next sign-in. |
| `LDAP_URL` | *empty* | Sign-in with an LDAP directory (`ldap://` or `ldaps://`) – see [Sign-in with LDAP](/scim-and-ldap#sign-in-with-ldap). |
| `LDAP_BIND_DN` / `LDAP_BIND_PASSWORD` | *empty* | Search account for LDAP; without it, anonymous search. |
| `LDAP_BASE_DN` | – | Where LDAP accounts are searched. |
| `LDAP_USER_FILTER` | `(\|(uid={user})(mail={user}))` | Search filter; `{user}` is the escaped sign-in name. |
| `LDAP_GROUP_ATTRIBUTE` | `memberOf` | Groups for SSO mappings and the admin group, synced hourly. |
| `LDAP_TLS_CA` | *empty* | CA for `ldaps://`/StartTLS (path or PEM). |
| `LDAP_STARTTLS` | `false` | `ldap://` with StartTLS. |
| `LDAP_TIMEOUT_MS` | `8000` | Time limit per LDAP operation. |
| `LDAP_CONTACTS_BASE_DN` | `LDAP_BASE_DN` | Base for [contacts from LDAP](/scim-and-ldap#contacts-from-ldap); the OU tree starts here. |
| `LDAP_CONTACTS_FILTER` | people without computers | Which entries count as contacts. |
| `LDAP_CONTACTS_SYNC_MINUTES` | `60` | Sync of contacts from the directory (15–1440 minutes). |
| `LDAP_CONTACTS_ATTRIBUTES` | – | More LDAP attributes contacts databases may map (separated by commas or spaces), on top of those of the default mapping. |
| `LDAP_CONTACTS` | on | `off` turns contacts from LDAP off. |

The other OIDC variables and everything about passwords and passkeys are described under [Sign-in](/sign-in).

## Operations

| Variable | Default | Meaning |
| --- | --- | --- |
| `FLOWPLAN_DATA_DIR` | `/app/data` in the image, `./data` otherwise | Data directory for SQLite, uploads, push keys and text recognition data. |
| `PUID` / `PGID` | `1000` / same as `PUID` | Only in the image, without `user:` (as with linuxserver.io): at start Flowplan gives the data folder to this user and group and runs as them, never as root; `0` is refused. With `user: "UID:GID"` Flowplan runs as that user directly instead – see [Volume permissions](/coolify-and-proxy#volume-permissions). |
| `FLOWPLAN_WORKSPACE_QUOTA_MB` | unlimited | Default storage quota per workspace in MB (`0` = unlimited). |
| `FLOWPLAN_IMPORT_MAX_MB` | *empty* | Largest file for [imports from AFFiNE](/migrate-affine) and other tools in MB, for everyone. Without it the **largest upload** applies (Settings → Instance → Limits & retention, or the person's own limit), at least 100 MB and at most 1024 MB. Only the AFFiNE workspace file (`.affine`) and Obsidian and Confluence ZIPs may exceed 100 MB {since=0.12.3} (unpacked at most 2 GB or twice the ZIP file); other ZIP exports stay at 100 MB. A proxy in front must let such large requests through. |
| `FLOWPLAN_SLACK_IMPORT_MAX_MB` | `500` | Largest file for the [Slack import](/chat#importing-from-slack) in MB (at most 20480). {since=0.14.0} |
| `FLOWPLAN_REQUEST_TIMEOUT` | `21600` | Seconds within which a request must have arrived completely – uploads of several gigabytes take longer than the 5 minutes Node.js otherwise allows. `0` = no limit. Image only (`docker/entrypoint.sh`). Slow headers stay limited to 60 seconds. {since=0.11.3} |
| `FLOWPLAN_MAX_DOCUMENT_MB` | `16` | Largest size of a collaboratively edited document (page or record document) in MB. Changes that would make a document grow beyond it are refused ("The document is too large …"); split larger content across several pages. Keeps every edit of a huge document from slowing the server down. |
| `FLOWPLAN_IMPORT_MAX_DOCS` | `10000` | Largest number of pages per [import](/migrate) from AFFiNE, Confluence, Evernote, Google Docs, Obsidian and Notion/Markdown: documents, folders, databases, whiteboards and collections; when importing as a new database, the number of records. Above it the preview shows the count and the import is refused (the message names the variable). Documents are converted one at a time; a higher value costs time, hardly memory. |
| `FLOWPLAN_IMPORT_MAX_FILES` | `20000` | Largest number of files (images, attachments) per import from an AFFiNE workspace or snapshot; further ones are left out, the preview names their number and the variable. ZIP exports may have as many entries as pages and files together (at least 12,000). |
| `FLOWPLAN_IMPORT_ALLOW_PRIVATE` | off | `true` lets the [import from BookStack](/migrate-office#from-bookstack) reach internal addresses (local network, VPN, such as `http://192.168.1.20`) and `http://` – for a BookStack in your own network. Without the variable, the import only takes public HTTPS addresses. {since=0.10.0} |
| `FLOWPLAN_SNAPSHOT_RETENTION_DAYS` | `180` | How long automatic versions are kept, in days (`0` = forever). |
| `FLOWPLAN_OCR` | on | `0` turns off text recognition for scanned PDFs and images. |
| `FLOWPLAN_OCR_LANGS` | `deu,eng` | Languages of the text recognition, e.g. `fra,eng`; the first is the main language. `deu`, `eng`, `fra`, `chi_sim` (Chinese, Simplified, e.g. `chi_sim,eng`) and `kor` (Korean, e.g. `kor,eng` {since=0.17.1}) are bundled. Each extra language costs memory and time per page; Chinese the most (about 100 MB more memory, roughly one and a half times as long per page). |
| `FLOWPLAN_FILE_TEXT_IDLE_MS` | `30000` | {since=0.14.2} Text recognition and PDF text run in a process of their own, which ends after this many milliseconds without work and frees its memory. |
| `FLOWPLAN_WORKERS` | cores − 1, at least `1` | Worker threads for long computing work: exports (Markdown/ZIP, PDF, Word, EPUB, Jira, Confluence) and the reading of imports run there, so the server keeps answering every other request meanwhile. Default: as many threads as the container may use cores, minus one (at least one). A thread only starts when it is needed, ends after a minute without work and, while it runs, takes about 200–400 MB of memory and, with [PostgreSQL](/en/postgresql), up to two database connections. When more than 16 jobs per thread are waiting, the server answers 503 ("busy"). `0` switches the threads off: everything runs in the main process as before. {since=0.11.0} |
| `FLOWPLAN_PROCESSES` | `1` | {since=0.11.1} Several server processes behind the same port, so one container uses more than one core for requests: a number from `2` to `16`, or `auto` (the cores the container may use, at most 8). Process 1 runs the background jobs; `FLOWPLAN_WORKERS` then counts for the whole container. Each further process needs about 300–450 MB of memory. See [Several processes](/en/sizing#several-processes-on-one-host). |
| `FLOWPLAN_PROCESS_BALANCE` | *empty* | {since=0.11.1} How requests are spread over the processes: empty takes turns, `os` leaves it to the operating system. Both measured about the same. |
| `FLOWPLAN_MAIL_FETCH` | allowed | {since=0.18.0} `off` forbids people to let the server [check their mail accounts](/mail-privacy#new-mail-checked-by-the-server) (default: each person decides per account) and deletes the sign-ins stored for it. |
| `FLOWPLAN_METRICS` | on | `off` switches off the usage statistics of the [monitoring](/monitoring#statistics): requests, errors and response times per minute, active people per hour, storage history and AI tokens. Only numbers are collected – no IP addresses, paths or names; minutes are kept 48 hours, hours 35 days, days 400 days. With `off` nothing is collected, and the switch **Collect usage statistics** under **Settings → Instance → Monitoring → Statistics** is locked. `/api/metrics` does not depend on it. |
| `FLOWPLAN_LOG_FILE` | on | `off`: no server log in `/app/data/logs/` (Flowplan's and Litestream's output, redacted, about 2,000 lines each). [Restarts](/monitoring#restarts) are then listed without log lines; when and why stays. {since=0.10.0} |
| `FLOWPLAN_METRICS_TOKEN` | *empty* | At least 16 characters; enables `/api/metrics` in Prometheus format. Sent as `Authorization: Bearer …`, it also unlocks the details of `/api/health` (see [Health check](/operations#health-check)). It also opens `/api/server-errors` with the collected server errors (see [Querying server errors](/operations#querying-server-errors)). {since=0.18.0} |
| `FLOWPLAN_PUBLIC_API_DOCS` | `false` | `true` makes `/api/openapi.json` and `/api/docs` readable without signing in; visitors only see the major version (`0.x`) there. Otherwise only for signed-in people and API tokens. |
| `FLOWPLAN_UPDATE_CHECK` | on | `off` (or `false`) turns off the check for new versions – for instances without internet and for those their operator updates automatically (such as a hosted instance). Otherwise the server {since=0.12.4} asks GitHub for the latest release at most once a day, without any details of the instance (no version, address, id or cookies), and shows the instance's admins a notice in the settings ([Updates](/updates#the-notice-in-the-administration)). The answer is kept for a day, across restarts and for all servers of a cluster; when GitHub cannot be reached, it stays silent. A beta (`:beta`) only hears of stable versions newer than the one it was built on. The variable wins over the switch **Check for new versions** under **Settings → Instance → Name & version**. |
| `FLOWPLAN_MARKETPLACE_URL` | `https://marketplace.flowplan.org` | Address of the Flowplan Marketplace (default `https://marketplace.flowplan.org`); `off` switches it off. Only the browser exchanges templates with it; the instance itself only asks there for [new versions of Flowlets](/marketplace#flowlets), and only when you want it to. See [Marketplace](/marketplace). |
| `FLOWPLAN_MARKETPLACE_KEYS` {since=0.16.0} | `MCowBQYDK2VwAyEA…` | Public keys the marketplace signs [Flowlets](/marketplace#flowlets) with: Ed25519, SPKI DER as base64, several separated by commas. Replaces the built-in list. Without a matching key the instance takes no Flowlets from the marketplace. |
| `FLOWPLAN_UPDATE_URL` | GitHub API | Another address for the latest release (same format as `api.github.com/repos/yannicschuller/flowplan/releases/latest`), such as an internal mirror. Not to be confused with the [desktop app's](/desktop-app) variable of the same name, which names the app's update source on the computer running it. |
| `FLOWPLAN_TRUSTED_PROXIES` | `1` | Number of proxies in front of Flowplan (Traefik alone: `1`, Pangolin in front of Traefik: `2`, `0` = trust no header). Decides which entry in `X-Forwarded-For` is the real address – for limiting sign-in attempts, demo starts and anonymous form answers. Entries made up by the browser are ignored this way. When no address arrives at all (the proxy does not set the header), only the limits per account and per link apply, and the log shows a note once. Likewise when the chosen address is an internal one (such as `172.22.0.5` of a Docker network) with a public one before it: there are more proxies than set, sign-ins show the proxy's network and everybody shares one limit. {since=0.12.1} |
| `FLOWPLAN_SECURITY_LOG` | `on` | Security events as a JSON line on stdout: `on` (with address, for fail2ban/CrowdSec), `anonymous`, `off` ([Security](/en/security-monitoring#security)). |
| `FLOWPLAN_SECURITY_RETENTION_DAYS` | `90` | How long security events stay in the database (at least 7). |
| `FLOWPLAN_COUNTRY_HEADER` | *empty* | The proxy's header with the country of the request (e.g. `CF-IPCountry`); turns on the rule "two countries in a short time". |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | *empty* | OTLP collector (HTTP); security events go there as OpenTelemetry logs. With `OTEL_EXPORTER_OTLP_HEADERS` and `OTEL_SERVICE_NAME`. |
| `FLOWPLAN_ANONYMOUS_UPLOAD_MB` | `1024` | How many MB visitors without an account may upload per day on the whole instance – through anonymous forms, editing links and [links to collect files](/folders#collect-files) (`0` = unlimited). Each form or editing link additionally gets 200 MB per day, independent of the workspace's storage quota. |

The Typst preview loads its compiler and fonts (WebAssembly, about 11 MB compressed) on first use from `/typst/…` of your own server; nothing is fetched from a CDN.

## Do not set

The image sets `NODE_ENV`, `PORT`, `HOSTNAME` and `NEXT_TELEMETRY_DISABLED` itself, and `FLOWPLAN_DROP_ROOT=1` (Flowplan's tools in the container give up root and run as `PUID:PGID`). The container's start sets `FLOWPLAN_LITESTREAM_SSE_C` when `LITESTREAM_SSE_C_KEY` is set; **Settings → Instance → Storage & backup** uses it to show whether the Litestream copy is encrypted. `FLOWPLAN_DIST_DIR` is only meant for parallel development servers, `OIDC_ALLOW_LOCAL_HTTP` only for tests with a provider on `http://localhost`, `FLOWPLAN_GIT_ALLOW_HTTP` only for tests of the Git export with an `http://` server (no effect in production). `FLOWPLAN_E2E_BUILD` and `FLOWPLAN_E2E_DEMO` are only for the browser tests' own build (the demo sign-in in a production build); a published image doesn't contain that switch, and the variables have no effect there. {since=0.10.0} The same goes for `FLOWPLAN_E2E_MAIL_RELAY`: in that build it sends a made-up `.test` mail server of the browser tests to a local test server. {since=0.16.0} Version and commit (`FLOWPLAN_VERSION`, `GIT_COMMIT`, `SOURCE_COMMIT`) come from the build; `FLOWPLAN_VERSION` in `.env` only picks the image tag in `compose.yaml`.

## In the interface

Under **Settings → Instance**, admins set (see [Administering the instance](/administration)):

- **Instance**: the instance name and whether the instance offers a public **demo** (running and total started demos are shown under **Settings → Instance → Monitoring → Instance in numbers**),
- **Sign-in & SSO**: whether anyone may sign up with e-mail and password, whether everyone may create workspaces of their own, after how many days without sign-in accounts are blocked, required two-factor sign-in,
- **Limits & retention**: the default storage quota, storage and owned workspaces per person, the maximum upload size, how long versions are kept,
- **Storage & backup**: the daily or hourly database backup and how many copies are kept,
- **Maintenance & notices**: a notice banner for everyone and the maintenance notice,
- **Extensions & domains**: **Custom domains for publications** (off), **Block extensions from any HTTPS address** (off) and **Allow Google embeds** (on) – see [Coolify and reverse proxies](/coolify-and-proxy#custom-domains-for-publications) and [Block extensions](/plugins); **Nextcloud servers** (empty) for [Nextcloud embeds](/media-and-files#nextcloud-embeds), one HTTPS address per line {since=0.16.0},
- **Monitoring → Statistics**: whether usage statistics are collected (locked with `FLOWPLAN_METRICS=off`).

Empty fields fall back to the environment variables.
