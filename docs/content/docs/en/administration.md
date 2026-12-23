---
keywords: administration, admin, instance, settings, instance at a glance, live, demo, maintenance
---

# Administering the instance

Whoever administers the instance finds its settings under **Settings → Instance**: the instance's first account and everyone it gives the admin right to – with single sign-on also the members of the group in `OIDC_ADMIN_GROUP`.

**More on this topic:** [Managing users](/user-management) · [Account limits](/account-limits) · [Settings](/settings#settings-overview-and-search)

## Overview {since=0.11.6}

There is no separate administration any more: the instance is part of [Settings](/settings#settings-overview-and-search). In its sidebar, admins see the heading **Instance – admins only** below the personal groups, with the instance's sections under it. The command palette (++⌘/Ctrl K++) offers **Settings: Instance**.

The sections are grouped into **People** (Users, Sign-in & SSO, Workspaces), **Data** (Storage & backup, Limits & retention, Markdown & Git export), **Services** (E-mail, Push notifications, Chat apps, AI, Extensions & domains), **Security** (Threats & incidents, [Reports](/content-reports), Encryption, Activity log – see [Security](/en/security-monitoring#security)) and **Operations** (Monitoring, Maintenance & notices, Instance). A dot in the sidebar marks sections with warnings. Every section starts with a **status line** – e.g. “Scheduled backup off” with a link to the switch, or “S3 off” with a link to the guide. Every setting has exactly one home. Switches and choices save at once, with “Saving …” or “Saved” next to them; single text fields show **Save** once you have changed them.

Every section has its own address, e.g. `/#settings/instance/storage` or `/#settings/instance/monitoring`, also with a place inside it such as `/#settings/instance/threats/incident/<id>` for a security incident. `/#settings/instance` opens **Instance at a glance**. Old `#admin` addresses still lead to the new place.

### Instance at a glance {since=0.11.6}

**Instance at a glance** is a page of its own: **Overview** at the top of the **Instance** group in the settings sidebar, or **To the instance overview** on the card with the instance's state on the settings start page. {since=0.13.0} Every tile is a link into its section:

- **Accounts & sessions**, with a trend of the people active in the last 24 hours.
- **Storage & backup**: storage used, the last backup and a bar that shows database and files.
- **Monitoring**: errors and warnings.
- **Failed sign-ins** of the last 24 hours.
- **Features**: how many [features of this instance](/instance-features) are on ("15 of 17 on").
- **Version**: the running version and its uptime. {since=0.12.4} A newer one gets a card on top with release notes, the update command, **Security update** for security fixes and **Later** ([Updates](/updates#the-notice-in-the-administration)).

Errors are marked red, notices yellow.

Below it is the **live strip**: problems and notices of the sections (linked to the section concerned), the live figures – people active now, people active today (different people since midnight), requests per minute, error rate of the last hour, sign-ins today and the response time (p95: how long the slowest 5 % of the last hour's requests took) – and the requests of the last 24 hours as a chart. It refreshes every 15 seconds while the page is visible (“Live”). On phones the tiles sit two to a row, with the live strip below ([Settings on a phone](/settings#on-a-phone)).

### Set up the instance {since=0.9.7}

Admins first see the step **Set up the instance** in the [introduction](/settings#the-introduction): a traffic light for the basics, in the order you set up a new instance – **Address and HTTPS (APP_URL)**, **E-mail delivery**, **Backup**, **Sign-in (SSO)** and **AI provider**. Red means tackle it first (for example no scheduled backup, no e-mail delivery, or Flowplan over unencrypted http); yellow is optional or worth a look (no `APP_URL` set, the first backup is still to come, only accounts with e-mail and password, no AI); green is set up. Each line leads with **Set up** (**View** when green) to the matching section under **Settings → Instance**. {since=0.11.6} Later the command palette (++⌘/Ctrl K++) opens the overview again with "Set up the instance".

## Workspaces

All workspaces with members, pages, usage (a bar when there is a quota) and **Own quota** – saved when you leave the field. Empty = default, 0 = unlimited. The default is set under [Limits & retention](#limits-retention).

## Storage & backup

The one place for backups, in three tabs: **Backup** (overview, existing backups, settings, SFTP target, whole instance), **Usage** (at a glance, usage, content) and **Move & restore**. {since=0.14.1}

- **Overview** (target, schedule, last run) and **Existing backups** with **Verify** and **Restore**: [Restore from the list](/restore#restore-from-the-list). {since=0.16.0}
- **Backup settings**: **S3 mirror** and **Litestream** with their state, the scheduled **Daily database backup** – a consistent copy of the database per day, with S3 in the bucket under `backups/`, otherwise in the data folder –, **Hourly instead of daily** (meant for encrypted backups in place of Litestream, see [Encryption](/storage-encryption#encryption); keep more copies then, e.g. 72 for three days), **Backups kept** and **Back up now**. The Markdown export still runs once a day.
- **Usage**: what is local and what is in the bucket, by kind, and how the database is split. Above it, a live bar shows how much goes to the database and to files, next to the five accounts with the most files. {since=0.11.6}
- **Whole instance → Download** creates a verified copy of the database and files while running. With `FLOWPLAN_ENCRYPTION_KEY` the file is encrypted (`.zip.enc`).
- **Content**: how many workspaces, pages, databases, records, files, accounts and comments there are.
- **Move instance**: on the old instance **Prepare the move** (a move token, visible once, valid for 24 hours, revocable; confirmed with your password or a fresh sign-in), then read-only, "moved to …" and **Redirect the web interface**. On the new instance, also in red, **Take over from another instance**: first copy with progress, **pre-flight check** of the settings (names and check values only), **Make the source read-only and fetch the last state** and **Apply** on the next restart (previous state as `pre-move-…`). Guide: [Moving an instance](/move-instance).
- At the very end, in red: **Restore from backup**. An uploaded backup is checked and applied on the next restart; the previous state stays as `pre-restore-…` in the data directory. An encrypted backup is decrypted with the current or an earlier key. With [PostgreSQL](/postgresql#restoring) it also takes a scheduled backup (`flowplan-….dump`) – then only the database is replaced, the files stay.

Details: [Storage and backups](/storage-and-backups).

## Limits & retention

| Setting | Effect |
| --- | --- |
| Storage per workspace | For workspaces without a quota of their own. |
| Storage per person | For people without a limit of their own; everything they upload or copy. |
| Own workspaces per person | How many workspaces a person may own. |
| Largest upload | Per file, in MB, at most 10 GB ([large files](/en/coolify-and-proxy#uploading-large-files)) {since=0.11.3}. Also for [importing an AFFiNE workspace file](/migrate-affine) (100–1024 MB; `FLOWPLAN_IMPORT_MAX_MB` wins). |
| Keep versions | Days after which automatic versions are deleted. |
| Versions per file, Keep file versions | How many earlier [versions](/media-library#versions-of-a-file) of a file are kept (default 20, 0 = none) and for how many days (default 90, 0 = no limit). {since=0.17.0} |
| Empty the trash after | Days after which deleted pages, spaces, database records and templates are deleted permanently with their files (1–3650, default 30, 0 = never automatically). See [Trash](/pages-and-spaces#trash). |

Empty fields fall back to the [environment variables](/configuration). Everyone sees their limits and the storage they use under [Settings → Storage & AI](/account-limits#storage-ai-in-the-settings).

### Workflows

**Limits & retention → Workflows** holds the limits of [workflows](/workflows): runs per minute (per workflow and workspace), steps per run, cascade depth, items per “For each”, AI tokens and e-mails per workflow and day, how long runs are kept, the longest wait, active workflows per workspace, the HTTP node (on/off, only certain hosts, internal addresses) and e-mails to addresses outside the members. **… also to addresses from placeholders** {since=0.10.0} allows such e-mail to addresses from form answers, inbound e-mails or AI answers as well – off by default, because otherwise anyone sending such data could direct the instance's e-mail to an address of their choice. After the update to 0.10.0 the switch stays on where workflows already send such e-mail. Left empty, the value from the [environment](/configuration-integrations#workflows) applies. Next to it, monitoring shows the load: active workflows, runs per minute, waiting and running steps, the oldest step due, the failure rate and today's AI tokens.

{since=0.14.2} **AI tokens per workflow per day** shows the limit in force; **Reset to server default** clears yours. Separate from the [AI quotas](/ai-actions#ai-in-workflows).

## Markdown & Git export

Choose pages and databases for the Markdown export, switch on the Git export of spaces, and the (deprecated) instance Git repository – see [Markdown export and Git](/markdown-git-export).

## E-mail

**Sending e-mail** shows the configured server, the sender, the queue and the last error; without SMTP a note with the variables ([E-mail (SMTP)](/configuration-integrations#e-mail-smtp)). **Test e-mail** checks the connection right away.

{since=0.15.0} **Given-up e-mails**: send again, mark as resolved or discard – see [Given-up e-mails](/troubleshooting#given-up-e-mails).

## Push notifications

Whether notifications can reach the apps and through which service (`/#settings/instance/push`). The tile under **Monitoring → Health** shows the relay with a green, yellow or red badge – e.g. “Reachable (85 ms)” – and the deliveries of the last 24 hours.

Relay, reachability, signing keys and deliveries in detail: [State in the instance settings](/configuration-ai-push#state-in-the-instance-settings).

## Chat apps

**Settings → Instance → Chat apps** governs [notifications to chat apps](/notifications#chat-apps). At the top: allowed services, the instance's bot, active connections and those switched off after errors, and the deliveries of the last 24 hours.

- **Allowed services:** Telegram, Gotify, ntfy and Matrix can be switched off one by one (default: `FLOWPLAN_MESSENGERS`). Services switched off get no more messages; people's connections stay stored and resume when the service is switched on again.
- **Instance Telegram bot:** bot token from @BotFather and optionally an own API address (Bot API server or relay/proxy, also in the own network). **Check and save** asks Telegram for the bot with `getMe` and stores the token only when it is accepted – encrypted, shown only as “…abcd”. **Remove bot** deletes it (a token from `FLOWPLAN_TELEGRAM_BOT_TOKEN` then applies again). A conflict with a webhook or another program polling the bot shows under **Last error**.
- **Server addresses:** empty allows any public server; otherwise only the hosts listed, one per line (`*.example.org` for subdomains). `api.telegram.org` and `ntfy.sh` always work. Internal addresses need `FLOWPLAN_MESSENGER_ALLOW_PRIVATE=true`.

Changing the bot is recorded as the security event “Instance Telegram bot changed”, changing services and hosts as “Security-relevant setting changed” – both also in the [activity log](#activity-log).

## AI

Optional and off by default: provider (Ollama, OpenAI-compatible, Anthropic, Gemini), who may use AI, individual features and users' own keys. A switch of its own: **On-device AI (Apple)** – allowed by default because nothing leaves the device. Everything in [AI](/ai#for-admins).

Three tabs: **Provider & access**, **Quotas & prices** and **Usage** (consumption and statistics). {since=0.14.1} **Quotas** limit AI through the instance's provider per day, week, month and year – for the whole instance, groups and people ([AI quotas](/ai-quotas)). {since=0.11.0}

## Extensions & domains

**Block extensions from any HTTPS address** (off: only from `PLUGIN_ALLOWED_ORIGINS`) and **Custom domains for publications** – see [Block extensions](/plugins) and [Coolify and reverse proxies](/coolify-and-proxy#custom-domains-for-publications).

**Marketplace**: switch publishing to and taking over from the [Flowplan Marketplace](/marketplace) on or off for the whole instance.


## Encryption

The key ID, earlier keys, how many files in the bucket are not yet encrypted with this key (**Encrypt existing objects** catches up), and what leaves the server unencrypted regardless (Litestream, Git export). See [Encryption](/storage-encryption#encryption).

## Activity log

The latest changes with person, action and affected resource – such as shares, role changes, deletions, settings and the billing status of time entries –, searchable and filtered by person and kind, a list on phones. Under **Export**, optionally pick a from and to date (UTC, as stored) and download the log as **CSV** (semicolons, with BOM, for Excel) or as **JSON**. In the CSV, values a spreadsheet would run as a formula start with an apostrophe. Only signed-in administrators can export, never API tokens.

## Monitoring

Health, usage and events of the instance – live: five key figures at the top (**Active 24 h**, **Storage**, **Deliveries 7 days**, **AI tokens 14 days**, **Errors 24 h**) with their trend and, where it fits, a comparison with the period before, below them cards in two columns with charts, queues, background workers, refused requests, alerts by webhook and the usage statistics. Details under [Operations and troubleshooting](/monitoring#settings-instance-monitoring).

## Maintenance & notices

**Notice for everyone** – a banner for everyone until you clear it – the **maintenance notice** with start and end, which disappears by itself afterwards, and **banners to click away** that each person sees until they close them – e.g. for the apps or your Discord server ([Maintenance & notices](/monitoring#maintenance-notices)).

## Instance

The **Instance** section is in **Operations** (`/#settings/instance/general`). It has six tabs: **Instance** (name to settings level), [**Branding**](/workspace-appearance#instance-branding) {since=0.15.0}, **Features** (for the instance and new accounts), **New accounts** (formatting toolbar, starter content), **Calls** ([recordings, transcripts](/media-server)) and **Settings file** ([export, import](/move-instance)). {since=0.14.1}

| Setting | Effect |
| --- | --- |
| Instance name | Shown when signing in, in the sidebar and in the browser tab. |
| Public demo | Visitors try Flowplan without an account, see [Demo](#demo). |
| Version | Running **version**, **commit** (linked to GitHub) and build date. Docker images from our workflow know their commit; with Coolify it comes from `SOURCE_COMMIT`. For your own build pass `--build-arg GIT_COMMIT=$(git rev-parse HEAD)`, otherwise it says "commit unknown". |
| Check for new versions | Asks GitHub daily, sending nothing about the instance; `FLOWPLAN_UPDATE_CHECK=off` wins. {since=0.12.4} |
| Admin group | The SSO or LDAP group from `OIDC_ADMIN_GROUP`. |
| What's new after updates for new accounts | What new accounts start with for **What's new after updates**: **Show all** (default), **Only breaking changes** or **Never**. Only for accounts created afterwards; existing accounts keep their setting, and everyone can change it under **Appearance & language**. You set it per person under [Users](/user-management#users); accounts on **Instance default** follow this setting. {since=0.9.7} |
| Settings level for new accounts | Which settings new accounts see: **Beginner** the essentials, **Normal** (default) most of them, **Expert** all ([Settings levels](/settings#settings-levels)). The search in Settings always finds all of them, and everyone can change their level at the top of Settings; you set it per person under [Users](/user-management#users). Accounts that existed before this setting keep seeing everything (Expert). {since=0.9.7} |
| Default formatting toolbar | The [formatting toolbar](/formatting#format-text) everyone gets who hasn't customized theirs – with the same editor as in your own settings. Their **Reset** goes back to it; here it restores the built-in bar. {since=0.9.7} |
| Starter content for new accounts | A space whose pages every new account gets in its personal workspace, instead of the built-in examples; see [Starter content for new accounts](/starter-content). {since=0.11.0} |
| Features of this instance | One card with a switch per building block, in five groups as in your own [settings](/settings#building-blocks-as-cards). {since=0.13.0} Switched off, the feature is off for everyone – on the server as well; see [Features of this instance](/instance-features). {since=0.11.0} Before switching one off, Flowplan asks and names what of it exists on the instance. {since=0.13.0} |
| Features for new accounts | Which [features](/settings#show-and-hide-features) new accounts see, a switch per feature. Hidden only removes the way in; existing pages and permissions stay. Everyone can change it; existing accounts see everything. **Apply to all** puts every existing account on this default after a confirmation; their own choices are lost. {since=0.11.0} |

Everyone sees version, licence and source code under **Settings → About Flowplan**; for our images it also says whether it is a beta or a release (own builds: `--build-arg FLOWPLAN_CHANNEL=beta` or `release`). If you run modified code, name its source with `FLOWPLAN_SOURCE_URL`; `FLOWPLAN_HIDE_SPONSOR=true` hides the link to GitHub Sponsors ([Configuration](/configuration-storage#legal-and-interface)).

## Demo

The demo is off on every instance until an administrator switches it on under **Settings → Instance → Name & version → Public demo**.

Then the address `/demo` of your instance starts a demo (on flowplan.org the button **Try the demo** links there). Without an account it creates a demo guest with an example workspace of its own. Every demo gets fresh example pages that show all features: a welcome page, an editor tour with all blocks, a project database with relation, rollup, formula, recurrence and all views (table, board, calendar, timeline, gallery, list, feed, chart, form), a whiteboard, a journal and a small wiki.

- The demo ends with **End demo**, on signing out, after 45 minutes without activity and after three hours at the latest. Then the account, workspace, pages and files are deleted completely.
- Demo guests cannot take anything outside: no publishing, no share links, no invitations, no further workspaces, no public forms, no instance settings.
- Every demo workspace has 25 MB of storage. New demos are limited to five per hour and address and 40 at the same time.
- Running and total started demos are shown under **Settings → Instance → Monitoring → Instance in numbers**.
