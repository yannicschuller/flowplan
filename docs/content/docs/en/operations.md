---
keywords: operations, healthcheck, warnings, thresholds, troubleshooting, logs, desktop apps, prometheus
---

# Operations and troubleshooting

Health check, metrics, the storage overview and the most common causes when something does not run.

**More on this topic:** [Monitoring and maintenance](/monitoring) · [Troubleshooting in operation](/troubleshooting) · [Security and attack detection](/security-monitoring) · [High availability](/en/high-availability)

## Health check

`GET /api/health` answers without sign-in with `200`, or with `503` when there are problems, and tells nothing about the instance:

```json
{"service":"flowplan","status":"ok"}
```

With `503` it says `"status":"error"`. Docker/Podman health checks, Kubernetes probes, Coolify, Gatus and uptime monitors only need the status code; the desktop and mobile apps recognise a Flowplan instance by `"service":"flowplan"`.

The details come only with the token from `FLOWPLAN_METRICS_TOKEN` (`Authorization: Bearer <token>`, as for `/api/metrics`) or for signed-in instance administrators:

- `checks.database`: database reachable and writable,
- `checks.storage`: upload directory writable,
- `searchBacklog`: search index backlog,
- `failedPushDeliveries`: failed push deliveries,
- `objectStorage`: with S3 `pending` (files still to upload) and `retrying`, otherwise `"off"`,
- `uptimeSeconds`: the server's uptime.
- `version`, `commit`, `builtAt`: which version from which commit runs here (empty when the image doesn't carry them) – for example to check whether a deployment is current.

```sh
curl -H "Authorization: Bearer $FLOWPLAN_METRICS_TOKEN" https://flowplan.example.com/api/health
```

Personal API tokens do not unlock the details.

For Kubernetes and load balancers there are also `/api/health/live` (the process answers) and `/api/health/ready` (database and, in a cluster, Redis and the bucket reachable; `503` while shutting down), see [Cluster mode](/cluster#health-readiness-and-shutdown).

### Querying server errors {since=0.18.0}

With `FLOWPLAN_METRICS_TOKEN`, `/api/server-errors` delivers the collected server errors and the errors from external services as JSON, for a monitoring tool outside Flowplan. Read-only:

```bash
curl -H "Authorization: Bearer $FLOWPLAN_METRICS_TOKEN" "https://flowplan.example.com/api/server-errors?hours=24"
```

- `hours`: whole hours from 1 to 336 (14 days), 24 if left out.
- `errors`: per kind of error the route, command, error name, message, status, count, first, last and the top places in the code.
- `upstream`: per external service the place, service, status, message, count, first and last. `host` is there only for well-known public services, otherwise `null`: it could be somebody's own server.

Each list has at most 100 entries, newest first. `count` covers the chosen range, `first` and `last` are overall. People, workspaces and request IDs are not included; in the messages, Flowplan replaces quoted texts, file names, addresses and numbers with placeholders.

## Server warnings {since=0.16.1}

Flowplan tells all administrators before the server gets into trouble. It checks every minute; the warnings are on after the update. These are the default thresholds:

| Trigger | Warning | Critical |
| --- | --- | --- |
| Memory | above 90 % of the limit for 5 minutes, or up by half within 30 minutes and above 70 % | above 95 % for 5 minutes |
| Disk space | less than 10 % or 2 GB free, or full within 24 hours at the current pace | less than 5 % free, or full within 6 hours |
| CPU | above 90 % for 15 minutes | – |
| Server errors | at least 20 within 10 minutes and more than 5 % of requests | – |
| Queues | nothing gets through for 30 minutes in e-mail, push, webhooks or AI fields | – |
| Services | – | S3 storage or database not reachable for 3 minutes |

**When a message comes:** one at the start, one more only when it becomes critical, a reminder after 24 hours if it still lasts, and a short all-clear at the end. The all-clear waits until the values have been well below the threshold for a while. Every message holds numbers only and for S3 the reason (such as no answer within 3 seconds, or HTTP 503), says what you can do and leads to [monitoring](/monitoring); in a cluster it names the instance. The exact S3 error is in the log, for shorter disruptions too. {since=0.17.1}

**Where:** inbox and push for every warning, e-mail only for critical ones, plus connected chat apps. Each administrator changes this for themselves under **Settings → Notifications** in the rows **Server warnings** and **Critical server warnings**. The [webhook](/monitoring#alerts-by-webhook) gets them as `ops.server_warning`.

**Settings:** under **Settings → Instance → Monitoring → Operations → Server warnings** you switch off each trigger on its own and change its thresholds; what is going on right now is shown there too. Changes are recorded in the activity log.

How it measures:

- **Memory:** against the container's limit, without one against the whole server. File cache that the system gives back when needed does not count. The first 10 minutes after a start do not count.
- **Disk space:** the disk of the data folder. The pace comes from the last three hours and has to show in most of their half hours – a single large upload triggers nothing.
- **CPU:** what Flowplan uses of its limit, not other programs on the server. Without a limit all cores count: a single process hardly ever fills a server with many cores.
- **Server errors:** counted by the [statistics](/monitoring#statistics). While they are off, this warning does not exist.
- **Queues:** a long queue that moves is not stuck. A single webhook receiver that does not answer triggers nothing, two do. AI fields waiting for a new quota do not count.
- **When measurements are missing**, no warning starts or ends. After an hour without any, for example because an instance left the cluster, it lapses without an all-clear.

> [!WARNING]
> **When the database is away**, Flowplan can store nothing and deliver no notification. What remains is the server log and the webhook whose address Flowplan has kept in memory – in a cluster every instance reports for itself. As soon as the database answers again, the inbox says how long it was away. If Flowplan restarts during the outage, it does not know the address and stays silent. A server that is off cannot report at all, so also check [`/api/health`](#health-check) from outside.

## Check after the first start

- `/api/health` returns `200`.
- Signing in works and lands back in Flowplan.
- The first account (with SSO: a member of the admin group) sees the **Instance** part of Settings.
- Upload a file, restart the container, open the file again – then the volume is mounted correctly.
- With S3: `objectStorage.pending` drops to `0`; the bucket contains `flowplan/uploads/` and `flowplan/db/`; the log shows lines from `litestream` on start.

## Workflows

[Workflows](/workflows) run in the server process. A restart loses nothing: running steps without a valid lease return to the queue after two minutes at most, waiting runs (waits, approvals) continue at their time, schedules make up for the last missed slot once. Under **Settings → Instance → Limits & retention → Workflows**, monitoring shows waiting steps, the oldest step due, undistributed events and the failure rate. Runs are deleted after 30 days (`FLOWPLAN_WORKFLOW_RUN_DAYS`), waiting ones never.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Sign-in ends with an error about the redirect URI | The URI at the provider ≠ `APP_URL` + `/api/auth/callback`. |
| "Invalid request origin" when saving | `APP_URL` differs from the address in use. |
| No **Instance** in Settings | With SSO the group is missing in the token: check `OIDC_SCOPES`, `OIDC_GROUPS_CLAIM`, `OIDC_ADMIN_GROUP` and sign in again. For e-mail accounts an administrator grants the right under **Users**. |
| Everything is empty after a restart | The volume is not mounted on `/app/data`. |
| `SQLITE_READONLY`, `EACCES` or `unable to open database file` in the log, nothing appears in the data folder | The mounted host folder does not belong to the user Flowplan runs as (usually started with `user:`): set `PUID`/`PGID` instead of `user:` (Flowplan then takes over the folder itself), run Flowplan as the owner with `user: "UID:GID"`, `sudo chown -R 1000:1000 /path/to/flowplan-data`, or use a named Docker volume ([Volume permissions](/coolify-and-proxy#volume-permissions)). Newer images say so at start and stop. |
| Container "degraded" in Coolify | The health check port is empty (= 80); enter `3000`. |
| 404 through the front proxy | No route at the inner proxy: set the host header, turn off TLS to the target, the container must be healthy. |
| `objectStorage.retrying: true` | The bucket is unreachable or the keys are wrong. Uploads are retried with growing intervals, nothing gets lost locally. Check the endpoint from the container (typos, service only bound to an internal IP). |
| The container does not start, the log shows `litestream` | Endpoint, bucket or keys for the database backup are wrong; to narrow it down use `FLOWPLAN_LITESTREAM=off`. |
| Push does not arrive | `WEB_PUSH_SUBJECT` is missing, the keys have changed or outgoing HTTPS is blocked. |
| High CPU load after uploads | Text recognition of scanned PDFs; if needed `FLOWPLAN_OCR=0`. |
| Other people's changes or live cursors arrive late | The proxy buffers server-sent events (`/api/documents/live`, `/api/live`, `/api/whiteboards/…/cursors`); turn buffering off. Without the channel, Flowplan keeps syncing every few seconds. |

## Desktop apps

The desktop app for macOS, Windows and Linux is a slim window around a Flowplan instance. All data stays on the server; new Flowplan features arrive with the server and need no app update. The app has its own repository: [flowplan-desktop](https://github.com/yannicschuller/flowplan-desktop).

**Offline use:** works in the desktop app as in the browser, including the AppImage on Linux. Turn it on in the app itself under **Settings → Offline & devices**, because the app, the browser and the installed web app store separately. Without a connection the app opens the copy from the instance's service worker, also when another page of the instance fails to load; the app's own offline page only appears without a copy. If the option is missing, the address is not HTTPS with a valid certificate (the service worker needs a secure connection; `http://localhost` works for tests). See [Work without a connection](/offline-and-apps#turn-on-offline-use).

### Download

[flowplan.org/download](https://flowplan.org/download) detects the system and downloads the latest version; every file is listed below. The same files are in the [latest release](https://github.com/yannicschuller/flowplan-desktop/releases/latest):

| System | File | Architecture |
| --- | --- | --- |
| macOS 12 or newer | `Flowplan-<version>-mac-<arch>.dmg` | `arm64` for Apple silicon, `x64` for Intel |
| Windows 10 or newer | `Flowplan-<version>-windows-<arch>-setup.exe`, the `.zip` without installing | x64 and ARM |
| Linux | `Flowplan-<version>-linux-<arch>.AppImage`, or the `.tar.gz` | x64 and ARM |

On first start the app always asks for the instance's address, suggesting `https://app.flowplan.org` (HTTPS, `http://localhost` for local tests); more instances are added as profiles (see below). For managed installations `--server=<URL>` or the environment variable `FLOWPLAN_SERVER` suggests their own address instead – the first start still asks to confirm it. The app checks that Flowplan really runs there (`/api/health` answers with `"service": "flowplan"`) and refuses addresses that redirect to another site.

**Signing in with passkeys and SSO:** passkeys, and providers that ask for one, only work in a real browser. The app therefore opens the sign-in in the default browser: it creates a random secret, opens `/api/auth/desktop` with its hash, after signing in you confirm **Sign in to the app**, and the browser hands a one-time code back to the app via `flowplan://sign-in`. The code is valid for one minute, once, and only together with the secret that never leaves the app. If the browser asks whether it may open Flowplan, that is this step.

From version 1.0.6 the Mac app is signed with a Developer ID and notarized by Apple; macOS opens it without asking. Only versions up to 1.0.5 were unsigned: there macOS blocks the first launch (from macOS 15 allow it under **System Settings → Privacy & Security → Open Anyway**, up to macOS 14 right-click → **Open**; if macOS says "damaged", `xattr -dr com.apple.quarantine /Applications/Flowplan.app` helps). Self-built apps without a certificate behave the same, see [flowplan-desktop → Signing](https://github.com/yannicschuller/flowplan-desktop#signing). Windows shows SmartScreen (**More info → Run anyway**), and an AppImage has to be made executable first (`chmod +x`).

### Profiles

The desktop app can keep several instances as profiles (how to use them: [Several instances](/desktop-app#several-instances-profiles)). Under the hood:

- Every profile has its own Electron session (`persist:profile-<id>`): cookies, service worker, offline copy, IndexedDB and cache are separate, also for two profiles on the same instance. Permissions (notifications, microphone) go only to the active profile's instance, and a sign-in started in the browser is dropped on a switch.
- The profiles live in `config.json` in the app's user data folder (`profiles`, `activeProfile`). An address from version 1.0.4 or older becomes the first profile automatically on first start and keeps its session; `server` still mirrors the active profile, so an older version finds an address after a downgrade.
- `--profile=<id or name>` starts the app with a saved profile or switches a running app to it, for example from a Linux launcher. New addresses are not accepted this way; only `--server=<URL>` or `FLOWPLAN_SERVER` suggest one on first start, as before.
- Removing a profile signs it out of the instance and empties its session on this computer.

### Updates

The app checks for a newer release 15 seconds after starting, then every six hours and via **Nach Updates suchen …** in the menu:

| Installed as | What happens |
| --- | --- |
| Windows installer | Downloads in the background, with its progress in a small notice in the window and on the taskbar button; then the notice, the menu and the notification area offer **Restart**, otherwise it installs when the app quits. |
| Linux AppImage | The same – the AppImage replaces itself. |
| macOS (1.0.6 and later, signed) | The same. |
| macOS up to 1.0.5 (unsigned), Windows ZIP, Linux `.tar.gz` | A notice in the window names the new version and leads to the download page (up to 1.0.8 this was a dialog). macOS only lets signed apps replace themselves – so from 1.0.5 or older download 1.0.6 once; after that the app updates itself. |

From the version after 1.0.8 no dialog interrupts any more: the answer to **Check for Updates…** also appears as a notice in the window. Without a connection the check stays quiet and tries again later. `FLOWPLAN_UPDATE_URL` on the computer running the app makes it fetch updates from another source – a folder with the same files (`latest*.yml` and the installers), for example a mirror inside a company network. Not to be confused with the server's variable of the same name, which points the instance's release check at a mirror (see [Configuration](/configuration#operations)). A mirror can include release notes in the releaseNotes field of its latest*.yml (Markdown or HTML); the app shows them under **What's new?** as plain text.

### Settings, links and launch at login

- The app's settings (notification area icon, open at login, the quick capture shortcut, the spell checker's languages) are in `config.json` under `settings`, the pages in windows of their own per profile under `pageWindows`. The app checks both when reading; anything unknown is dropped.
- `flowplan://open?instance=<address>&page=<id>` opens a page (see [flowplan-desktop → Links](https://github.com/yannicschuller/flowplan-desktop#links-to-pages-flowplan)). An instance without a profile is only added after asking and the same check as on setup. On Linux this needs the registered desktop file, like the sign-in through the browser.
- **Open at login** registers a login item on macOS and Windows; on Linux the app writes `~/.config/autostart/flowplan.desktop` (or under `$XDG_CONFIG_HOME`).
- Quick capture and dropped files go to the profile's own instance with its sign-in, through the same endpoints as the web app (`capture.record`, `/api/upload`, the Markdown import, `/api/import/source`); nothing is set up on the server for it.

### Signing and new versions

New versions are made in the flowplan-desktop repository via **Actions → Release → Run workflow**: the version goes up, the apps are built and attached for all three systems, and the release is published only once everything is there. Installed apps find it within six hours.

The apps are signed as soon as the secrets `CSC_LINK`/`CSC_KEY_PASSWORD` (macOS, plus `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` for notarization) or `WIN_CSC_LINK`/`WIN_CSC_KEY_PASSWORD` (Windows) are set there; a signed Mac app then updates itself like on Windows. To build yourself: in the repository run `npm run dist:mac`, `dist:win` or `dist:linux`.
