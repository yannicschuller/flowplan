---
keywords: chat, channel, channels, channel settings, channel admin, announcement channel, slow mode, threads only, export, direct message, DM, thread, mention, @channel, reaction, emoji, pinned, send later, remind me, read receipts, upload file, presence, online, away, status, do not disturb, quiet hours, call, voice room, voice channel, video clip, clip, video message, retention, typing indicator, is typing, Teams, Slack, Slack import, Slack export, message, messages, messenger, Mattermost, Rocket.Chat, incoming webhook, Slack webhook, Alertmanager, Uptime Kuma
---

# Chat

Channels in spaces, direct messages and threads – with the space's permissions, no permission model of its own.

{{screenshot:chat-general-desktop}}

## Switching chat on {since=0.14.0}

Chat is an optional building block and starts switched off in every workspace. Owners switch it on under **Settings → Workspace → Features**. The sidebar then shows **Chat** – with [sidebar tabs](/pages-and-spaces#tabs-in-the-sidebar) as a tab with a filter and **Unread first** {since=0.14.3}.

- Only members of the workspace see the chat. Guests, people with a share link and page guests have no chat.
- Administrators choose under **Settings → Instance → Features** whether new workspaces start with chat on, and switch it on in all existing workspaces with **Switch on now**. Owners can switch it off again afterwards.

## Channels {since=0.14.0}

Every space has its **General** channel. Whoever may edit the space creates more channels: in the sidebar with **+ → New channel**, or on the **Chat** overview.

- **Public channels** can be read by everyone who may read the space. Whoever may comment may write – in Flowplan that is everyone who reads the space.
- **Private channels** are seen by their members only. Members add more people who may read the space; whoever may edit the space removes people. Everyone can leave a private channel.
- The gear in the channel's header opens its [settings](#channel-settings). Deleting it – with all its messages – is for whoever manages the space. **General** can't be renamed, archived, made private, left or deleted.

A channel opens like a page: in the main area, with ⌘/Ctrl+Shift-click in the split view, with the middle mouse button in a new tab.

## Channel settings {since=0.14.0}

The gear in a conversation's header opens its settings in five sections; on a phone they are tabs at the top. What you may not change, you only see. Single settings save at once ("Saved"); name, topic and description together with **Save**.

{{screenshot:chat-channel-settings-desktop}}

**Channel admins** are the people who manage the space, whoever created the channel, and anyone a channel admin promotes under **Members → Make admin**. They set the permissions, the visibility and the retention, and may always write.

| Section | What you set there |
|---|---|
| **General** | Name, icon (an emoji instead of #), topic and a longer description – people who may edit the space and channel admins. **Public** or **Private** (channel admins): when a channel turns private, everyone who has opened it becomes a member. A **linked page** shows as a bookmark in the channel's header – only for people who may read the page. At the bottom the danger zone with **Archive** and **Delete**. |
| **Members** | Who is in the channel and who is a channel admin. In private channels, add and remove people. **Leave** a public channel: it disappears from your sidebar and only notifies you of personal mentions; you join it again from the **Chat** overview. |
| **Permissions** | Who writes new posts: **Everyone with access**, **Editors only** or **Channel admins only** (an announcement channel – the others read and react). **Replies in threads only**: replies go only into threads, never also to the channel; then everyone replies in threads, even when new posts are limited. **Slow mode**: at most one message per person in 10 seconds to one hour. Who uses **@channel** and who **starts calls** (everyone, editors or nobody) – whoever reads the channel can still join a running call. **Voice room** turns the channel into a [voice room](#voice-rooms). {since=0.14.0} |
| **Notifications** | Your level (see [Notifications](#notifications)), muted for **1 hour** or **Until 8:00 tomorrow**, **Show when I'm typing** and, in direct messages, read receipts. |
| **History** | The channel's [retention](#retention) and the **export** of its history as Markdown or JSON. |

The composer tells you when you may not write new posts or slow mode applies. The same rules hold for the API, for MCP and for messages sent later.

## Direct messages {since=0.14.0}

**+ → New direct message** opens a conversation with up to eight other members of the workspace. With the same people you always land in the same conversation. Direct messages belong to the workspace you open them in.

## Writing {since=0.14.0}

The field understands Markdown like the editor: `**bold**`, `_italic_`, `` `code` ``, lists, quotes, code blocks and links. **Enter** sends, **Shift+Enter** starts a new line, ⌘/Ctrl+B and ⌘/Ctrl+I format the selection.

- **@** opens the list of the conversation's people; **@channel** reaches everyone who reads the channel.
- **#** links a page or a record. Whoever may not read the page sees "No access" instead of its title – a link never gives away the title of a page someone can't open.
- The paper clip attaches files from the media library. The file isn't copied: whoever may read the conversation sees it there.
- **Upload** in the same window uploads files from your device straight into the conversation. Until you send the message only you see them, then everyone who may read the conversation. Deleting the message deletes the file too. Uploaded files count towards the storage and show in the [media library](/media-library) under their conversation.
- Paste or drop files and screenshots into the field (not in encrypted spaces); pictures show a clickable preview. {since=0.17.0}
- The camera **Record a clip** records a short video and attaches it, see [Video clips](#video-clips). {since=0.14.0}
- The clock next to **Send** sends the message later: pick a time up to a year ahead. Scheduled messages are listed above the field and can be taken back. They go out in your name, if you may still write there.

Unsent text (no attachments) stays on the device for 30 days, or until you sign out – never in encrypted spaces. {since=0.17.1}

## Reading and unread {since=0.14.0}

Older messages load as you scroll up. A **New** line sits above the first unread message; what you saw down to the end counts as read. New messages, edits and reactions appear at once.

The sidebar shows what waits for you per conversation: a number for mentions (in direct messages and channels set to **All messages** for every new message), a dot for new messages without a mention. With the **Chat** section folded, the total shows at its title, with tabs on the **Chat** tab {since=0.14.3}.

While someone is writing, "Olga is typing …" shows under the conversation (and in the thread) – only names, never text; to hide it, switch off **Show when I'm typing** in a conversation's gear. {since=0.14.0}

## Working with messages {since=0.14.0}

Hovering a message, or reaching it by keyboard (<kbd>↑</kbd>/<kbd>↓</kbd>, <kbd>Enter</kbd>) {since=0.17.2}, shows its tools: **React**, **Reply in thread** and **⋯**.

| In the **⋯** menu | What happens |
|---|---|
| **Edit** | Your own messages stay editable for good; they then show "(edited)". |
| **As a task** | A record in your capture database with the text and a link back to the message – without one, Flowplan asks for one. |
| **As a page** | A document in the channel's space with the text and a link back. |
| **Remind me later** | In one hour, three hours, tomorrow or next Monday at 9:00 a reminder arrives in your inbox. |
| **Pin** | The message joins the pinned messages (the pin in the conversation's header). |
| **Copy link** | A link to this message. |
| **Delete** | Your own messages; whoever manages the space deletes others' too. The place stays as "This message was deleted", the thread stays. |

What was made shows as a link below it.

## Threads {since=0.14.0}

**Reply in thread** opens the thread beside the conversation, on a phone in its place. Replies show only there unless you tick **Also send to channel**. Whoever wrote there is notified of new replies.

## Notifications {since=0.14.0}

Direct messages and mentions notify you; channels are quiet by default. The bell in a conversation's header sets it for you:

- **All messages** – every new message notifies you.
- **Mentions only** – the default for channels.
- **Muted** – nothing at all, not even mentions.

In the [channel settings](#channel-settings) you can also mute a conversation for an hour or until 8:00 tomorrow; afterwards your level applies again.

How notifications reach you (inbox, push, e-mail) is set as usual under [Notifications](/notifications). Chat messages come by push only by default, mentions also into the inbox.

In the [apps for iPhone, iPad and Android](/mobile-apps), **Reply** answers a message right from its notification – into its thread if it was a reply there. On Android, **Share** in another app also offers your conversations: text, links and files become a message there. The [desktop app](/desktop-app#calls-in-the-desktop-app) shows chat messages and mentions as notifications, except during do not disturb and quiet hours.

## Presence and status {since=0.14.0}

A dot next to a name shows who is around – in the sidebar's direct messages, in the header of a direct message, in the people lists and in the picker after **@**:

| Dot | Meaning |
|---|---|
| green | **Online** – Flowplan is open and the person is working in it. |
| orange ring | **Away** – Flowplan is open but untouched for a few minutes, or the person was here recently. |
| red | **In a call** (or in a meeting). |
| empty ring | **Offline**. |
| red edge | **Do not disturb**. |

Only workspace members see this, and only the state – no pages, no calls. Presence is not stored.

**From calendars** {since=0.16.0}: someone busy shows as **In a meeting until 15:00**, someone out of office as **Away until …** (a filled orange dot) – from meetings, connected calendars and calendar records, never with a title. A status you set wins; turning off **Show when I'm busy in finding a time** hides it.

**Your status** (the smiley in the **Chat** section, or **Status** on the overview) sets an emoji with a short text, such as “🌴 On holiday”, with an end if you like. There you also set:

- **Do not disturb** from 30 minutes until tomorrow morning: no push notifications, calls ring without a sound and without a push. Your inbox still collects everything.
- **Quiet hours every day**, say from 22:00 to 7:00 in your time zone – do not disturb applies by itself then.

## Calls in conversations {since=0.14.0}

With the [Calls](/calls) building block on as well, the phone in the header of a channel or direct message starts a call ([Calls in the chat](/calls#calls-in-the-chat)). In a direct message it rings for everyone else; in a channel there is only a notice, and it rings for the people you mention with **@** in the announcement. While the call runs, **Call running** with **Join** shows above the messages. The call's chat writes into the conversation.

The phone next to **Your status** in the sidebar opens the **call log** with past and missed calls; a missed call also comes as a notification ([Who was there](/call-features#who-was-there)). {since=0.14.0}

A call at a set time with an invitation, an agenda and minutes is a [scheduled meeting](/scheduled-meetings); calls with more than twelve people, recordings and webinars need a [media server](/media-server). {since=0.14.0}

## Voice rooms {since=0.14.0}

A voice room is a channel whose call is always open, like a voice channel on Discord. Switch on **Voice room** when you create the channel, or later under **Permissions** (channel admins).

- The phone next to the channel in the sidebar, or **Join** above its messages, takes you straight into the call – nothing rings, nothing is announced.
- Who is in it shows live under the channel in the sidebar. The channel keeps its chat.
- Who starts the call follows **Start calls**; while people are in it, everyone who reads the channel may join. When the last person leaves, the call ends and the room stays.

## Video clips {since=0.14.0}

**Record a clip** in the composer records your camera, your screen or both, up to five minutes. After the preview choose **Record again** or **Attach clip**. A clip is a file of the conversation – same rights, same storage as any upload – and plays at 1× to 2×. With a local transcription service it gets a transcript below the player, and the [search](#search) finds it by its words. More in [Calls](/calls#video-clips).

## Read receipts {since=0.14.0}

In direct messages, **Seen** shows below your last message once the others have read it. The gear of a direct message switches **Read receipts** off – for all your direct messages and both ways: the others don't see what you read, and you don't see it of them either.

## Search {since=0.14.0}

The quick search (⌘/Ctrl+K) shows hits in chat messages as their own **Chat** group below the pages – with channel, person and time. A click jumps to the message. It finds only what you may read. Messages with a [video clip](#video-clips) are also found by the words in its transcript. {since=0.14.0}

## Encrypted spaces {since=0.14.0}

In [end-to-end encrypted spaces](/encrypted-spaces) your browser encrypts messages and channel names with the space's key; the server only sees ciphertext. Unlock the space to read and write. There:

- no search, no tasks or pages made of messages, no access through MCP;
- no files from the media library, no uploads into the chat, no channel topic, description or icon, no export;
- a call's chat stays ephemeral there, as on pages;
- notifications only say "New message".

## Incoming webhooks (Slack-compatible) {since=0.15.0}

Monitoring, CI and backup tools post to a channel through an **incoming webhook** (anything that notifies Slack). Channel admins create one under the gear → **Webhooks** with a name and copy its address, shown only once. **Regenerate** gives a new address (the old one stops), **Revoke** ends it; the list shows the last use. Its messages carry the webhook's name and a **Webhook** badge; mentions and @channel stay plain text and notify nobody. Not in encrypted spaces. Format, limits and examples: [Incoming chat webhooks](/api-and-webhooks#incoming-chat-webhooks).

## Retention {since=0.14.0}

Under **Settings → Workspace → Features**, owners set with **Keep chat messages** how long the workspace keeps them: unlimited (the default), 30 or 90 days, half a year, one, two or five years – via the API any number of days (`chat.retention`). Members see the setting. Channel admins can shorten it per channel under **History**. Older messages are deleted automatically, with the files uploaded into them; a thread only once its last reply is that old too. The workspace's archive export contains the readable channels with their uploaded files, not the direct messages and nothing of encrypted spaces.

**History → Export** downloads a conversation's history – as Markdown for reading (replies quoted under their message) or as JSON with people, times, threads, file names and reactions. Everyone who may read the conversation may do so; mentions and page links appear as they may see them. Conversations of encrypted spaces can't be exported, since the server can't read their messages.

## Importing from Slack {since=0.14.0}

Owners bring in a Slack workspace under **Settings → Workspace → Import & export → Import a Slack export**. You create the export in Slack under **Workspace settings → Import/Export Data → Export**. The ZIP may be at most 500 MB; the operator changes that with `FLOWPLAN_SLACK_IMPORT_MAX_MB`.

1. **Choose ZIP**: Flowplan checks the export and shows its conversations and people.
2. Pick the **target space** (not an encrypted one) and tick the conversations to bring along.
3. Under **Match people** Flowplan matches Slack people to members by e-mail address. You can pick another member or **No account**.
4. **Import**: the import runs in the background and ends with a summary.

What it becomes:

- Public channels become channels in the target space, private channels private channels with their matched members. If the name is taken there, the channel is called "Name (Slack)".
- Direct and group messages (only in an export of all conversations) become direct messages when everyone in them is matched – otherwise they are skipped.
- Messages keep their time and order, threads stay threads, reactions of matched people stay reactions. Formatting, mentions, links and emoji are carried over.
- Whoever has no account shows as "Name (Slack)" – Flowplan creates no accounts.
- Files sit behind a sign-in at Slack and come as links. If the ZIP contains the files, they become files of the conversation.
- Nobody is notified, the imported history counts as read. What the [retention](#retention) would delete at once is not imported.
- A second import of the same or a newer export brings in only what is new.
