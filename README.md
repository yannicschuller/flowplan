<div align="center">

<h1>
  <a href="https://flowplan.org">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-dark.svg">
      <img src=".github/assets/logo-light.svg" alt="Flowplan" width="300">
    </picture>
  </a>
</h1>

🇩🇪 [Deutsch](README.de.md) · 🇬🇧 **English**

**Open-source alternative to Notion and Confluence** – documents, databases, whiteboards and a daily journal for teams, self-hosted in one container or hosted in Germany.

### [Demo](https://flowplan.org/en/demo) · [Docs](https://docs.flowplan.org/en) · [Install](https://docs.flowplan.org/en/installation)

[![CI](https://github.com/yannicschuller/flowplan/actions/workflows/ci.yml/badge.svg)](https://github.com/yannicschuller/flowplan/actions/workflows/ci.yml)
[![Docker image](https://github.com/yannicschuller/flowplan/actions/workflows/docker.yml/badge.svg)](https://github.com/yannicschuller/flowplan/pkgs/container/flowplan)
[![Release](https://img.shields.io/github/v/release/yannicschuller/flowplan?color=3b3fd8)](https://github.com/yannicschuller/flowplan/releases)
[![Status](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fyannicschuller%2Fflowplan-status%2Fstatus-data%2Fbadge.json&cacheSeconds=300)](https://status.flowplan.org)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-3b3fd8.svg)](LICENSE)
<br>
[![Stars](https://img.shields.io/github/stars/yannicschuller/flowplan?color=3b3fd8)](https://github.com/yannicschuller/flowplan/stargazers)
[![Discord](https://img.shields.io/badge/Discord-community-5865F2?logo=discord&logoColor=white)](https://discord.gg/bCEdB6MPrR)
[![Sponsor](https://img.shields.io/github/sponsors/yannicschuller?logo=githubsponsors&label=sponsor&color=ea4aaa)](https://github.com/sponsors/yannicschuller)

<br>

<img src=".github/assets/readme/hero.gif" alt="Writing in a page with the slash menu – a heading and a checklist – while a colleague edits along; switching a database from table to board to calendar; a whiteboard with sticky notes and connectors" width="100%">

[Website](https://flowplan.org) · [Hosted version](https://app.flowplan.org) · [Discord](https://discord.gg/bCEdB6MPrR) · [Changelog](CHANGELOG.md)

</div>

## Contents

- [At a glance](#at-a-glance)
- [Quick start](#quick-start) · [Deploy](#deploy)
- [Features](#features) · [Screenshots](#screenshots) · [How Flowplan compares](#how-flowplan-compares) · [Private by design](#private-by-design)
- A closer look: [Write](#write-and-think) · [Databases](#organise-with-databases) · [Flashcards](#learn-with-flashcards) · [AI](#ai-optional) · [Whiteboards and journal](#whiteboards-and-a-journal) · [Handwriting](#handwriting-and-notebooks) · [Home page](#a-home-page-of-your-own) · [Together](#together-everywhere)
- [For admins and integrations](#for-admins-and-integrations): [architecture](#architecture), [system requirements](#system-requirements), [security](#security)
- [FAQ](#faq)
- [Development](#development)
- [Community](#community): [help translate](#help-translate), [contributors](#contributors), [star history](#star-history)
- [Support Flowplan](#support-flowplan)

## At a glance

- **Everything in one page tree** – documents, databases with 13 views, whiteboards, notebooks for handwriting, a daily journal, projects with tickets and sprints, surveys, workflows, flashcards, chat, calls and meetings.
- **Completely open source** under the AGPL-3.0 – no closed enterprise edition, no features behind a licence key.
- **One container with SQLite** – nothing else to run, no external search service. For larger teams optionally [PostgreSQL](https://docs.flowplan.org/en/postgresql) and a [cluster](https://docs.flowplan.org/en/cluster) of several instances. Or hosted in Germany at [app.flowplan.org](https://app.flowplan.org).
- **Optional AI** – off by default; admins switch it on per feature and per person, completely local with [Ollama](https://ollama.com) or with a key for OpenAI, Anthropic, Gemini or any OpenAI-compatible service. You decide which pages it may read.
- **Private by design** – no tracking, permissions down to a single record, two-factor sign-in, encryption of files and backups with your own key.
- **Your data stays portable** – Markdown with frontmatter, CSV and ZIP, scheduled exports to S3 or Git, import from Notion, Confluence, AFFiNE, AppFlowy, Obsidian, Jira and Trello.

The interface is available in German, English, Spanish, French, Hindi, Korean, Polish, European and Brazilian Portuguese, Russian, Simplified and Traditional Chinese – further languages can be added as JSON catalogues ([help translate](#help-translate)); the documentation is in English and German.

## Quick start

Try Flowplan on your own computer with a single command:

```sh
docker run -d --name flowplan -p 3000:3000 -v flowplan:/app/data -e APP_URL=http://localhost:3000 ghcr.io/yannicschuller/flowplan:latest
```

Open <http://localhost:3000> and choose **Create account** – the first account administers the instance. `APP_URL` must be the address exactly as you type it in the browser: to reach Flowplan from another device or under a domain, change it (for example `-e APP_URL=https://flowplan.example.com`) and put a reverse proxy with HTTPS in front. All data lives in the `flowplan` volume.

<details>
<summary><b>Docker Compose for a server</b> – volume, <code>APP_URL</code> and optional S3</summary>

```yaml
services:
  flowplan:
    image: ghcr.io/yannicschuller/flowplan:latest
    restart: unless-stopped
    ports:
      - "127.0.0.1:3000:3000"   # a reverse proxy with HTTPS sits in front
    environment:
      APP_URL: https://flowplan.example.com
      # Recommended: the first account only via https://flowplan.example.com/register?setup=<token>
      # (openssl rand -hex 24), so nobody sets the instance up before you
      # FLOWPLAN_SETUP_TOKEN: ...
      # Optional: mirror files to S3 and back up the database continuously (Litestream)
      # S3_BUCKET: flowplan
      # S3_ENDPOINT: https://s3.example.com
      # S3_REGION: eu-central-1
      # S3_ACCESS_KEY_ID: ...
      # S3_SECRET_ACCESS_KEY: ...
      # Encrypts files in the bucket, backups and exports: openssl rand -base64 32
      # FLOWPLAN_ENCRYPTION_KEY: ...
    volumes:
      - flowplan-data:/app/data

volumes:
  flowplan-data:
```

`docker compose up -d`, then open your domain. Single sign-on, e-mail and every other setting are environment variables too – see [Configuration](https://docs.flowplan.org/en/configuration).

</details>

The repository also has a ready-made [`compose.yaml`](compose.yaml) with an example configuration:

```sh
curl -O https://raw.githubusercontent.com/yannicschuller/flowplan/main/compose.yaml
curl -o .env https://raw.githubusercontent.com/yannicschuller/flowplan/main/.env.example
# edit .env: at least APP_URL (optionally OIDC_* and SMTP_*)
docker compose up -d
```

- **Local AI (optional):** `docker compose --profile ai up -d` starts Ollama next to Flowplan; set `OLLAMA_URL=http://ollama:11434` and choose a model under **Settings → Instance → AI** ([AI](https://docs.flowplan.org/en/ai)).
- **TURN for calls (optional):** `docker compose --profile calls up -d` starts coturn; set `TURN_SECRET` and `TURN_URLS` so calls also connect behind strict firewalls ([Calls](https://docs.flowplan.org/en/calls)).
- **Media server for calls (optional):** the same profile starts LiveKit and a local Whisper; with `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` set, calls take up to 100 people (`CALLS_MAX_PARTICIPANTS`), webinars and breakout rooms, and – with `--profile recording` (LiveKit Egress) – recordings with transcript and AI summary ([Media server](https://docs.flowplan.org/en/media-server)).
- **Kubernetes:** the Helm chart, published with every release (from 0.15.0) as `oci://ghcr.io/yannicschuller/charts/flowplan`: `helm upgrade --install flowplan oci://ghcr.io/yannicschuller/charts/flowplan --version <version>`. Sources and values in [`deploy/helm/flowplan`](deploy/helm/flowplan/README.md) (one pod with a volume, as SQLite needs; several pods in [cluster mode](https://docs.flowplan.org/en/cluster#kubernetes-helm)).
- **Single sign-on:** register a confidential web client at your OIDC provider with the redirect URI `https://<your-domain>/api/auth/callback` ([Sign-in](https://docs.flowplan.org/en/sign-in)).

- **Larger teams:** instead of SQLite, Flowplan can use [PostgreSQL](https://docs.flowplan.org/en/postgresql) (with `pgvector` for semantic search) – and with PostgreSQL, Redis and S3, several instances behind a load balancer in [cluster mode](https://docs.flowplan.org/en/cluster). An existing instance [switches between SQLite and PostgreSQL](https://docs.flowplan.org/en/database-migration) in both directions; [Sizing](https://docs.flowplan.org/en/sizing) says which setup fits how many people. For **high availability**, run two servers active/passive or several instances in cluster mode behind a load balancer – [High availability](https://docs.flowplan.org/en/high-availability) explains both, with a complete Hetzner example in [`deploy/compose/hetzner`](deploy/compose/hetzner).

All data lives in the volume on `/app/data`. With SQLite, run **exactly one** container per data directory.

<details>
<summary><b>Images and automatic deployment</b></summary>

The image is published to the GitHub Container Registry for `linux/amd64` and `linux/arm64`:

```
ghcr.io/yannicschuller/flowplan:latest     # the latest release
ghcr.io/yannicschuller/flowplan:1.2.3      # a fixed release (also :1.2 and :1)
ghcr.io/yannicschuller/flowplan:beta       # the current state of development, not for production
```

Images are built for a release, and `:beta` up to three times a day (08:00, 13:00 and 21:00 Berlin time) when `main` has changed and its checks are green. By hand: **Actions → Docker image → Run workflow** builds `:beta` from the chosen branch (with a version, it rebuilds that release instead). Two Coolify resources can follow the images automatically, with the secrets of the environment `production` and `COOLIFY_TOKEN` (an API token with deploy permission): a beta instance on the `:beta` image (`COOLIFY_BETA_WEBHOOK`, its deploy webhook) is rolled out with every beta build, a production instance on `:latest` (`COOLIFY_WEBHOOK`) with every release. A release that is newer than the current `:beta` (its commit not yet contained in it) is tagged `:beta` as well, so the beta instance runs it from its next rollout on; an older release leaves `:beta` alone. See [Coolify and reverse proxies](https://docs.flowplan.org/en/coolify-and-proxy).

</details>

More in the documentation: [Installation](https://docs.flowplan.org/en/installation) · [Configuration](https://docs.flowplan.org/en/configuration) · [Storage, S3 and backups](https://docs.flowplan.org/en/storage-and-backups) · [Operations](https://docs.flowplan.org/en/operations)

## Deploy

One click to a running instance with your own address – or one command on any server:

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/yannicschuller/flowplan)
[![Deploy to DigitalOcean](https://www.deploytodo.com/do-btn-blue.svg)](https://cloud.digitalocean.com/apps/new?repo=https://github.com/yannicschuller/flowplan/tree/main)

```sh
curl -fsSL https://raw.githubusercontent.com/yannicschuller/flowplan/main/deploy/install.sh | sudo bash -s -- flowplan.example.com
```

- **Render** ([`render.yaml`](render.yaml)): the image with a persistent disk on `/app/data` – disks need a paid instance (Starter or larger); the address is the `onrender.com` one until you set `APP_URL` to your domain.
- **DigitalOcean App Platform** ([`.do/deploy.template.yaml`](.do/deploy.template.yaml)): no volumes there, so the data goes to a PostgreSQL database and uploads need a Spaces bucket (`S3_*`) – without it, files are lost on every deploy; the dev database has no backups.
- **Any server** with Ubuntu 24.04 or Debian 12 (Hetzner, Netcup, IONOS …): paste [`deploy/cloud-init.yaml`](deploy/cloud-init.yaml) as "user data" when creating the server (set `FLOWPLAN_DOMAIN=` in it), or run the command above on an existing one – Docker, Caddy with HTTPS, generated secrets, firewall; the data stays in a Docker volume on the server.

Step by step: [Deploy in one click](https://docs.flowplan.org/en/one-click-deploy).

## Features

<table>
  <tr>
    <td width="33%" valign="top">📝 <b><a href="https://docs.flowplan.org/en/documents">Documents</a></b><br>A block editor with the <code>/</code> menu, Markdown shortcuts, formulas, Mermaid, footnotes and version history.</td>
    <td width="33%" valign="top">🗂️ <b><a href="https://docs.flowplan.org/en/databases">Databases and views</a></b><br>27 property types with relations and formulas – as table, board, calendar, timeline, gallery, chart and more.</td>
    <td width="33%" valign="top">🧩 <b><a href="https://docs.flowplan.org/en/whiteboards">Whiteboards</a></b><br>Sticky notes, connectors, mind maps and shape libraries – and server <a href="https://docs.flowplan.org/en/whiteboard-racks">racks with cabling</a>.</td>
  </tr>
  <tr>
    <td valign="top">📔 <b><a href="https://docs.flowplan.org/en/journal">Journal</a></b><br>One page per day with templates, trackers, monthly reviews and an optional PIN lock.</td>
    <td valign="top">🎯 <b><a href="https://docs.flowplan.org/en/projects-and-tickets">Projects and sprints</a></b><br>Tickets like <code>WEB-123</code>, epics, sprints with burndown, SLA deadlines, automations and a Git connection.</td>
    <td valign="top">📋 <b><a href="https://docs.flowplan.org/en/forms">Forms and surveys</a></b><br>Forms on any database and surveys with 19 question types – every answer is a record.</td>
  </tr>
  <tr>
    <td valign="top">🔎 <b><a href="https://docs.flowplan.org/en/search-and-notifications">Collections and search</a></b><br>Full-text search with OCR for PDFs and Office files; keep searches and filters as collections.</td>
    <td valign="top">✨ <b><a href="https://docs.flowplan.org/en/ai">AI, optional</a></b><br>Off until an admin turns it on – locally with Ollama or with your own OpenAI, Anthropic or Gemini key.</td>
    <td valign="top">🔄 <b><a href="https://docs.flowplan.org/en/migrate">Import and export</a></b><br>In from Notion, Confluence, AFFiNE, AppFlowy, Obsidian, Evernote and more; out as Markdown, CSV, Word or a real PDF with your own templates.</td>
  </tr>
  <tr>
    <td valign="top">📱 <b><a href="https://docs.flowplan.org/en/offline-and-apps">Apps</a></b><br>An installable web app that works offline, desktop apps, and apps for iPhone, iPad and Android.</td>
    <td valign="top">🔐 <b><a href="https://docs.flowplan.org/en/sign-in">Security</a></b><br>SSO with OIDC, LDAP and SCIM, two-factor sign-in, passkeys and <a href="https://docs.flowplan.org/en/encrypted-spaces">end-to-end encrypted spaces</a>.</td>
    <td valign="top">💾 <b><a href="https://docs.flowplan.org/en/storage-and-backups">Self-hosting and backups</a></b><br>One container with SQLite or PostgreSQL and a cluster, continuous backup to S3 with Litestream, scheduled encrypted backups, a Helm chart.</td>
  </tr>
  <tr>
    <td valign="top">🧱 <b><a href="https://docs.flowplan.org/en/flowlets">Flowlets</a></b><br>Blocks of your own as small apps in a sandbox: write them in the built-in editor with a live preview, approve what they may do, or take signed ones from the marketplace.</td>
    <td valign="top">🤝 <b><a href="https://docs.flowplan.org/en/crm">CRM</a></b><br>A template with contacts, companies and deals, a pipeline, the history of every contact, serial mail and a team inbox.</td>
    <td valign="top">📺 <b><a href="https://docs.flowplan.org/en/displays">Displays and rooms</a></b><br>Pair TVs and tablets with a code, present on them, and <a href="https://docs.flowplan.org/en/rooms">book meeting rooms</a> with a display at the door.</td>
  </tr>
  <tr>
    <td valign="top">📬 <b><a href="https://docs.flowplan.org/en/mail-client">Mail client</a></b><br>Your own mailboxes over IMAP and SMTP, encrypted between your browser and the mail server; an admin switches it on.</td>
    <td valign="top">🎨 <b><a href="https://docs.flowplan.org/en/workspace-appearance">Themes</a></b><br>Colours, fonts, corners and layout for light and dark, with an editor and a live preview.</td>
    <td valign="top">🌐 <b><a href="https://docs.flowplan.org/en/publishing">Publishing</a></b><br>Put a page or a whole space on the web, with a sidebar and search.</td>
  </tr>
  <tr>
    <td valign="top">💬 <b><a href="https://docs.flowplan.org/en/chat">Chat and calls</a></b><br>Channels, direct messages and threads, audio and video calls with screen sharing and captions – with a media server also large meetings, webinars and recordings.</td>
    <td valign="top">📅 <b><a href="https://docs.flowplan.org/en/scheduled-meetings">Meetings and calendars</a></b><br>Invitations with an agenda and minutes, a grid to find a time, guest links, and your own calendars from Google, Microsoft 365, CalDAV or the device.</td>
    <td valign="top">📊 <b><a href="https://docs.flowplan.org/en/dashboards">Dashboards</a></b><br>Metrics, charts, database views and Flowlets as tiles – arranged by hand or proposed by the AI from a description.</td>
  </tr>
  <tr>
    <td colspan="3" valign="top">🔀 <b><a href="https://docs.flowplan.org/en/workflows">Workflows</a></b><br>Flows of nodes on a canvas, without code: a trigger – a record, page, form, schedule, mention, webhook or e-mail – then conditions, loops, waits and approvals, and actions on records and pages, PDFs, notifications, AI and HTTP. Test runs, run history, versions, templates and an AI builder; a workflow never does more than the person who activated it.</td>
  </tr>
  <tr>
    <td colspan="3" valign="top">🧠 <b><a href="https://docs.flowplan.org/en/flashcards">Flashcards</a></b><br>Any database becomes a deck, scheduled with FSRS: front and back, cloze, typed answers, multiple choice and image occlusion, a focus mode with keys and swipes, statistics, import from Anki, Quizlet and CSV, optional AI-made cards with a review step, a widget, push reminders, studying offline and a public link to practise without an account.</td>
  </tr>
</table>

## Screenshots

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/screenshot-document-dark.png">
        <img src=".github/assets/readme/screenshot-document-light.png" alt="A project kickoff page with a callout, mentions of four attendees and headings, the page tree on the left">
      </picture>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/screenshot-database-dark.png">
        <img src=".github/assets/readme/screenshot-database-light.png" alt="A roadmap database as a board with the columns Backlog, Planned, In progress and Done">
      </picture>
    </td>
  </tr>
  <tr>
    <td><b>Documents</b> – a project kickoff with a callout, mentions, a decision table and links to the roadmap.</td>
    <td><b>Databases</b> – the same roadmap as table, board, calendar and timeline.</td>
  </tr>
  <tr>
    <td>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/screenshot-whiteboard-dark.png">
        <img src=".github/assets/readme/screenshot-whiteboard-light.png" alt="A brainstorming whiteboard: two frames with sticky notes and shapes joined by connectors">
      </picture>
    </td>
    <td>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/screenshot-phone-dark.png">
        <img src=".github/assets/readme/screenshot-phone-light.png" alt="Flowplan on two phones: the roadmap board and the team wiki">
      </picture>
    </td>
  </tr>
  <tr>
    <td><b>Whiteboards</b> – sticky notes, frames and connectors, edited together live.</td>
    <td><b>On the phone</b> – the same workspace in the browser or the apps.</td>
  </tr>
</table>

<sub>GitHub shows the screenshots in light or dark, matching your theme.</sub>

## How Flowplan compares

A fair comparison is hard – every tool here is good at something. This is our best reading of each product's own documentation.

| | Flowplan | Notion | Confluence | AFFiNE | AppFlowy | Outline |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Self-hostable** | ✅ | ❌ | ⚠️ Data Center only, being retired¹ | ✅ | ✅ | ✅ |
| **Open source** | ✅ | ❌ | ❌ | ✅ | ✅ | ⚠️ source-available |
| **Licence** | AGPL-3.0 | proprietary | proprietary | MIT (Community Edition)² | AGPL-3.0 | BSL 1.1 |
| **Works offline** | ✅³ | ⚠️ pages saved for offline | ❌ | ✅ local-first | ✅ local-first | ❌ |
| **Databases** | ✅ 13 views | ✅ | ⚠️ newer, Cloud only | ⚠️ database blocks | ✅ | ❌ |
| **Whiteboards** | ✅ | ❌ embeds only | ✅ Cloud | ✅ edgeless mode | ⚠️ not built in, as far as we know | ❌ |
| **Journal** | ✅ | ⚠️ templates | ⚠️ templates | ✅ | ⚠️ templates | ⚠️ templates |
| **End-to-end encryption** | ⚠️ encrypted spaces, documents only⁴ | ❌ | ❌ | ⚠️ local data only, as far as we know | ⚠️ status unclear | ❌ |
| **Import from others** | ✅ Notion, Confluence, AFFiNE, AppFlowy, Obsidian, Evernote, Google Docs, Microsoft Word, GoodNotes (PDF), Jira, Trello | ✅ | ⚠️ a few formats | ✅ Notion, Markdown, HTML | ✅ Notion, Markdown, CSV | ✅ Notion, Confluence, Markdown |
| **Apps (iOS / Android / desktop)** | ⚠️ desktop and iOS; Android as APK | ✅ | ⚠️ mobile only | ⚠️ desktop; mobile apps newer | ✅ | ⚠️ desktop; mobile via the web |
| **Real-time collaboration** | ✅ | ✅ | ✅ | ✅ | ✅ with AppFlowy Cloud | ✅ |

<sub>✅ yes · ⚠️ partly · ❌ no. As of November 2026, corrections welcome – please [open an issue](https://github.com/yannicschuller/flowplan/issues/new/choose).<br>
¹ Atlassian sells no new Server licences and has announced the end of Data Center. ² Enterprise features under a separate licence. ³ Documents and records; encrypted pages and changes to a database's properties and views need a connection ([details](https://docs.flowplan.org/en/offline-and-apps#work-without-a-connection)). ⁴ Content and files are encrypted in the browser; page structure and member lists are not ([details](https://docs.flowplan.org/en/encrypted-spaces)).</sub>

## Private by design

- **No tracking** – no analytics or advertising cookies, no profiles. The statistics in the administration are counts only (no IP addresses, paths or names) and stay on your instance ([Operations](https://docs.flowplan.org/en/monitoring#statistics)).
- **Hosted in Germany** – the hosted version at [app.flowplan.org](https://app.flowplan.org) runs on servers in Germany. Or run it on your own server: it sends no usage data anywhere, and its check for new releases on GitHub can be turned off in the administration or with `FLOWPLAN_UPDATE_CHECK=off`.
- **Everything exportable** – Markdown with YAML frontmatter, ZIP with all files, CSV, HTML/JSON, Word, PDF and EPUB; scheduled exports to S3 or Git ([Import, export and versions](https://docs.flowplan.org/en/import-export-versions)).
- **Open source under the AGPL-3.0** – all of it: no closed enterprise edition, no features behind a licence key.

## Write and think

A block editor that stays out of the way. Type `/` for the block menu or use Markdown shortcuts; long pages keep their table of contents beside the text.

<p align="center"><img src=".github/assets/readme/calculate.webp" alt="Typing a calculation, accepting the result with Tab, factoring a term and drawing two vectors and their sum in a 3D graph that is turned with the mouse" width="100%"></p>

**Calculate right in your notes** – type a calculation and `=`, press <kbd>Tab</kbd> for the result; expand, factor or solve a term, draw function graphs and vectors in 2D and 3D.

<details>
<summary><b>Everything in the editor</b></summary>

- Headings, lists, tasks with assignee and due date, tables, code with highlighting, Mermaid diagrams, KaTeX formulas
- Callouts like GitHub alerts, toggles, up to three columns, synced blocks, embeds and link cards – also Google Maps and files from your Nextcloud
- **Footnotes**, **citations with a bibliography** (DOI, BibTeX, Zotero), Pandoc-style in the Markdown export
- **Edit a page as Markdown** and apply it back in one step
- **Show authors** – who wrote what, in colour
- Right-to-left text for Arabic, Hebrew and Persian
- Voice notes with transcription, photo annotation, focus mode with a word goal
- Version history with comparisons and single-paragraph restore, print and PDF layout
- Answers pasted from ChatGPT keep their formulas, lists and tables

</details>

## Organise with databases

Table, board, calendar, timeline, gallery, list, checklist, feed, chart, form, sprint, study and Flowlet views on the same records – with relations, rollups and formulas.

<p align="center"><img src=".github/assets/readme/board-drag.webp" alt="Dragging a card on a board from the Idea column into In progress; the other cards glide into place" width="100%"></p>

<table>
  <tr>
    <td width="50%"><img src=".github/assets/readme/timeline.webp" alt="Timeline with dependency arrows: a bar is moved and the records waiting for it move along"></td>
    <td width="50%"><img src=".github/assets/readme/calendar.webp" alt="Calendar view of the Projects database"></td>
  </tr>
  <tr>
    <td><b>Timeline</b> – Gantt with dependencies, the critical path and successors that move along.</td>
    <td><b>Calendar</b> – subscribe from Apple, Google or Outlook, or sync both ways via CalDAV.</td>
  </tr>
</table>

<details>
<summary><b>Everything in databases</b></summary>

- 27 property types including formula, relation, rollup and **AI property**
- Filter groups, sorting, grouping in three levels, swimlanes, calculations per column
- **Large databases stay fast**: a search index answers in milliseconds even in 65,000 records, a quick search per view (all columns or one), frozen columns that stay editable, pages of 20 to 200 records instead of endless scrolling, and arrows to step through a view's records
- Recurring dates and reminders, record templates, record pages with their own layout, permissions per record
- **Projects and tickets** (optional, per database): ticket numbers like `WEB-123` linked in text, subtasks and epics, sprints with backlog, burndown and velocity, automations, status workflows, WIP limits, time tracking, Git connection for GitHub, GitLab and Gitea, dashboards
- **Surveys** with 19 question types, conditions and results – every answer is a record
- Import from CSV and Excel (also **updating existing records by a key column**), Jira and Trello; Markdown with YAML frontmatter in both directions (Obsidian-friendly)

</details>

## Learn with flashcards

Turn any database into a deck: Flowplan plans the reviews with [FSRS](https://github.com/open-spaced-repetition), the algorithm Anki uses, and every person keeps their own learning state.

<p align="center"><img src=".github/assets/readme/study-focus.webp" alt="Focus mode of the deck Cell biology: a cloze card – “[…] break down waste with digestive enzymes.” – with the counts of new, learning and due cards and a Show answer button" width="100%"></p>

<table>
  <tr>
    <td width="50%"><img src=".github/assets/readme/study-overview.webp" alt="The study overview: a 22-day streak, today's 19 cards across three decks with a Study button each, and statistics of all decks"></td>
    <td width="50%"><img src=".github/assets/readme/study-occlusion.webp" alt="Image occlusion: four planets covered by masks, the asked one uncovered as Earth after showing the answer, with the rating buttons below"></td>
  </tr>
  <tr>
    <td><b>Every deck at a glance</b> – what is due today, your streak and true retention.</td>
    <td><b>Image occlusion</b> – cover parts of a picture and learn them one by one.</td>
  </tr>
</table>

- **Card types** – front and back (also reversed), cloze in text and documents, type the answer, multiple choice and image occlusion with a mask editor
- **Focus mode** – keys or swipes, undo, limits per deck, a study overview across all decks, a widget for the home page and the apps
- **Statistics** – streak, heatmap, forecast and true retention; studied cards show up in the journal
- **Your own memory model** – from 1,000 reviews, fit FSRS to your own review log in the browser, see whether it predicts better, and take a recommended retention
- **In and out** – import from Anki (`.apkg` with media and, if you like, the learning state), Quizlet and CSV; export as an Anki package or CSV
- **Optional AI** – cards from a page, a selection, a PDF or pasted text, checked by you before they are added
- **Anywhere** – push reminders, studying without a connection, and a public link to browse or practise without an account (progress stays in the browser)

[Flashcards in the docs →](https://docs.flowplan.org/en/flashcards)

## AI, optional

AI in Flowplan is **off until an admin switches it on** – and then only for the features and people they choose. It runs **completely locally with Ollama**, so no text leaves your server, or with a key for OpenAI, Anthropic, Gemini or any OpenAI-compatible service. Admins can also let everyone bring their own key instead.

<p align="center"><img src=".github/assets/readme/ai-write.webp" alt="Selecting a paragraph, choosing Shorten from the AI menu; the answer streams into a preview and replaces the text, briefly highlighted" width="100%"></p>

<table>
  <tr>
    <td width="50%"><img src=".github/assets/readme/ai-ask.webp" alt="Ask AI: a question about the workspace answered with numbered source links"></td>
    <td width="50%"><img src=".github/assets/readme/ai-settings.webp" alt="Settings → Instance → AI: provider Ollama, who may use AI, and a switch per feature"></td>
  </tr>
  <tr>
    <td><b>Ask your workspace</b> – answers with links to their sources, never more than you may read.</td>
    <td><b>Under your control</b> – provider, people and every feature switched on separately.</td>
  </tr>
</table>

- **Writing assistant** – improve, rephrase, shorten, expand, translate, change the tone, or write from a prompt (<kbd>⌘</kbd> <kbd>J</kbd>, `/ai`).
- **Summaries** of pages, database views, records and voice notes – with key points and open tasks.
- **Pictures and sketches** – recognise the text in an image, a handwritten note or part of a whiteboard, or turn a sketch into a diagram; you check the result before it is inserted.
- **Results from meetings, recordings and pages** – tasks, decisions and records as cards to edit and accept.
- **Ask your workspace** – full-text and, optionally, semantic search with embeddings.
- **AI in databases** – AI properties that fill themselves, fill in fields, create a database or a dashboard from a description.
- **Your own instructions** – for the whole instance and per person.
- **You decide what it reads** – exclude workspaces, spaces or pages for yourself; managers can close pages to AI for everyone. PIN-locked journals and private records are never read.
- **Keys stay secret** – stored encrypted, never shown again, bound to the provider address.

See [AI in the documentation](https://docs.flowplan.org/en/ai).

## Whiteboards and a journal

<table>
  <tr>
    <td width="50%"><img src=".github/assets/readme/whiteboard.webp" alt="A whiteboard with sticky notes, a flowchart, a mind map and a linked project card"></td>
    <td width="50%"><img src=".github/assets/readme/journal.webp" alt="The journal with today's entry, a writing streak, memories and mood statistics"></td>
  </tr>
  <tr>
    <td><b>Whiteboards</b> – sticky notes, shapes, connectors, frames, mind maps, voting, timer, presentation mode, import from Excalidraw and draw.io.</td>
    <td><b>Journal</b> – one page per day with templates, trackers, review, memories and an optional PIN lock.</td>
  </tr>
</table>

## Handwriting and notebooks

Write with the Apple Pencil, another tablet pen, a mouse or a finger – in notebooks, on PDFs and in the middle of a document.

<p align="center"><img src=".github/assets/readme/notebook.webp" alt="Writing lecture notes with the pen on lined paper: a title in blue, two sentences, a formula boxed in with a rectangle that snaps into shape, a red note with an arrow and a highlighted word" width="100%"></p>

**Notebooks** are a page kind of their own: sheets of blank, lined, grid, dotted, Cornell or music paper, A4 or Letter, light or dark, with previews to jump to and reorder them. A PDF opens as a notebook to write on page by page, and every notebook exports as a PDF with the handwriting as vectors.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/notebook-ipad-dark.webp">
  <img src=".github/assets/readme/notebook-ipad-light.webp" alt="A notebook in iPad size: the page overview with two sheets on the left, a sheet of lined paper with handwritten notes, a formula, highlights and a sketch of the forces on a slope" width="100%">
</picture>

<table>
  <tr>
    <td width="50%"><img src=".github/assets/readme/pdf-annotate.webp" alt="A research paper in the PDF viewer with highlighted sentences, a circled number in a table and handwritten notes in blue"></td>
    <td width="50%"><img src=".github/assets/readme/draw-block.webp" alt="A drawing block on grid paper in a document: three sketched app screens with arrows between them and a red note"></td>
  </tr>
  <tr>
    <td><b>Write on PDFs</b> – highlighter and pen right in the viewer; every save is a version, and the PDF downloads with the annotations.</td>
    <td><b>Drawing blocks</b> – <code>/draw</code> puts a sketch between the paragraphs of a document; strokes drawn at the same time are merged, not overwritten.</td>
  </tr>
</table>

- Pen with pressure, highlighter, erasers for whole strokes or parts, lasso to move, resize and recolour, text and a laser pointer; three favourite pens
- Hold the pen still at the end of a stroke and it snaps into a straight line, rectangle, ellipse, triangle or diamond
- Once you write with a pen, only the pen draws: fingers scroll and zoom, a resting hand leaves no marks
- In the apps for iPhone, iPad and Android, handwriting is recognised on the device: search finds it, and **Convert to text** turns selected strokes into typed text

See [Notebooks and handwriting](https://docs.flowplan.org/en/notebooks).

## A home page of your own

<p align="center"><img src=".github/assets/readme/home-customize.webp" alt="Customizing the home page: a forest gradient is chosen for the header, the scratchpad is dragged in front of the tasks and the agenda is set to full width" width="100%"></p>

Arrange the home page from more than 20 widgets – tasks to tick off, agenda, journal today, focus timer, habits, counters, a scratchpad, a database view, links, Flowlets and more. Drag, resize and set them up per workspace, give the page a header colour, gradient or cover, an emoji, spacing and a background; workspace owners set the default for their members. See [Customize your home page](https://docs.flowplan.org/en/first-steps#customize-your-home-page).

## Together, everywhere

Live editing with cursors (Yjs/CRDT), comments and inline threads, mentions, reactions, suggested changes, an inbox, e-mail digests and Web Push. Chat channels and direct messages with calls, and **Slack-compatible incoming webhooks** for monitoring, CI and backup tools. Share a page with one person, with guests through links (optionally with **password and expiry date**), publish it or a whole space on the web, or turn it into a form; **Settings → Sharing** lists everything you shared in one place. Flowplan installs as an app and works offline; desktop apps for macOS, Windows and Linux are at [flowplan.org/download](https://flowplan.org/download) – with quick capture from any app (shorthand like `morgen 15 Uhr #kunde @anna !hoch`, links, files, screen regions and voice notes, an offline queue; [docs](https://docs.flowplan.org/en/desktop-capture)). For **iPhone and iPad the app is on the [App Store](https://apps.apple.com/app/id6825801344)**, for **Android an app to [download](https://flowplan.org/download/android.apk)** without the Play Store (it updates itself) – with widgets, notification buttons, Siri and Shortcuts, sharing from other apps, the Apple Pencil and windows on the iPad ([Apps](https://docs.flowplan.org/en/mobile-apps)). Their notifications travel through the open-source [Flowplan push relay](https://github.com/yannicschuller/flowplan-push), end-to-end encrypted: they show their text, while the relay, Apple and Google only handle ciphertext.

<p align="center">
  <img src=".github/assets/readme/mobile-board.webp" alt="The board on a phone" width="32%">
  &nbsp;
  <img src=".github/assets/readme/mobile-journal.webp" alt="The journal on a phone" width="32%">
</p>

## For admins and integrations

### Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/architecture-en-dark.png">
  <img src=".github/assets/readme/architecture-en-light.png" alt="Architecture: clients reach the Flowplan container through a reverse proxy; SQLite and uploads, optionally backed up to S3; optional OIDC/LDAP, SMTP, AI provider and push relay" width="100%">
</picture>

Dashed lines are optional. Everything Flowplan stores lives in one data directory (`/app/data`): the SQLite database, uploads and keys. With [PostgreSQL](https://docs.flowplan.org/en/postgresql) the database moves there; in [cluster mode](https://docs.flowplan.org/en/cluster) several instances share PostgreSQL, Redis and S3. The [push relay](https://github.com/yannicschuller/flowplan-push) only carries notifications to the mobile apps; it sees ciphertext.

### System requirements

| | |
| --- | --- |
| **Memory and CPU** | The Helm chart's defaults are a good guide for a small team: 256 MB of RAM requested, up to 1 GB, a fraction of one CPU. Text recognition for scanned PDFs and large imports briefly need more CPU. |
| **Platforms** | Docker images for `linux/amd64` and `linux/arm64`; Kubernetes with the [Helm chart](deploy/helm/flowplan/README.md) |
| **Storage** | A persistent volume (block or local storage, not NFS – SQLite), optionally S3-compatible storage |
| **Database** | SQLite in the container; optionally PostgreSQL 16 or newer ([PostgreSQL](https://docs.flowplan.org/en/postgresql)) |
| **People** | One container with SQLite carries about 20 people working at the same time, about 30 with PostgreSQL; beyond that, add instances in cluster mode ([Sizing](https://docs.flowplan.org/en/sizing)) |
| **Network** | A domain with HTTPS through a reverse proxy; `http://` works for a test in your own network ([without HTTPS](https://docs.flowplan.org/en/installation#without-https)) |
| **Browsers** | Current Chrome, Edge and Firefox (111 or newer) and Safari 16.4 or newer |
| **Without Docker** | Node.js 24 or newer (the image uses Node 26) |

With SQLite, run **exactly one** container per data directory – SQLite is not shared between replicas. Several instances need [cluster mode](https://docs.flowplan.org/en/cluster) with PostgreSQL, Redis and S3.

#### Media server for calls

Calls work peer to peer without anything else (up to 12 people, video up to 6). The optional media server [LiveKit](https://docs.flowplan.org/en/media-server) carries larger meetings and webinars; it needs its own CPU and above all bandwidth (rough values for one call at a time, video on; audio-only calls need a fraction):

| Meeting | CPU | RAM | Bandwidth | | Webinar (few presenters) | CPU | Bandwidth |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 10 people | 2 cores | 2 GB | ~20 Mbit/s | | 100 viewers | 2–4 cores | 150–250 Mbit/s |
| 25 people | 2–4 cores | 4 GB | 50–75 Mbit/s | | 500 viewers | 8 cores | 0.8–1.2 Gbit/s |
| 50 people | 4 cores | 8 GB | 100–150 Mbit/s | | 1,000 viewers | 16 cores | 1.5–2.5 Gbit/s |
| 100 people | 8 cores | 16 GB | 250–300 Mbit/s | | 3,000+ viewers | several LiveKit nodes | |
| 150+ people | 16 cores | 16+ GB | 400+ Mbit/s | | | | |

A recording (LiveKit Egress) needs 2–4 more cores while it runs; the local Whisper (model "small") transcribes an hour of audio in about 15–30 minutes on 4 cores.

### Security

Please report vulnerabilities privately – see [SECURITY.md](SECURITY.md) for how, what is in scope and which versions get fixes.

### Features for admins

<details open>
<summary><b>Sign-in and security</b></summary>

- E-mail and password, passkeys (WebAuthn), **two-factor sign-in with an authenticator app** (enforceable for everyone or admins only)
- Single sign-on with OpenID Connect; **SSO groups control roles and groups** in workspaces
- Permissions per space, page and record; guests; audit log; session management
- Encryption of files, backups and exports with your own key; secrets such as AI keys stored encrypted

</details>

<details>
<summary><b>Operations</b></summary>

- **Your own branding**: logo, app icon, app name and sign-in page for the instance and per domain, a logo and icon per workspace
- Limits per workspace and per person (storage, own workspaces, upload size)
- Continuous backup to S3 with Litestream, scheduled backups and Markdown exports to S3 or Git
- Optionally [PostgreSQL](https://docs.flowplan.org/en/postgresql) instead of SQLite, [switching](https://docs.flowplan.org/en/database-migration) in both directions, and [cluster mode](https://docs.flowplan.org/en/cluster) with several instances, Redis and S3 – updates without downtime
- Full-text search including OCR for scanned PDFs and Office files
- **Warnings before something fails**: administrators hear when memory, disk space or CPU run low, a queue is stuck or the storage or database fails ([Monitoring](https://docs.flowplan.org/en/monitoring))
- Prometheus metrics and a health endpoint; **Settings → About Flowplan** shows the running version, commit and build date, and tells admins about a newer release
- Move a whole instance to another server from **Settings → Instance → Storage & backup**: the new server pulls the database, files and keys directly from the old one, with a short read-only final sync
- `FLOWPLAN_SOURCE_URL` points the source links to your modified code (AGPL §13); `FLOWPLAN_HIDE_SPONSOR=true` hides the sponsor card on the About page; **Copy for bug report** there puts version, build and device (for admins also Node.js, database, storage and the install method, `FLOWPLAN_INSTALL_METHOD`) into one line
- Docker image for `amd64` and `arm64`, a **Helm chart** for Kubernetes as an OCI package (`oci://ghcr.io/yannicschuller/charts/flowplan`)

</details>

<details>
<summary><b>Integrations</b></summary>

- REST API with read or write tokens, signed webhooks
- **OpenAPI** description of every instance (`/api/openapi.json`, readable at `/api/docs`; for signed-in people and API tokens, public with `FLOWPLAN_PUBLIC_API_DOCS=true`) with generated [TypeScript and Python clients](sdk/)
- **n8n community node** (`n8n-nodes-flowplan`)
- [MCP server](https://docs.flowplan.org/en/mcp) for Claude, ChatGPT and other assistants – with the person's own permissions only
- Calendar subscriptions and two-way CalDAV, Git connection, web clipper ([Chrome Web Store](https://chromewebstore.google.com/detail/flowplan-web-clipper/nfbdggkpnbofffgknafclhiiopjdgkfc))
- [Marketplace](https://marketplace.flowplan.org) for templates, themes, workflows and Flowlets – take them over or [publish your own](https://docs.flowplan.org/en/marketplace) straight from Flowplan
- Import from Notion, Confluence, AFFiNE, AppFlowy, Obsidian, Evernote, Markdown, HTML, CSV, Jira and Trello ([moving guide](https://docs.flowplan.org/en/migrate))

</details>

## FAQ

<details>
<summary><b>Does it work offline?</b></summary>

Yes. Documents are always saved in the browser first and synced when the server is reachable. With **Settings → Offline & devices** the device keeps the whole app, all readable pages and records, so you can read and edit without a connection; changes to records are merged field by field afterwards. Encrypted pages and changes to a database's properties and views need a connection. See [Work without a connection](https://docs.flowplan.org/en/offline-and-apps#work-without-a-connection).

</details>

<details>
<summary><b>How do I move from Notion, Confluence, AFFiNE or Obsidian?</b></summary>

Under **Settings → Import & export → Import**: Notion and Confluence exports, the AFFiNE workspace file, Obsidian vaults (as pages or as a database), plus AppFlowy, Evernote, Google Docs, Microsoft Word (.docx), GoodNotes notebooks (as PDF), Markdown, HTML and CSV. A preview shows what will be imported before anything is created. See [Moving to Flowplan](https://docs.flowplan.org/en/migrate).

</details>

<details>
<summary><b>Are there apps?</b></summary>

Flowplan installs from the browser as an app on any device. Desktop apps for macOS, Windows and Linux and the Android app are at [flowplan.org/download](https://flowplan.org/download); the iPhone and iPad app is on the [App Store](https://apps.apple.com/app/id6825801344). They connect to any instance, self-hosted ones included. See [Apps](https://docs.flowplan.org/en/mobile-apps).

</details>

<details>
<summary><b>How do I back up?</b></summary>

Back up the `/app/data` volume, or let Flowplan do it: scheduled backups and Markdown exports to S3 or Git, and with S3 configured, continuous replication of the database with Litestream – all optionally encrypted with your own key. With PostgreSQL, scheduled backups are `pg_dump` archives. See [Storage, S3 and backups](https://docs.flowplan.org/en/storage-and-backups).

</details>

<details>
<summary><b>How do I move to another server?</b></summary>

Start a fresh installation on the new server and use **Settings → Instance → Storage & backup → Move instance**: the old instance hands out a one-time move token, the new one pulls the database, uploads and key files server to server, and the downtime is only the final sync, usually minutes. Without that, copy the data volume to the new host and start the same image there, or – with S3 – start with the same `S3_*` variables and an empty volume; Litestream restores the database. See [Moving an instance](https://docs.flowplan.org/en/move-instance) and [Restore](https://docs.flowplan.org/en/storage-and-backups#restore).

</details>

<details>
<summary><b>Is there AI, and where does my data go?</b></summary>

Only if an admin switches it on, and then per feature and per person. With [Ollama](https://ollama.com) on your own server nothing leaves it; with OpenAI, Anthropic, Gemini or another OpenAI-compatible service, the selected text and – where you ask for it – the page go to that provider. Every AI panel names the provider, and the AI never reads more than you may see. See [AI](https://docs.flowplan.org/en/ai-writing#where-your-data-goes).

</details>

<details>
<summary><b>Can I use single sign-on?</b></summary>

Yes: OpenID Connect (Keycloak, Authentik, Zitadel, Entra ID …) with groups mapped to roles and workspaces, sign-in against LDAP or Active Directory, and SCIM provisioning. Passkeys and two-factor sign-in work with or without SSO. See [Sign-in](https://docs.flowplan.org/en/sign-in).

</details>

## Development

Node.js 24 or newer (the Docker image and CI use Node 26).

```sh
npm ci
cp .env.example .env.local
npm run dev        # http://127.0.0.1:3000
```

Development mode also offers **Open local workspace**, a shared local example account. Production mode has no such access.

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run typecheck` | TypeScript |
| `npm test` | Core tests (Node test runner, temporary data directories that are removed afterwards) |
| `npm run test:e2e` | Browser tests (Playwright, desktop and mobile); start a server with its own `FLOWPLAN_DATA_DIR` and set `TEST_BASE_URL` |
| `npm run build:e2e` | Production build for the browser tests in `.next-e2e` (its server takes the demo sign-in; never in an image). Then `TEST_SERVERS=3 FLOWPLAN_DATA_DIR=/tmp/flowplan-inline-e2e.local npm run test:e2e` starts 3 servers of it, one per worker |
| `npm run check:standalone` | Runs the standalone build like the container and checks health, persistence and restore |
| `npm run quality` | Accessibility and performance budgets on the production build: sign-in and a seeded workspace at 1280 and 390 px – no serious axe findings, nothing focusable inside `aria-hidden`, no horizontal scrolling, JavaScript (gzip) and LCP within budget |
| `npm run test:visual` | Screenshots of key screens against the baselines in `tests/visual/__screenshots__` (`npm run test:visual:update` writes new ones); not part of `npm test` |
| `npm run gallery` | The UI gallery: every page, dialog, menu and popover as screenshots on one page (desktop and phone, light and dark). Rebuilt every night from main at [gallery.flowplan.org](https://gallery.flowplan.org), with what changed since the night before; see [CONTRIBUTING.md](CONTRIBUTING.md#ui-gallery) |

Stack: Next.js 16 (App Router), React 19, TypeScript, SQLite (`node:sqlite`) or PostgreSQL (`pg`), TipTap/ProseMirror with Yjs, Zod and Playwright. The documentation's content lives in `docs/` of this repository and changes together with the code; its site is [flowplan-docs](https://github.com/yannicschuller/flowplan-docs) (docs.flowplan.org), the website in [flowplan-website](https://github.com/yannicschuller/flowplan-website) (flowplan.org), the desktop apps in [flowplan-desktop](https://github.com/yannicschuller/flowplan-desktop); this repository contains the app, the Helm chart (`deploy/helm`) and the n8n node (`integrations/n8n`).

## Community

Questions, ideas, show-and-tell or just a hello: join the **[Flowplan Discord](https://discord.gg/bCEdB6MPrR)**. Bugs and feature requests are best filed as [GitHub issues](https://github.com/yannicschuller/flowplan/issues), so nothing gets lost. Is flowplan.org down or slow? The [status page](https://status.flowplan.org) shows disruptions and maintenance.

### Featured on

Flowplan is listed on these sites – reviews and votes there help others find it.

<p>
  <a href="https://www.producthunt.com/products/flowplan-2/reviews/new?utm_source=badge-product_review&amp;utm_medium=badge&amp;utm_source=badge-flowplan-2"><picture><source media="(prefers-color-scheme: dark)" srcset="https://api.producthunt.com/widgets/embed-image/v1/product_review.svg?product_id=1357090&amp;theme=dark"><img src="https://api.producthunt.com/widgets/embed-image/v1/product_review.svg?product_id=1357090&amp;theme=light" alt="Flowplan on Product Hunt" height="48"></picture></a>
  <a href="https://alternativeto.net/software/flowplan/about/?utm_source=badge&amp;utm_medium=referral"><picture><source media="(prefers-color-scheme: dark)" srcset="https://alternativeto.net/static/badges/badge-compact-dark.svg"><img src="https://alternativeto.net/static/badges/badge-compact-light.svg" alt="Flowplan on AlternativeTo" height="48"></picture></a>
  <a href="https://www.opensourcealternatives.to"><img src="https://www.opensourcealternatives.to/badge-osa.svg" alt="As seen on Open Source Alternatives" height="48"></a>
</p>

### Help translate

Flowplan speaks German and English natively; every other language is a JSON catalogue in [`locales/`](locales) that maps the English text to its translation – a missing entry simply shows English, so a language can grow step by step. Pick up an existing catalogue or start a new one: [Adding a language](https://docs.flowplan.org/en/languages#adding-a-language) explains it in a few steps, and any translation tool that understands JSON works.

<!-- i18n:start -->
| Language | Code | Translated | Coverage |
| --- | --- | ---: | --- |
| 🇩🇪 Deutsch (in the code) | `de` | 24,068 / 24,068 | ![100 %](https://img.shields.io/badge/100%25-2ea44f?style=flat-square) |
| 🇬🇧 English (in the code) | `en` | 24,068 / 24,068 | ![100 %](https://img.shields.io/badge/100%25-2ea44f?style=flat-square) |
| 🇺🇸 English (US) (in the code) | `en-US` | 24,068 / 24,068 | ![100 %](https://img.shields.io/badge/100%25-2ea44f?style=flat-square) |
| 🇪🇸 Español | `es` | 24,068 / 24,068 | [![Español](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=es)](https://translate.flowplan.org/c/flowplan-web/es) |
| 🇫🇷 Français | `fr` | 24,068 / 24,068 | [![Français](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=fr)](https://translate.flowplan.org/c/flowplan-web/fr) |
| 🇮🇳 हिन्दी | `hi` | 24,068 / 24,068 | [![हिन्दी](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=hi)](https://translate.flowplan.org/c/flowplan-web/hi) |
| 🇰🇷 한국어 | `ko` | 24,068 / 24,068 | [![한국어](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=ko)](https://translate.flowplan.org/c/flowplan-web/ko) |
| 🇵🇱 Polski | `pl` | 24,068 / 24,068 | [![Polski](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=pl)](https://translate.flowplan.org/c/flowplan-web/pl) |
| 🇵🇹 Português (Portugal) | `pt` | 24,068 / 24,068 | [![Português (Portugal)](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=pt)](https://translate.flowplan.org/c/flowplan-web/pt) |
| 🇧🇷 Português (Brasil) | `pt-BR` | 24,068 / 24,068 | [![Português (Brasil)](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=pt-BR)](https://translate.flowplan.org/c/flowplan-web/pt-BR) |
| 🇨🇳 简体中文 | `zh` | 24,068 / 24,068 | [![简体中文](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=zh)](https://translate.flowplan.org/c/flowplan-web/zh) |
| 🇷🇺 Русский | `ru` | 24,068 / 24,068 | [![Русский](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=ru)](https://translate.flowplan.org/c/flowplan-web/ru) |
| 🇹🇼 繁體中文 | `zh-Hant` | 24,068 / 24,068 | [![繁體中文](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=zh-Hant)](https://translate.flowplan.org/c/flowplan-web/zh-Hant) |

Help translate on [translate.flowplan.org](https://translate.flowplan.org) – sign in with GitHub; every change arrives as a pull request.

<sub>Generated from `locales/` with `npm run i18n:readme`; the badges show the current state on translate.flowplan.org.</sub>
<!-- i18n:end -->

### Contributors

<!-- contributors:start -->
<p>
  <a href="https://github.com/yannicschuller" title="yannicschuller"><img src="https://github.com/yannicschuller.png?size=96" width="48" height="48" alt="yannicschuller"></a>
  <a href="https://github.com/timthinks" title="timthinks"><img src="https://github.com/timthinks.png?size=96" width="48" height="48" alt="timthinks"></a>
  <a href="https://github.com/Leo-Isaia" title="Leo-Isaia"><img src="https://github.com/Leo-Isaia.png?size=96" width="48" height="48" alt="Leo-Isaia"></a>
  <a href="https://github.com/hilsonp" title="hilsonp"><img src="https://github.com/hilsonp.png?size=96" width="48" height="48" alt="hilsonp"></a>
  <a href="https://github.com/yashha" title="yashha"><img src="https://github.com/yashha.png?size=96" width="48" height="48" alt="yashha"></a>
  <a href="https://github.com/erykosky" title="erykosky"><img src="https://github.com/erykosky.png?size=96" width="48" height="48" alt="erykosky"></a>
  <a href="https://github.com/duyananbryce" title="duyananbryce"><img src="https://github.com/duyananbryce.png?size=96" width="48" height="48" alt="duyananbryce"></a>
  <a href="https://github.com/pr4j3sh" title="pr4j3sh"><img src="https://github.com/pr4j3sh.png?size=96" width="48" height="48" alt="pr4j3sh"></a>
  <a href="https://github.com/franciscorcastro" title="franciscorcastro"><img src="https://github.com/franciscorcastro.png?size=96" width="48" height="48" alt="franciscorcastro"></a>
  <a href="https://github.com/scudong" title="scudong"><img src="https://github.com/scudong.png?size=96" width="48" height="48" alt="scudong"></a>
</p>
<!-- contributors:end -->

### Star history

<a href="https://www.star-history.com/#yannicschuller/flowplan&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=yannicschuller/flowplan&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=yannicschuller/flowplan&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=yannicschuller/flowplan&type=Date" />
  </picture>
</a>

## Support Flowplan

Flowplan is built in spare time. If it is useful to you, [sponsoring on GitHub](https://github.com/sponsors/yannicschuller) helps pay for servers and the Apple developer account – and buys time for new features. Not the sponsoring kind? Starring the repository, reporting bugs, [translating](#help-translate) and telling others about Flowplan help just as much. Thank you!

## Contributing, security and licence

Contributions are welcome – see [CONTRIBUTING.md](CONTRIBUTING.md). Please report security issues privately as described in [SECURITY.md](SECURITY.md).

Flowplan is free software under the [GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service, you must make its source code available to its users. The n8n node in `integrations/n8n` is MIT-licensed, as n8n requires for community nodes.

---

<div align="center">
<sub>Free software under the <a href="LICENSE">GNU AGPL-3.0</a> · made with ♥ in Germany by <a href="https://yannicschuller.de">Yannic Schuller</a> · <a href="https://github.com/sponsors/yannicschuller">♥ Sponsor</a></sub>
</div>
