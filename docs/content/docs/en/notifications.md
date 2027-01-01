---
keywords: inbox, notification, push, e-mail, telegram, ntfy, matrix, gotify
---

# Inbox and notifications

What lands in the inbox and how you hear about it: by e-mail, as a push on phone and desktop or in Telegram, Gotify, ntfy and Matrix.

## Inbox

The **Inbox** collects:

- mentions,
- comments that concern you (see [below](#who-hears-about-comments)) and replies in text comments you took part in,
- [date reminders](/databases#date-reminders) – only for date fields you may see: when a read rule hides the field, no reminder can be set and an existing one stays silent; for repeating records, Flowplan catches up on missed occurrences for at most a year, {since=0.11.5}
- comments and records from guests via share links,
- pages and workspaces shared with you,
- requests to give someone access to a page you may share, and how your own were decided, {since=0.12.5}
- changes on pages you follow (you follow your own pages when creating them; the bell at the top right toggles following, on a phone **Follow** in the `⋯` menu),
- messages from automations.

### How the inbox is laid out {since=0.11.6}

Notifications are listed by day – **Today**, **Yesterday**, **This week**, **Older** – and within a day by type: first **Shares and approvals** (pages shared with you and approvals in workflows) and **Tasks**, then **Mentions**, **Comments**, **Security** and **System**. Each row shows who did what and where, and below it the first words of the comment, the task or the date. Unread ones have a blue dot. The texts appear in your language; notifications from before the update keep their previous text.

Where there is something to do, a button sits beside the row: **Reply** for comments, **Open task**, **Open record** for reminders, **Review** for a workflow approval and **View incident** for security incidents, which are marked **Warning** or **Critical**. Clicking the row also opens where it leads and marks it as read.

Similar notifications from the same day are collapsed into one row – several incidents of the same rule (“2 security incidents: Probing of addresses and IDs”) or several comments by one person on the same page. Click to expand; **Mark all of these as read** and **Remove all of these** act on all of them.

With a mouse, **Mark as read** / **Mark as unread** and **Remove** appear on hover; on phones and tablets they are in each row's `⋯` menu together with opening it. **Unread** shows only unread ones, **Mark all as read** reads everything. The number on the bell counts all unread notifications.

### Who hears about comments

A new comment – on a page, on a database record or as a new text comment – does not notify the whole workspace, only:

- who follows the page (whoever creates a page follows it automatically; for a record: who follows the database),
- the page's owner,
- for a record: who created it and the people in its person properties (such as **Assignee**),
- who already commented on the same page or record,
- who is mentioned in the comment with `@` – in page and record comments by full name or e-mail address (`@Anna Berg`). Someone mentioned who would be notified anyway gets a single notification, the mention.

Replies in a text comment reach everyone who has written in that thread and the people mentioned in it. The author and anyone who may not see the page or the record are never notified. To keep up with a page, follow it with the bell.

**By default** what concerns you directly – mentions, shared pages, comments, reminders – arrives in the inbox, as push, by e-mail and in connected [chat apps](#chat-apps). Guest comments come without e-mail and chat app. **Due tasks** {since=0.14.1}, **changes on pages you follow and automations only land in the inbox**, so that not every small edit triggers a notification or mail. Under **Settings → Notifications** this can be changed per kind and channel; **Reset to defaults** restores the initial state.

**Due today** {since=0.14.1} is no reminder: from 8 am, each open task from a document that is assigned to you and due today comes once, even without a reminder set. Its own setting **Due tasks** (the crossed-out bell next to it leads there) switches it off; by default it only goes to the inbox.

**Retention:** read notifications are deleted after 90 days, unread ones after a year; at most the newest 1,000 per person are kept. The inbox shows the newest 100 first; **Load older** fetches 50 more at a time.

**For administrators: security incidents of the instance.** Admins see their own row **Security incidents of the instance** among the notification kinds: what the [detection rules](/security-monitoring#security) find on the whole instance (password guessing, new admin rights, probing …). Each admin chooses the channels (all on by default) and **All incidents** or **Critical only**; every incident still shows under **Settings → Instance → Threats & incidents**, and the notification opens its page. The row **Security notices** is only about your own account (a new sign-in, a wrong journal PIN, a chat app switched off).

**For administrators: reports of public content.** {since=0.12.4} When someone reports public content through **Report content**, all admins get a notification of this kind (inbox, push and e-mail by default); a click opens the report ([Reports of public content](/content-reports)). Only admins see these rows. When your own content is restricted after a report, the reasons arrive as a **security notice**, by e-mail even if those e-mails are off.

**For administrators: [server warnings](/operations#server-warnings)** {since=0.16.1} come without e-mail, **critical** ones with.

Unread items are marked and can be filtered. A click opens the spot, for text comments the thread directly. Notifications without a page lead to their place in the app: a security incident to its page under **Settings → Instance → Threats & incidents**, a new sign-in to the signed-in devices, a chat app switched off to its connections – also when tapping the push notification and through the link in e-mails and chat apps.

### Notifications from workflows

[Workflows](/workflows) use two kinds of their own that you can switch off per channel under **Settings → Notifications**: **Messages from workflows** (what a workflow sends) and **Errors, pauses and approvals of workflows** – so you never miss an approval when you mute the messages. An approval notification opens the workflow page on the **Approvals** tab.

### Access requests {since=0.12.5}

When someone with read access asks for another person to be able to view a page ([Request access for someone](/sharing#request-access-for-someone)), everyone who may share the page gets a notification of the kind **Access requests for others** – by default in the inbox, as push, by e-mail and in chat apps. In the inbox, **Approve** and **Decline** sit right in the row; clicking the row opens the page with **Share page**. Once decided, the notification goes away for everyone, and whoever asked hears the outcome through the same kind.

### Study reminders {since=0.10.0}

The daily [study reminder](/flashcards-app#study-reminder) of flashcards is a kind of its own: **Study reminders**. By default it comes as **push** only – not into the inbox, not by e-mail and not in chat apps; unlike the other kinds, push does not hang on the inbox here. Switch the inbox on for it and it is listed there too. A tap opens **Study**. You set the time under **Study**, not here.

### Sound in the open app {since=0.11.0}

While Flowplan is open in the browser or the desktop app's window, a new notification plays a short, quiet sound – in one tab only, not for your own automations or workflows right after your change. Under **Settings → Notifications → Sound** choose **Off**, **Soft** (default), **Clear** or **Bell**; **Listen** plays it. The browser allows sound only after you clicked or typed in Flowplan once. In the desktop app with notifications on, the system notifications ring while the window is not in front; on the phone the push rings.

**Sound when ticking off tasks** (on by default) plays a short, quiet chime when you tick a task off under [My tasks](/tasks-in-documents) or in the start page's task widget. {since=0.14.0}

## E-mail

If a mail server is set up on the instance, unread notifications arrive by e-mail as a digest after ten minutes – one mail for everything that has piled up, each notification at most once. Under **Settings → Notifications**, the **E-mail** column can be switched on and off per kind. Invitations to a workspace and pages shared with you arrive by e-mail right away.

### Weekly digest

Under **Settings → Notifications → Weekly digest** you subscribe to an e-mail that arrives every **Monday at 7 am** in your time zone (your browser's time zone is saved when you switch it on):

- **Changed in pages you follow** – with the workspace and who changed it (changes of the last seven days, by others only),
- **Overdue tasks** and **Open tasks** – as in **My tasks**, across all workspaces.

**With a short AI summary of the changes** (only shown when [AI](/ai) is on for you) puts a few bullet points before the list. The AI only reads pages it may read for you, with your AI provider. If AI is off or the request fails, the e-mail comes as a plain list. If there is nothing to report in a week, no e-mail is sent. The digest needs a mail server to be set up.

## Push notifications

Under **Settings → Notifications**:

::: steps

1. **Enable push** – the browser asks for permission. This applies per device.
2. In the card **Notification kinds**, set the switches **Inbox**, **Push** and **E-mail** (if the instance sends any) per kind – every change is saved at once. On a phone every kind is a card of its own with labelled switches.
3. Use **Send test notification** to check that everything arrives (see [below](#test-notification)).

:::

Push notifications open the page concerned. No document content appears on the lock screen.

> [!NOTE]
> **iPhone and iPad** (iOS 16.4 or later): open Flowplan in Safari over HTTPS, **Add to Home Screen** and start it from that icon. Only there can push be enabled.

Signing out, the end of a session or a blocked account end the push subscription; enable it again after the next sign-in if needed.

In the [apps for iPhone, iPad and Android](/mobile-apps), notifications come through the app: it asks for permission after the first sign-in, and the number of unread ones shows on the app icon. **Notification kinds** apply there as well. These notifications are end-to-end encrypted and therefore show their text – the relay, Apple and Google cannot read it, see [Push relay](/configuration-ai-push#push-relay-and-end-to-end-encryption). They stack per chat or workspace {since=0.16.0}.

### Test notification

**Settings → Notifications → Channels → Send test notification** {since=0.14.1} immediately sends a notification "Test notification – everything works." to all your push targets: every browser with push enabled and every [app](/mobile-apps) with notifications allowed. It takes the same way as every notification – Web Push, the [push relay](/configuration-ai-push#push-relay-and-end-to-end-encryption) or Expo – but leaves nothing in the inbox. Tapping it opens these settings.

After at most ten seconds, each device is listed with the channel it went through (**Relay · end-to-end encrypted**, **Expo** or **Web Push**) and what happened:

- **Delivered** – handed to Apple, Google or the browser's push service. If nothing shows up anyway, check the device: are notifications allowed for Flowplan? An active Focus is mentioned.
- **Registration expired** – open the app once, it registers again. For a browser whose subscription expired, enable push there again.
- **Notifications turned off** – allow them in the app or in the device's system settings.
- **Push relay not set up, unreachable or instance not verified** – this concerns the instance, not your device; the message gives the reason (e.g. `PUSH_RELAY=off`, `APP_URL` without HTTPS, `/.well-known/flowplan-push` not reachable). See [Configuration](/configuration-ai-push#push-relay-and-end-to-end-encryption).
- {since=0.11.1} **The relay could not fetch the instance's keys** – the relay reads `/.well-known/flowplan-push` at `APP_URL` from the internet. It fails if the instance is only reachable on your own network, or if a login, IP allow-list or bot check of the reverse proxy sits in front of that path. Check it from outside, e.g. a phone on mobile data: the address must answer `200` with a small JSON document of public keys.
- **No devices registered** – enable push above or open the app and allow notifications.

The test only goes to your own devices, regardless of **Notification kinds** and Focus filters – the device's own permission and Focus still apply. At most five tests in ten minutes. The result never shows tokens or keys; administrators also see a diagnostics line with the relay address, whether `/.well-known/flowplan-push` is enabled and the instance's address (`APP_URL`).

> [!DESKTOP]
> The [desktop app](/desktop-app#notifications-in-the-desktop-app) has no Web Push. It asks for new notifications itself and shows them as system notifications, with the unread count on the app icon. There, **Settings → Notifications** shows a switch for the app's notifications instead of **Enable push**; **Do Not Disturb** and **All Profiles** are in the app's **Notifications** menu. **Notification kinds** apply here too: only kinds with push pop up.
>
> **Send test notification** misses the desktop app, which has **Test notification on this computer** (desktop 1.5.1+). On Windows, check **Settings → System → Notifications**. {since=0.15.0}

## Chat apps

Instead of (or besides) push and e-mail, notifications arrive right away in a chat app: **Telegram**, **Gotify**, **ntfy** or **Matrix**. Under **Settings → Notifications → Channels → Chat apps** you connect one target per service; which kinds arrive there you choose in the **Notification kinds** card, column **Chat apps**. By default these are mentions, shared pages, comments, reminders and security notices – not guest comments, changes on pages you follow or automations. What is switched off for the inbox does not reach the chat app either.

| Service | What you enter |
| --- | --- |
| **Telegram – the instance's bot** | Nothing: **Create a connection link**, open the link on the device with Telegram and tap **Start** (or send the bot `/start <code>`). The code is valid for 15 minutes and only once. Only available when the administration has set up a bot. |
| **Telegram – your own bot** | Bot token (from @BotFather), your chat ID (e.g. from @userinfobot) or `@channelname`, optionally your own API address – for a self-hosted Bot API server or a relay/proxy. Message your bot once so it may write to you. |
| **Gotify** | Server address and app token (create one in Gotify under *Apps*). Tapping the notification opens Flowplan. |
| **ntfy** | Server (empty: `https://ntfy.sh`), topic, optionally an access token or user and password. On ntfy.sh every topic is public – choose a name that is hard to guess, or your own server with authentication. |
| **Matrix** | Homeserver, room ID (`!abc:example.org`, in Element under *Room settings → Advanced*) and the access token of an account that is in the room – preferably a separate bot account. |

**Send test message** sends a message right away and shows the outcome: delivered, *Credentials refused (HTTP 401)*, *Not found (HTTP 404)* (address, topic, room or chat ID), *Server not reachable* or *Internal addresses are blocked*. **Change** starts with the stored details; an empty token field keeps the stored token. **Disconnect** deletes the connection with its credentials.

**What a message says:** as with push, the kind, a short excerpt of the notification and a link to the place. With **Include the text** off, only “New notification in Flowplan” with the link. Notifications from [end-to-end encrypted spaces](/encrypted-spaces) **always** arrive without content. Tokens or other secrets are never part of a message.

**Credentials** (bot, app and access tokens, passwords) are stored only encrypted, like other [stored secrets](/configuration-storage#stored-secrets), and never shown again – only “Token set (…abcd)”. Connecting and disconnecting appear under **Settings → Security check → Sign-ins & changes**.

**Delivery:** messages go through a queue like push and e-mail. If the service does not answer, Flowplan retries with growing pauses and gives up after six attempts; if the service throttles (HTTP 429), Flowplan waits as long as asked. At most 20 messages a minute go to one target. What you already read in the app is not sent any more. If the service refuses a target three times in a row (401/403/404 or a blocked internal address), **Flowplan switches it off** and tells you in the inbox; **Switch on again** resumes it once fixed.

**For administrators:** the switch **Operations alerts** sends failed backups, full storage, errors of background workers and many failed sign-ins (at most once a day per alert) to your chat apps – also without a webhook under [Monitoring](/administration#monitoring). Security incidents arrive through the row **Security incidents of the instance** of the notification kinds, not twice.

Which services and servers are allowed is up to the administration ([Settings → Instance → Chat apps](/administration#chat-apps)).
