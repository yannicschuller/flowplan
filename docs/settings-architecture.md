# Settings and administration – architecture

Status: one screen since #532. "Einstellungen" holds the personal settings
and – for admins – the instance (formerly the separate "Administration"):
one sidebar, a graphical start page and one page per section. Restyling
the remaining panels onto the building blocks below is ongoing (phase 2).

Code: `modules/settings-kit/settings-sections.ts` (registry data, addresses, old links,
search), `modules/settings/ui/registry.tsx` (icons and components),
`modules/settings/ui/settings.tsx` (the screen: route, sidebar, start page or
section, the instance's summary), `modules/settings/ui/nav.tsx` (the
sidebar), `modules/settings/ui/start.tsx` (the start page),
`modules/settings/ui/previews.tsx` (rings, the page preview, the example
notification, the feature tiles, the storage bar),
`modules/settings/ui/shell.tsx` (detail page, tiles of search results,
route hook), `app/settings-screen.css` (prefix `sv-`),
`modules/settings-kit/ui/settings-ui.tsx` (building blocks), `modules/settings/ui/user/*`
and `modules/settings/ui/admin/*` (one file per section),
`modules/settings/ui/user-context.tsx` / `admin-context.tsx` (shared data),
`modules/admin/admin-summary.ts` + `app/api/admin/summary/handler.ts` (tile facts),
`app/globals.css` ("Settings shell" block). Tests:
`tests/settings-sections.test.ts`, `tests/admin-summary.test.ts`, the browser
specs that open settings (they use the addresses below;
`tests/browser/settings-start.spec.ts` covers the start page, the redirects
and phones), `pnpm run quality` (axe, overflow and JS budget of `#settings`,
`#settings/account`, `#settings/instance`).

## Addresses

