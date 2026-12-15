---
keywords: hosted, Hetzner, inactive accounts, account deletion, Flowplan Cloud, cloud, app.flowplan.org, SaaS, hosting, data location, Germany, GDPR, backup, plans, pricing, Free, Plus, Pro, Team, limits, storage, AI quota, Creem, Anthropic, export, move to self-hosting, cancel
---

# Hosted Flowplan

At [app.flowplan.org](https://app.flowplan.org) we run Flowplan for you: nothing to install, with the same features as a server of your own.

## What you get

- **The same Flowplan.** Every feature is there without a paid plan too; the plans only add resources. Self-hosting stays free and complete ([Installation](/installation)).
- **Updates and backups are included.** You don't run a server, so the pages under "Running Flowplan" don't apply to you.
- **Start right away:** open [app.flowplan.org](https://app.flowplan.org) and choose **Create account** ([First steps](/first-steps)). The [desktop app](/desktop-app) and the [apps for iPhone, iPad and Android](/mobile-apps) suggest `https://app.flowplan.org` on their first start.

## Where your data is

- **Servers in Germany:** the hosted service runs at Hetzner in a data centre in Germany; the backups are in Germany too, kept apart from the server in Hetzner's Object Storage.
- **What is stored:** your account (name, e-mail address, the password only as a secure hash, passkeys), your content (pages, databases, comments, files) and usage data such as sign-ins, sessions, the activity log and versions. It is stored on our servers and in our backups.
- **No tracking, no advertising:** no analytics in the app, and no data is passed on for advertising.
- **AI only when you turn it on:** the AI features of the hosted service use Claude by Anthropic.
- **Payments** go through Creem (Armitage Labs OÜ, Tallinn, Estonia) as the merchant of record. The billing service stores no payment details and never sees your content: it only finds your account by e-mail address and sets or removes your plan's group in Flowplan.
- The details – legal bases, processors, how long things are kept, your rights – are in the [privacy policy](https://flowplan.org/datenschutz) and in the [terms of the plans](https://billing.flowplan.org/terms).

## Backups of the hosted service

- **Continuously and daily:** the database is backed up continuously, plus a full copy every day. The last seven daily copies are kept.
- **Separate and encrypted:** the backups are not on the server itself but in Hetzner's Object Storage in Germany. The copies are encrypted before they leave the server.
- **For the service as a whole:** the backups are there to restore the service after an outage, not single pages. If you have your account deleted, your personal data is deleted, and the backups are overwritten within their retention period.

For your own mistakes you don't need us: deleted pages wait in the trash, and every page keeps its [version history](/import-export-versions#version-history). If you want a copy of your own, export your workspace now and then (below) – the [offline copy](/storage-and-backups#offline-copies-are-not-a-backup) on your devices is not a backup.

## Unused accounts

So that abandoned accounts don't pile up, the hosted service cleans up accounts nobody uses:

- **After 90 days without signing in**, an account goes dormant: your content stays. Sign in and confirm the link we e-mail you, and it is active again.
- **After 120 days without any use**, it is deleted. You get an e-mail 14 days and 3 days before, naming the date and with a link to keep your account.

Deletion works like [deleting your account](/sign-in): your personal data is deleted, and contributions to shared workspaces remain without your name. If you won't use Flowplan for a while and want to keep your content, [export it](#export-and-moving-to-your-own-server) first.

## Plans and limits

The plans extend **resources**: file storage, the size of single uploads, the monthly AI quota (counted in tokens) and the available AI models. There is **Free** and the paid plans **Plus**, **Pro** and **Team**, plus a **storage add-on**. The current prices and limits are on the [pricing page](https://billing.flowplan.org/pricing).

- **Your usage:** **Settings → Storage & AI** shows storage and AI usage and where your limits come from ([Storage & AI in the settings](/account-limits#storage-ai-in-the-settings)).
- **AI quota used up:** Plus and Pro continue with the smallest model; on Free, AI pauses until the next month.
- **Over the storage limit:** nothing is deleted. Your files stay readable and downloadable; only new uploads are blocked until you are below the limit again.
- **Paying and cancelling:** monthly or yearly through Creem's checkout, in euros or US dollars with your country's VAT. You can cancel at any time to the end of the paid period; then the free limits apply. If a payment fails, the plan stays active for seven days. Plus can be tried once per account without payment details.
- **Team:** one person buys seats and hands them to Flowplan accounts by e-mail; a seat applies once the invited person agrees.

## Export and moving to your own server

Your content is yours – you can take it with you at any time:

::: steps

1. In the hosted Flowplan, download **Settings → Import & export → Export → Workspace as ZIP** – for every workspace you want to move.
2. [Install Flowplan](/installation) on your own server and create the first account.
3. There, under **Settings → Import & export**, choose **Backups → Restore a Flowplan archive**. The content comes back as a copy in new private spaces ([Content archive](/import-export-versions#content-archive)).

:::

- The archive holds what **you** may see: pages, databases with views and records, documents, comments, versions, templates, tags and files. Other people's private spaces and records stay out – they export their own.
- **Accounts are not part of it:** invite the other people to your instance again and share the spaces with them; imported spaces are private, and share links and forms are not active yet.
- For readable copies outside Flowplan – Markdown, PDF, Word, e-book – see [Export](/export).
- To leave for good, delete your account under **Settings → Account & security → Delete account** ([Sign-in](/sign-in)). Your personal data is deleted; contributions to shared workspaces remain without your name.
