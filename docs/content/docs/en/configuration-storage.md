---
keywords: s3_bucket, database_url, flowplan_encryption_key, imprint, privacy, variables
---

# Configuration: storage, database and security

The environment variables for S3 and database backups, PostgreSQL and cluster, encryption, stored secrets, moving an instance and legal pages.

## S3 and database backup

| Variable | Default | Meaning |
| --- | --- | --- |
| `S3_BUCKET` | *empty* | Turns S3 on. Without this variable everything stays local. |
| `S3_ENDPOINT` | AWS | API address of the storage, e.g. `http://minio:9000`. |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | – | Access keys with read and write access to the bucket. |
| `S3_REGION` | `us-east-1` | Region. Garage requires its own value (often `garage`). |
| `S3_PREFIX` | `flowplan` | Folder in the bucket; files under `<prefix>/uploads/`, the database under `<prefix>/db/`. |
| `S3_LOCAL_CACHE` | *empty* | Keep only part of the files on this server, e.g. `2GB` or `500MB`: above it, the least recently used files confirmed in the bucket are removed locally and fetched again when needed ([details](/storage-and-backups#keep-only-part-of-the-files-locally)). Empty: every file stays local. Ignored without `S3_BUCKET`; never affects the database. {since=0.11.0} |
| `S3_LOCAL_CACHE_MAX_AGE` | *empty* | Remove local copies not used for this long, e.g. `7d` or `24h` (`m`, `h`, `d`, `w`). Works alone or together with `S3_LOCAL_CACHE`, under the same conditions ([details](/storage-and-backups#keep-only-part-of-the-files-locally)). Empty: no time limit. {since=0.17.1} |
| `FLOWPLAN_LITESTREAM` | on | `off`: only mirror files, do not back up the database. |
| `FLOWPLAN_LITESTREAM_LOG_LEVEL` | `info` | How much Litestream logs: `debug`, `info`, `warn` or `error`. `warn` leaves out the routine lines of every compaction and keeps warnings and errors. {since=0.11.0} |
| `FLOWPLAN_LITESTREAM_AUTOHEAL` | on | `off`: only report a [stuck Litestream replica](/restore#repair-the-litestream-state), do not rebuild it by itself on the next restart. {since=0.10.0} |
| `LITESTREAM_SSE_C_KEY` | *empty* | Optional: the storage provider encrypts the Litestream replica (SSE-C, 32 bytes base64, only over https and with providers that support SSE-C). |

Details: [Storage, S3 and backups](/storage-and-backups).

## Database and cluster

Without these variables, Flowplan uses SQLite in one container. They are also listed, with comments, in the [`.env.example`](https://github.com/yannicschuller/flowplan/blob/main/.env.example). Every value with its default and explanation is under [PostgreSQL](/postgresql#variables) and [Cluster mode](/cluster#more-variables).

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | *empty* | `postgres://…` switches to PostgreSQL. Its role should own the database but not be a superuser ([PostgreSQL](/en/postgresql#role-without-superuser-rights)). |
| `FLOWPLAN_PG_SCHEMA`, `FLOWPLAN_PG_POOL`, `FLOWPLAN_PG_*_TIMEOUT` | `public`, `10`, … | Schema, connections per instance and time limits. |
| `FLOWPLAN_PG_PREPARE` | on | `off`: unnamed queries instead of named prepared statements – for PgBouncer in `transaction` mode without `max_prepared_statements`. |
| `DATABASE_SESSION_URL` | `DATABASE_URL` | A direct connection (or a `session`-mode pool) for notifications, the lead in a cluster and `pg_dump`/`pg_restore`, when `DATABASE_URL` points at PgBouncer in `transaction` mode. |
| `FLOWPLAN_BACKUP_FORMAT` | `pg_dump` | `sqlite`: scheduled backups on PostgreSQL in the portable SQLite format. |
| `FLOWPLAN_CLUSTER` | *empty* | `1`: several instances; requires `DATABASE_URL`, `REDIS_URL`, `S3_BUCKET`, `FLOWPLAN_ENCRYPTION_KEY` (or `FLOWPLAN_SECRETS_KEY`) and `WEB_PUSH_PUBLIC_KEY`/`WEB_PUSH_PRIVATE_KEY`. |
| `REDIS_URL` | *empty* | Redis for cluster mode, `redis://…` or `rediss://…`. |
| `FLOWPLAN_READY_REQUIRE` | all | Which checks decide `/api/health/ready`. |

## Encryption

| Variable | Default | Meaning |
| --- | --- | --- |
| `FLOWPLAN_ENCRYPTION_KEY` | *empty* | 32 bytes, base64 (`openssl rand -base64 32`). Encrypts files in the bucket, scheduled backups, Markdown exports and the instance backup. Without a key nothing changes. |
| `FLOWPLAN_ENCRYPTION_KEY_FILE` | *empty* | Instead of the variable: path to a file holding the key (Docker secret). |
| `FLOWPLAN_ENCRYPTION_KEY_PREVIOUS` | *empty* | Earlier keys, comma-separated – only for reading after a key change. |

Details: [Encryption](/storage-encryption#encryption).

## Stored secrets

Flowplan stores AI provider keys, the keys of authenticator apps ([two-factor sign-in](/sign-in#two-factor-sign-in)), the access tokens of the [Git export of spaces](/markdown-git-export#git-export-of-a-space) and the tokens of [chat apps](/notifications#chat-apps) only encrypted (AES-256-GCM, bound to their place). The key for this comes, in this order, from:

| Source | Meaning |
| --- | --- |
| `FLOWPLAN_ENCRYPTION_KEY` | If set, it also encrypts the stored secrets. |
| `FLOWPLAN_SECRETS_KEY` / `FLOWPLAN_SECRETS_KEY_FILE` | A key just for this: 32 bytes, base64 or hex (`openssl rand -base64 32`), or the path to a file (Docker secret). |
| `secrets.key` in the data folder | Without the two variables, Flowplan creates this file itself when first needed (readable only by its owner). |

> [!IMPORTANT]
> The instance backup deliberately leaves out `secrets.key` – it doesn't belong next to the data it protects. Back up the file separately or set the key as a variable. If it is missing after a restore, admins and users enter their AI keys and chat-app tokens again, and for two-factor sign-in recovery codes or a reset by an administrator help.
> The [move tool](/move-instance), by contrast, takes `secrets.key` along, as it moves the whole instance.

## Instance move

| Variable | Default | Meaning |
| --- | --- | --- |
| `FLOWPLAN_MOVE_ALLOW_PRIVATE` | *empty* | On the **new** instance: `true` allows taking over an instance at an internal address (LAN, VPN, `localhost`) and over `http://` – a home server, say. Without it only public HTTPS addresses. Remove it after the move. |

Details: [Moving an instance](/move-instance).

## Legal and interface

| Variable | Default | Meaning |
| --- | --- | --- |
| `IMPRINT_URL` | *empty* | Link to the legal notice, e.g. `https://example.com/imprint`. Shown on the sign-in page, under public pages (shared pages, forms, customer requests, bookings, meeting links, the template gallery) and in the help menu (**?**) at the bottom of the sidebar, on phones in the workspace menu – only when set. |
| `PRIVACY_URL` | *empty* | Link to the privacy policy, in the same places and also only when set. |
| `FLOWPLAN_SOURCE_URL` | Flowplan’s GitHub repository | Address of the source of the code running on this instance (http or https). The AGPL-3.0 requires that whoever runs a **modified** version for others offers them its source (§ 13). When set, **Settings → About Flowplan** and the sign-in page (footer “Source code”) link to this address instead of `github.com/yannicschuller/flowplan`; the commit is then no longer linked to GitHub. |
| `DRAWIO_URL` | empty (shipped draw.io) | Empty: the draw.io that Flowplan ships, under `/drawio/` of your own instance – no external service, offline too {since=0.11.4}. Otherwise the address of another draw.io editor for the `/drawio` block, e.g. your own `jgraph/drawio` container or `https://embed.diagrams.net`. https only (http only for `localhost`); an invalid value turns draw.io off. Viewing never loads draw.io. |
| `FLOWPLAN_DRAWIO_DIR` | `vendor/drawio` in the app folder (image: `/app/vendor/drawio`) | Folder of the draw.io copy Flowplan serves under `/drawio/` when `DRAWIO_URL` is empty – only for builds of your own that keep it elsewhere. {since=0.11.4} |
| `FLOWPLAN_HIDE_SPONSOR` | `false` | `true` hides only the **Support Flowplan ♥** part (link to GitHub Sponsors) under **Settings → About Flowplan**. Licence and source code always stay visible. In the iPhone, iPad and Android apps the link never shows regardless; in browsers and the desktop app it does. |
| `FLOWPLAN_INSTALL_METHOD` | detected | How this instance is installed, for **Copy for bug report** under **Settings → About Flowplan** (admins only, [Troubleshooting](/troubleshooting#what-to-put-in-a-bug-report)) {since=0.12.2}: free text such as `docker-compose`, `coolify`, `kubernetes`, `helm`, `yunohost`, `casaos` or `bare-metal`, at most 40 characters; words that look like a host name, an IP address, a URL or an e-mail address are dropped. Without it Flowplan detects Kubernetes, Docker, Podman or no container. The `compose.yaml` and the Helm chart set `docker-compose` and `helm`. |

## Own address for public pages {since=0.13.0}

| Variable | Default | Meaning |
| --- | --- | --- |
| `PUBLIC_PAGES_URL` | *empty* | Optional: a second address for public pages, e.g. `https://share.example.org` – published pages, links from the **Links** tab, public forms, [booking pages](/appointments) {since=0.17.0} and **Report content**. `APP_URL` stays the address of the app. |
| `APP_ALIASES` | *empty* | Optional: further addresses the whole app is reachable under, separated by commas, e.g. `https://team-a.example.org,https://team-b.example.org` – for [domain profiles](/workspace-appearance#instance-branding). Flowplan accepts changes from there only when they go to exactly that address; passkeys and SSO work only on `APP_URL`, links in e-mails lead to `APP_URL`. {since=0.15.0} |

If someone puts a phishing page on a public page, browsers and filters block the host it is on. With an address of its own for public pages that is this host – not the app your people sign in to. Both addresses reach the same container; Flowplan tells them apart by the host name. Once it is set:

- Every public address is built with it: in the share dialog, the form links and QR codes, link previews and reports.
- On the public address only public paths answer: `/share/…`, `/forms/…`, `/report` and what they need. Its root and every app path (sign-in, settings) redirect to `APP_URL`; the rest of the API answers 404.
- There is no sign-in on the public address: the app's session cookie is neither read nor set there. Only the unlock of password-protected links and the language are kept.
- Old `/share/…` links and `/report` on the app address redirect (308) to the public address. Members-only forms stay on the app address, which has the session; public ones move.
- **Copy to my workspace** leads to the app address; **Study in Flowplan** isn’t offered there, as on a custom domain.
- [Custom domains for publications](/publishing#custom-domain) work as before.

::: steps

1. Update Flowplan to 0.13.0 or later.
2. Point the public domain at the server and add it to the proxy, with the same target as the app (below).
3. Set `PUBLIC_PAGES_URL=https://share.example.org` and restart Flowplan. Leave `APP_URL` as it is.
4. Open an old `/share/…` link on the app address: it should land on the public address.

:::

The proxy has to pass on the original `Host` header (Pangolin, Traefik, Caddy and Coolify do by default; nginx needs `proxy_set_header Host $host;`). Without it Flowplan can't tell the two addresses apart.

**Coolify:** in the application's **Domains** field, enter both addresses separated by a comma, e.g. `https://app.example.org,https://share.example.org`; Coolify requests certificates for both. Then set the variable and redeploy.

**nginx, Caddy, Traefik:** a second server block, site or router for the public domain that forwards to the same container on port 3000, with its own certificate. Caddy: `app.example.org, share.example.org { reverse_proxy flowplan:3000 }`. Traefik: ``Host(`app.example.org`) || Host(`share.example.org`)`` on the same service.

**Pangolin:**

::: steps

1. Under **Resources**, add a second **HTTPS resource** for the public domain, e.g. `share.flowplan.org`.
2. As its target choose the same site and `http://<container>:3000` as the app resource – no match path, no path rewrite.
3. Turn **authentication** off for it and add no access rules: visitors come without an account.
4. DNS: only needed when the domain isn't managed in Pangolin – then point it at the Pangolin server.
5. Don't set a custom host header that would replace the public domain with the app's: Flowplan needs the public domain in `Host`.

:::