| Address | Shows |
|---|---|
| `#settings` | the start page |
| `#settings/<section>` | one personal section, e.g. `#settings/account` |
| `#settings/<section>/<anchor>` | the section, scrolled to the element with id `<anchor>` |
| `#settings/instance` | "Instanz auf einen Blick", a page of its own (admins; the sidebar's "Übersicht" under "Instanz", #832) |
| `#settings/instance/<section>[/<anchor>]` | one section of the instance (area `admin`, admins only), e.g. `#settings/instance/monitoring` |
| `#admin`, `#admin/<section>[/<anchor>…]` | old addresses: replaced in place (no history step) by `#settings/instance…` |

- The registry keeps two areas: `settings` (personal) and `admin` (the
  instance). Ids are unique per area – `ai`, `security` and `extensions`
  exist in both – and the address keeps them apart (`#settings/ai` vs.
  `#settings/instance/ai`). `instance` is reserved: never a personal
  section id. `settingsHash()` and `parseSettingsHash()` are the only
  places that know the address format; `redirectedSettingsHash()` gives the
  new address of an old one (`modules/app-shell/ui/workspace-app.tsx` replaces
  `#admin…` before it picks the screen, the screen corrects old tab ids).
- For non-admins the instance's addresses show the start page (`#settings`).

- The hash is the state: reload, back, forward and links work. A tile is a
  real `<a href>`; opening a section pushes a history entry.
- The back button of a detail page (phones) goes back in the history when the
  section was opened from a tile, otherwise to the landing page.
- **Section ids are permanent** once released – links in docs, e-mails and
  bookmarks use them. Rename the title, never the id.
- Old tab ids are redirected in place (`LEGACY_SECTIONS`): `#settings/integrations`
  → `#settings/api`, `#admin/operations` → `#settings/instance/monitoring`,
  `#admin/instance` → `#settings/instance/general`. A removed or renamed section keeps an
  entry there.
- `modules/app-shell/ui/workspace-app.tsx` only decides the screen (`settings`) via
  `parseSettingsHash`; everything after the first `/` belongs to the screen.
- Server-made links (notifications, alerts, e-mails) use the new addresses;
  stored ones with `#admin/…` keep working (`modules/ui/page-location.ts` accepts
  both).

## The registry

`modules/settings-kit/settings-sections.ts` is plain data (no React), used by routing, tests
and search:

```ts
{
  id: "account",               // the address, permanent
  area: "settings",            // or "admin"
  group: "personal",           // a SETTINGS_GROUPS id of the same area
  icon: "UserCircle",          // Phosphor name, mapped in registry.tsx ICONS
  title: { de, en },           // tile and page title
  description: { de, en },     // one line, shown under the title
  keywords: { de, en },        // extra search words (settings inside)
  entries: [{ title, keywords?, anchor? }], // optional search targets
}
```

Texts are `{ de, en }` objects: `pnpm run i18n` picks them up, French comes
from `locales/fr.json` (keep it at 100 %). The search matches every word in
the reader's language plus German and English, accents ignored.

`modules/settings/ui/registry.tsx` maps each id to its component
(`USER_COMPONENTS`, `ADMIN_COMPONENTS`) and the icon names to Phosphor icons.
A section without a component is not shown (useful while building one); the
test `every section is wired to a component` fails until it has one.

### Current sections

Settings (`#settings/…`):

| Group | Sections |
|---|---|
| Persönlich | `account` Konto & Sicherheit · `appearance` Darstellung & Sprache · `notifications` Benachrichtigungen · `ai` KI · `devices` Offline & Geräte |
| Verbindungen | `api` API & KI-Assistenten · `webhooks` Webhooks (one page per webhook: `#settings/webhooks/<id>`, `#settings/webhooks/new`) · `connections` Kalender & Issues · `clipper` Web-Clipper |
| Arbeitsbereich „…“ | `workspace` Allgemein · `members` Mitglieder · `groups` Gruppen & Rechte · `spaces` Bereiche · `extensions` Block-Erweiterungen · `data` Import & Export · `time` Zeiten |
| Hilfe & Info | `about` Über Flowplan (version, licence and source – `FLOWPLAN_SOURCE_URL` –, links; modules/instance/about.ts; "Für Bug-Report kopieren", modules/admin/diagnostics.ts and modules/admin/diagnostics-text.ts) |

Instance (`#settings/instance/…`, admins only, under the heading "Instanz" in the sidebar):

| Group | Sections |
|---|---|
| Personen | `users` Benutzer · `signin` Anmeldung & SSO · `workspaces` Arbeitsbereiche |
| Daten | `storage` Speicher & Sicherung · `limits` Grenzen & Aufbewahrung · `export` Markdown- & Git-Export |
| Dienste | `mail` E-Mail · `push` Push-Benachrichtigungen · `messengers` Chat-Apps · `displays` Displays · `rooms` Räume · `ai` KI · `extensions` Erweiterungen & Domains |
| Sicherheit | `security` Verschlüsselung · `audit` Aktivitätsprotokoll |
| Betrieb | `monitoring` Überwachung · `maintenance` Wartung & Hinweise · `general` Instanz |

Every instance setting has one home: registration, two-factor and inactive
accounts in `signin`, quotas, uploads and versions in `limits`, backups in
`storage`, the notice in `maintenance`, plugins and domains in `extensions`,
name and demo in `general`. Instance sections start with
`<AdminStatus>` (modules/settings/ui/admin/parts.tsx: badges, one sentence,
a link to the fix) and save single instance settings with `InstanceSwitch`,
`InstanceSelect`, `InstanceNumber` and `InstanceText` (saved on change, the
state next to the control).

## The screen and its start page (#532)

- **Sidebar** (`nav.tsx`, a `<nav>` landmark "Bereiche der Einstellungen",
  `aria-current="page"` on the open section): "Übersicht", the personal
  groups (sections up to the person's level), then for admins the heading
  "Instanz – nur für Admins" and its groups. Wide screens: a sticky column,
  with a search while a section is open. Phones (container ≤ 767 px): the
  list under the start page, one line of facts per section (the tiles'
  `TileSummary.line`, a meter or trend, a dot for warnings); a section opens
  full screen with "← Einstellungen".
- **Start page** (`start.tsx`): the search over every area (the instance's
  results carry "Instanz"), the level switch, "Für dich" – storage and AI
  quota as rings (`boot.myLimits`, the AI quota) and "Dein Setup"
  (appearance with a small page preview, notifications, offline use on this
  device) – and for admins "Instanz auf einen Blick": on top the state line
  and the live panels (see below), then six tiles from
  `/api/admin/summary` (accounts & sessions with the real active-people
  series, storage & backup as a stacked bar database/files and the last
  backup, monitoring warnings, failed sign-ins of 24 hours, features on/off
  from `useFeatureModules()`, version and update).
  Every tile is a link into its section. A trend only where a history
  exists – no example data.
- **Previews in sections** (`previews.tsx`): Darstellung (a page following
  theme, accent, icon place, width and struck-through tasks, with the
  facts in words), Speicher & KI (rings), Benachrichtigungen (one example
  message per channel, labelled "Beispiel"), Instanz → Allgemein →
  Funktionen dieser Instanz (tiles that are the real switches, with what
  disappears for people), Speicher & Sicherung (the usage bar and the
  accounts with the most files, live from `/api/admin`).
- Instance sections keep "Aktualisieren" in their header (except those
  with their own refresh: monitoring, storage, push).

Planned: `settings/webhooks` (Webhooks out of `api`).

## Live overview and monitoring

- The start page's "Instanz auf einen Blick" starts with the live panels
  (`modules/settings/ui/admin/live-panels.tsx`): one state line (problems
  and notices of the sections, linked; "Live" badge) and a grid of panels
  visible at once (three a row on wide screens, one on phones, where the
  first four show and "Alle Diagramme" the rest, remembered on the device
  in `flowplan-admin-live-expanded`). Each panel: its key number, a small
  chart of real data (`modules/ui/ui/charts.tsx`) and its title as the link
  into its section. In this order, each only when its data or feature is
  there: first, across the whole grid width (below the state line on
  phones), "Aktive Personen und Serverlast" (`monitoring/people`): active
  people on the left axis (with the statistics, else a hint) and CPU and
  RAM in % on the right axis, per 5 minutes over 24 hours, the legend with
  the values now; then requests per minute (`monitoring/traffic`, statistics),
  AI tokens per day with the top features and the number of people
  (`ai/ai-statistics`, AI set up and statistics), storage per day and the
  largest workspaces (`storage`), error rate and slowest endpoints
  (`monitoring/errors`, statistics), the server's disk (`monitoring/server`;
  CPU and RAM are in the wide chart),
  new accounts per day of 30 days (`users`), sign-ins per hour of 24 hours
  (`monitoring/signins`; successful ones only with the statistics), the
  size of the last backup runs (`storage/backup`, when the scheduled backup
  is on or has run; `modules/admin/scheduled-backup.ts` keeps the last 30 runs in
  `instance_state.scheduledBackupRuns`) and the deliveries of 7 days with
  the queues and background services (`monitoring/queues`). Data from
  `/api/admin/monitoring?view=live` (`monitoringStart`: the live answer
  plus `glance`, cached a minute per statistics switch), polled every 15 s
  while visible (`use-live.ts`, paused in a hidden tab). Tests:
  `tests/admin-start-glance.test.ts`, `tests/browser/settings-start.spec.ts`.
  Tiles may carry a
  figure, a sparkline or a meter (`TileSummary.value/valueLabel/spark/meter`,
  series from `adminSummary().charts`).
- `#settings/instance/monitoring` is the full dashboard (`modules/settings/ui/admin/monitoring.tsx`,
  data from `modules/admin-console/admin-monitoring.ts`): health, KPIs, charts, queues, events
  with filters, quick actions, workers, server warnings with
  their thresholds (`monitoring-warnings.tsx`; rules in
  `modules/admin-console/ops-warnings-rules.ts`, storing and sending in
  `modules/admin-console/ops-warnings-server.ts`), alerts by webhook and the statistics switch.
- `#settings/instance/push` (`modules/settings/ui/admin/push.tsx`, `/api/admin/push`,
  `modules/notifications/push-status.ts`): the push relay in use (official or
  `PUSH_RELAY_URL`), on/off with the reason, `APP_URL`, whether
  `/.well-known/flowplan-push` is published, the signing keys (rotation with
  confirmation), live checks cached a minute (`GET <relay>/healthz` and the
  instance's own key document at `APP_URL` – 5 s, no redirects, a few KB;
  unreachable from inside is a warning), the Expo fallback, Web Push and the
  deliveries of 24 hours (`metrics_push`, schema 64, via `notePushResult` in
  `modules/platform/metrics.ts`). The landing page's tile and the monitoring's health
  tile show the last check without making one (`pushSummary`); the summary
  route warms it for at most 1.5 s.
- `#settings/instance/displays` (`modules/settings/ui/admin/displays.tsx`,
  `/api/admin/displays`, `modules/displays/admin.ts`, #1473): the switch, pairing
  with a screen's code, the paired displays and what they show. The QR code
  of a screen names `#settings/displays/pair/<code>` (without `instance`,
  docs/specs/displays.md); `parseSettingsHash` leads it here.
- `#settings/instance/messengers` (`modules/settings/ui/admin/messengers.tsx`,
  `/api/admin/messengers`, `modules/notifications/messengers.ts`): which chat apps people may
  connect (Telegram, Gotify, ntfy, Matrix; default `FLOWPLAN_MESSENGERS`),
  the instance's Telegram bot (token checked with getMe, sealed, shown as
  "…abcd"; default `FLOWPLAN_TELEGRAM_BOT_TOKEN` / `FLOWPLAN_TELEGRAM_API_URL`),
  the server addresses people may use and the deliveries of 24 hours. The
  person's side is the card `#settings/notifications/messengers`
  (`modules/notifications/ui/messenger-settings.tsx`, `/api/messengers`) plus the
  "Chat-Apps" column of the kinds matrix.
- `#settings/instance/rooms` (`modules/settings/ui/admin/rooms.tsx`,
  `/api/rooms/admin`, `modules/rooms/admin.ts`): the instance's meeting rooms
  (#1472) – seats, equipment, place, which workspaces book them, check-in
  and booking at the display.
- Charts: `modules/ui/ui/charts.tsx` (line/area with crosshair, stacked columns,
  donut, legend, `ChartTable`) and `modules/ui/ui/sparkline.tsx` – plain SVG,
  colours `--chart-1…5`/`--chart-other`, axis text `--chart-text` (light and
  dark), keyboard (arrow keys) and touch, a table under every chart. Classes
  `vz-*` (the database charts own `chart-*`).
- Collected numbers: `modules/platform/metrics.ts` (requests, 5xx and latency per minute
  from `modules/admin/request-metrics.ts` via Node's `diagnostics_channel` – no
  database write per request; people per hour from `modules/auth/auth.ts`; AI tokens
  from `modules/ai/run.ts`; storage per day), written once a minute by
  `modules/admin/metrics-worker.ts`. Kept 48 h / 35 d / 400 d. `FLOWPLAN_METRICS=off`
  or the switch in the section turns it off. Tests: `tests/metrics.test.ts`.
- Error details (`#settings/instance/monitoring/errors`,
  `modules/settings/ui/admin/monitoring-errors.tsx`,
  `/api/admin/monitoring?view=errors`, POST `errors.clear`):
  `modules/platform/error-details.ts` groups every 5xx (and failing workers, jobs, MCP
  tools) by route, command, error name and top app frame in `error_groups`
  (14 days, 500 groups, the last 20 occurrences). The request's context
  (`modules/platform/request-context.ts`: request id, route pattern, command, role, the
  exception) starts in `modules/admin/request-metrics.ts` and travels by
  AsyncLocalStorage; route handlers' catches note the exception with
  `serverError(e)`, Next's own with `onRequestError` (instrumentation.ts).
  Every answer carries `X-Request-Id`. Tests: `tests/error-details.test.ts`.
- Errors from external services (`#settings/instance/monitoring/upstream`,
  `UpstreamFailuresCard`, `/api/admin/monitoring?view=upstream`, #514): an
  `HttpError` made with an `upstream` mark (`{ service, host }`, or
  `upstreamError()` in `modules/auth/auth.ts`) reports a failing third-party service
  (AI provider, linked site, image search, calendar server, Git provider,
  SFTP/S3, LDAP …). Made inside a request it notes itself on the request's
  context; when the answer has its status (and no exception made it a 500)
  `modules/admin/request-metrics.ts` counts it as a request but not as a 5xx (chart,
  KPI "Fehler 24 Std.", recommendations, time per endpoint) and
  `modules/platform/error-details.ts` keeps it in `upstream_failures` (per place, service
  and host: count, first/last time; 14 days, 200 rows) instead of
  `error_groups`. Failing workers and jobs with such an error go there too.
  Mark only failures of the other service, never Flowplan's own.
- Restarts (`#settings/instance/monitoring/restarts`,
  `modules/settings/ui/admin/monitoring-restarts.tsx`,
  `/api/admin/monitoring?view=restarts&offset=&limit=&only=unexpected` –
  newest first, 20 a page with "Weitere laden", "Alle"/"Nur unerwartete"
  with counts, `total`/`more`/`counts` in the answer –, `?view=restart&id=…`
  when a row is opened): `modules/platform/restarts/tracker.ts` writes a heartbeat every 30 s and an
  exit marker (clean on SIGTERM/SIGINT via `modules/platform/cluster/runtime.ts`, crash on
  an exit with another code) to `<data>/logs/`; the next start classifies
  the previous run (clean, crash, oom, killed) and `modules/admin/restarts/history.ts`
  keeps it in `restart_events` (30 days) with the run's last 200 log lines
  from `modules/platform/restarts/log-file.ts` (the app's stdout/stderr) and
  `docker/entrypoint.sh` (Litestream's output), both redacted by
  `modules/platform/restarts/redact.ts`. A crash or two unexpected restarts within an
  hour raise `ops.unexpected_restart` once per incident. Tests:
  `tests/restarts.test.ts`, `tests/docker-data-lock.test.ts`.

## Adding or moving a section

1. Add the metadata to `SETTINGS_SECTIONS` (group, icon, `{de,en}` texts,
   keywords). Choose a short English id.
2. Create `modules/settings/ui/<user|admin>/<id>.tsx` with a default export
   that takes no props. Read shared data from the context:
   - settings: `useUserSettings()` → `boot`, `mutate`, `onError`,
     `onRefresh`, `theme`/`setTheme`, `owner`, `workspace` (/api/settings,
     owners only), `reload`, `act(command)`.
   - administration: `useAdminData()` (fetches /api/admin when the section
     opens, showing the previous answer meanwhile) →
     `data` (null while loading: render `<AdminLoading />`), `load`,
     `act(command)`, `mutate`, `onError`. Panels that load their own data use
     `useAdmin()` instead and do not trigger /api/admin.
3. Register it in `USER_COMPONENTS` / `ADMIN_COMPONENTS` (and the icon in
   `ICONS` if new).
4. If it has something to say on its tile: settings – `user/tiles.ts` (from
   the bootstrap); administration – add the facts to `modules/admin/admin-summary.ts`
   (numbers and states only, no texts; extend `tests/admin-summary.test.ts`)
   and word them in `admin/tiles.ts`.
5. If it replaces an old location, add the old id to `LEGACY_SECTIONS` and
   update texts that point there ("Einstellungen → …" / "Einstellungen →
   Instanz → …", e-mails, OpenAPI –
   `pnpm run sdk` afterwards) and the docs.
6. `pnpm run i18n` (French 100 %), `pnpm exec tsc --noEmit`, `pnpm test`, the
   browser specs that open the section (`page.goto("/#settings/<id>")`).

## Migrating a panel (phase 2)

A panel today is often a `<section className="settings-section">` with its
own headings, forms and CSS. Migrate it onto `modules/settings-kit/ui/settings-ui.tsx`:

- **Card** – `<SettingGroup title description id actions>`: a titled group
  of rows. One card per topic; no cards inside cards. `id` makes it an anchor
  (`#settings/account/passkeys`) – add the anchor to `entries` for search.
- **Row** – `<SettingRow label description id>`: label and one-line
  explanation left, control right; stacks on phones. Pass `id` = the
  control's id so the label belongs to it. `wide` puts lists and text areas
  under the text.
- **Controls** – `<Switch>`/`<SwitchRow>` for on/off, `<Select>` (existing),
  `<NumberField unit>`, text inputs. Width: `className={CONTROL.sm|md|lg}`
  (120 / 220 / 320 px, full width on phones). Every control has a visible
  label (the row label) – never a placeholder as the only label.
- **Saving** – settings that save on change: `const [status, run] =
  useSaveState()` and `<SaveState status={status} />` next to the control
  ("Speichert …" / "Gespeichert" / the error). With a save button: `useSaveButton()`
  and `<ConfirmButton state={confirmOf(status)}>`, or `<SaveActions>` under one
  field – the button confirms, the note only says errors (#1844). Forms with several fields keep
  `<SaveBar>`. No toasts for "saved".
- **Status** – `<StatusBadge tone="ok|warn|error|off|info">Text</StatusBadge>`:
  dot and word, never colour alone.
- **Empty** – `<EmptyState icon title action>` instead of a grey "Noch
  keine …" line; the creation form comes after it or behind a button.
- **Danger** – `<DangerZone>` at the end of the section for what cannot be
  undone (delete, leave, restore); buttons with `className="button danger"`.
- **Tables** – `<ResponsiveTable columns rows rowKey label>`: a table on wide
  screens, a list of label/value pairs on phones (`primary` column = title,
  `hideOnPhone` for secondary columns).
- Remove the panel's own layout CSS once it uses the blocks; leave shared
  classes alone. `tests/stylesheet.test.ts` only checks the braces.
- Keep API calls, command names and test-visible labels unless the spec is
  updated in the same change.

## Mobile rules (≤ 860 px)

- The start page stacks (rings first, then the instance's tiles two a row,
  then the level switch and "Alle Bereiche"); the sidebar follows as an
  inset list (≥ 52 px rows with one line of facts); the detail page has a
  sticky bar with "← Einstellungen" (≥ 44 px) instead of the breadcrumb.
- No horizontal scrolling at 360 and 390 px in German, English and French.
  Tables scroll inside `.data-table-scroll` or become lists; long labels wrap
  (buttons in panels may wrap on phones).
- Touch targets ≥ 44 px: tiles, back, search, buttons, inputs and selects in
  panels (the shell enforces min-heights; don't undo them).
- Dialogs: use `Modal` from `modules/ui/ui/ui.tsx`; it fits the screen. No fixed
  widths above 320 px inside panels.
- Check with screenshots at 390 px light and dark, and the overflow check of
  `pnpm run quality` (it covers `#settings`, `#settings/account`,
  `#settings/instance` at 1280 and 390 px).

## Naming

- Section ids: short English, lower case, hyphenated if needed (`signin`,
  `monitoring`). Component files are named like the id.
- Titles: German noun phrases with "&" for pairs ("Konto & Sicherheit"),
  English the same ("Account & security"), French in the catalogue ("Compte
  et sécurité"). Descriptions: one sentence, no "Hier kannst du …".
- References in texts: "Einstellungen → <Section>" for personal settings,
  "Einstellungen → Instanz → <Section>" (English "Settings → Instance →
  <Section>") for the instance's, with the section title as in the sidebar.
  "Administration" stays a word for the people who administer, never a
  place.
- CSS: `settings-*` for the shell, `setting-*` for building blocks, panel
  classes stay with their panel.
