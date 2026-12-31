---
keywords: features, modules, switch off, disable, instance, workflows, AI, flashcards, forms, background jobs, admin, comments off, disable comments, turn off comments, no comments
---

# Features of this instance

Under **Settings → Instance → Name & version → Features → Features of this instance** you switch features off for the whole instance – the same list as in [Show and hide features](/settings#show-and-hide-features). Unlike there, the feature is then not only hidden but off. Flowplan asks before switching one off.

## Switching off and on again {since=0.11.0}

- **Hidden for everyone**, whatever they chose themselves. In their own settings the switch is off, locked and says **Switched off by the administration**; the same goes for **Features for new accounts**.
- **The server refuses it:** new pages of that kind, its commands, the matching API routes and MCP tools answer 403 with "… switched off on this instance". MCP clients are not even offered the feature's tools.
- **No background work:** whatever runs in the background for the feature pauses – every round checks the setting again, in cluster mode on every instance.
- **What exists stays unchanged:** pages of that kind still show in the sidebar, the search and the trash and open read-only, with the notice **Switched off on this instance**. Renaming, moving, deleting, restoring, exports and backups work as always.
- **Public links** to such pages show "not available".

Switch the feature on again and everything is as before: nothing was deleted or rebuilt. Every change is in the [activity log](/administration#activity-log) (`admin.modulesOff`, such as "off: workflows").

| Feature | Switched off |
| --- | --- |
| Flashcards | No flashcard commands and no studying (shared links included); existing **Study** views show a notice, cards and progress stay. The daily study reminder pauses. |
| Whiteboards, notebooks, dashboards | No new pages of that kind, existing ones read-only; whiteboard templates, racks and facilitation as well as live editing through links are locked. |
| Journal | No new journals and no journal commands; the journal and its day pages read-only. |
| Workflows | No new workflows and no runs. The queue and the schedules do not run, events are not recorded (nothing piles up for later) and webhooks answer 403. What was already queued carries on once switched on; of a missed schedule at most the latest slot runs then, as after a restart. |
| draw.io | The draw.io editor no longer opens; existing diagrams stay in the pages as pictures. |
| AI | Like the master switch under **Settings → Instance → AI**: no AI feature, on-device included. AI properties, the queue and the semantic index pause and are worked off once switched on. |
| More views | No new views of these types; existing ones stay as they are. |
| Forms | Every form is closed – public ones too – with a notice that forms are switched off on this instance; the **Form** view shows a notice, answers stay. |
| Meetings | Nothing is recorded, transcribed or summarised, meeting reminders pause. Kept audio can still be deleted and is still removed once its retention ends. |
| PDF annotation | No new annotations on PDFs; existing ones stay visible and are exported. {since=0.13.0} |
| Calendar sync | No calendar subscriptions, no CalDAV and no calendar sync; subscription links and CalDAV answer "not found", the sync pauses. Goes off with **More views**. {since=0.13.0} |
| Time tracking | No time entries and no time reports; existing times stay in the records. {since=0.13.0} |
| Publishing & public links | Nothing new is published or shared by link; published pages, protected links and public forms are not reachable until you switch it on again. Internal forms stay. {since=0.13.0} |
| Marketplace & plugins | No marketplace and no new block extensions; existing extensions are not loaded. {since=0.13.0} |
| Chat | No new messages, channels or direct messages, also through the API and MCP; what exists stays readable. {since=0.14.0} |
| Calls | Nobody starts or joins a call – the server refuses every join. Guest links go off with it. {since=0.14.0} |
| Scheduled meetings | No meetings are planned or changed, also through the API and MCP; the response links in invitations stop working. Guest links go off with it. {since=0.14.0} |
| Guest links | No guest links; existing ones no longer lead into a call. {since=0.14.0} |
| Appointments | All booking pages answer like an unknown address and nothing new can be booked; what is booked stays as a meeting. {since=0.17.0} |
| Email | The mail client is off as with its own switch under **Mail**: no **Mail** tab, the server answers "not found" ([Mail client](/mail-client)). The mail stays with the mail provider, the vaults stay stored. {since=0.16.0} |

The instance has the same cards as your own settings ([Building blocks as cards](/settings#building-blocks-as-cards)); if something of a block exists on the instance, the question names how much. {since=0.13.0}

## Chat in new workspaces {since=0.14.0}

Chat, calls, scheduled meetings and guest links are off in every workspace until its owners switch them on ([Workspace features](/workspace-appearance#workspace-features)), and so are appointments {since=0.17.0}. For chat there are two shortcuts below the list:

- **Chat in new workspaces:** new workspaces have chat switched on from the start.
- **Switch chat on everywhere → Switch on now** switches it on in all existing workspaces. Owners can switch it off again afterwards.

Calls with more than twelve people, recordings and webinars need a [media server](/media-server) on the instance; STUN and TURN for calls behind strict firewalls are there under [For admins: STUN and TURN](/media-server#for-admins-stun-and-turn).

## With the assistant {since=0.13.0}

**Open assistant …** above the list asks what the instance is for, who can sign up and how many will use it, and proposes a set – with **Switch off for everyone** it applies here, with **Hide for new accounts only** to the features for new accounts. Protective settings to tick come with it; nothing changes until **Apply** ([Choosing features](/feature-assistant#for-the-whole-instance)).

## Switching comments off {since=0.12.4}

The same list has **Comments**. Unlike the other features, what exists does not stay readable – it goes out of sight for everyone:

- Nobody sees the **Text comments (n)** bar below documents, the speech bubble with the page's comments, highlighted passages, comments in the margin, the **Comments** section of records and comments on whiteboards; **Comment** is gone from every menu and from the toolbar.
- **The server takes nothing new:** new comments, replies, edits, reactions and **Resolve** answer 403 with "Comments are switched off on this instance." – through the API too. Replies from Slack and comments from the issue sync are not taken over, and the search finds no comments.
- **Share links:** **Read and comment** is no longer offered. Existing links of that kind only allow reading, and guest comments are hidden; links for editing stay, only without comments.
- **Everything stays stored:** comments, replies, reactions and attachments come back as soon as you switch comments on; existing links then allow commenting again.

People can also hide comments just for themselves ([Hide comments](/collaboration#hide-comments)).
