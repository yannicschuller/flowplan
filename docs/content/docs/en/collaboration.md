---
keywords: comments, together, live, real time, mention, suggestions, hide comments, comments off, disable comments, remove comment bar
---

# Collaboration and comments

Several people write on the same page at the same time without overwriting each other. Comments, mentions and the inbox keep conversations next to the content.

**More on this topic:** [Chat](/chat) · [Calls](/calls) · [In a call: effects and privacy](/call-effects-and-privacy) · [Scheduled meetings](/scheduled-meetings) {since=0.14.0}

## Edit at the same time

- Documents and record contents are merged with Yjs (CRDT): every change is kept, even when two people type in the same paragraph.
- Changes reach the others within a fraction of a second: the server pushes every saved change right away to everyone who has the same document open (server-sent events). Only what changed is sent, not the whole document.
- **Coloured cursors and selections** with names show where others are writing; their movements arrive immediately too.
- The **sidebar, open databases and the inbox** stay current too, without reloading: when someone creates or renames a page, changes a record in the database you have open, or mentions you, you see it within a few seconds. The server only says *that* something changed – never titles or pages you may not see; your browser then fetches what changed with your permissions. Tabs share one connection. Without that connection (for example behind a proxy that buffers server-sent events), Flowplan syncs every 10 seconds as before. {since=0.11.0}
- Without a connection you keep working; changes are merged as soon as the network is back.
- Database changes are checked for version conflicts: if someone changed the same record in the meantime, your change is not silently written over it but refused, and you see the new state.
- Guests with an edit link also work live and see the members' cursors; members see the guests as "Guest · <link name>". Guest comments are only visible through [share links](/sharing#links-with-their-own-permissions), not on a page published on the web. {since=0.11.5}
- Whiteboards also have [live cursors](/whiteboard-collaboration#work-together) as in Miro.

## Suggest changes

The pen button **Suggest** in the toolbar turns on suggestion mode. Typing then does not change the text directly:

- **Inserted text** appears underlined in green, **deleted text** stays in place, struck through in red. Typing over a selection creates both.
- Deleting your own suggestion removes it completely.
- Above the text, a bar shows the number of open suggestions. Expanded, it lists each one with person and text; a click jumps to the spot. **✓** accepts a suggestion (the insertion stays, the deleted text disappears), **✗** rejects it. **Accept all** and **Reject all** settle everything at once.
- Suggestions are part of the document: they appear for everyone right away and stay saved until someone accepts or rejects them. Everyone who may edit the page can accept and reject.
- Formatting, paragraph breaks and moved blocks are applied directly even in suggestion mode; other people's changes never become your suggestions.
- Changes in **code blocks** are marked as suggestions too. When accepting or rejecting leaves a paragraph or list item completely empty (a suggested new paragraph rejected, a fully deleted one accepted), it disappears as well.
- **Suggestions by the AI:** in [Ask AI](/ask-ai), **Suggest as changes** puts the answer into the page as suggestions in the same way – with your name and "(AI)".

## Reactions

- **Comments**: below every page and record comment, the smiley adds a reaction (👍 ❤️ 🎉 😄 👀 ✅ 🙏 🔥). A click on an existing reaction joins it or takes your own back; the tooltip shows who reacted. Everyone who may see the page can react.
- **Paragraphs and headings**: selecting text or right-clicking in the text opens the text menu. At the top are the reactions for the paragraph, below them formatting (bold, italic, underline, strikethrough, highlight, code, link), **Comment** and **Copy**, in tasks also **Due date**. On a right click, **Cut**, **Copy** and **Paste** are in it as small icons. {since=0.15.0} The reactions sit as small pills on the block, are saved in the document and appear for everyone right away; a click on your own takes it back. Everyone who may edit can react. <kbd>Shift</kbd> + right-click brings up the browser's menu.
- Text comments have their own reactions in the thread.

## Follow pages

**Notify me** in a page's `⋯` menu (on a phone **Follow**) turns following on or off. {since=0.15.1} Whoever follows a page gets a notification as soon as someone else changes it – one per page, until you have looked at it again – and for every new comment on it (for a database: also on its records). With e-mail set up, it lands in the e-mail digest. Whoever creates a page follows it automatically. Under **Settings → Notifications**, the kind "Changes to pages you follow" can be switched off for inbox, push and e-mail separately.

## Who has seen the page?

The faces next to **Share** show who opened the page and when. A tick means the person has seen the latest state; "older" means the page has changed since. Only people who may still see the page are shown.

## Changes since your last visit

If someone else changed a page since you last opened it, a notice with their names appears at the top. For documents, **Show changes** shows the text changes since your last visit (inserted and deleted, as in the version history). For databases the notice gives the number of edited records.

On the home screen, **Recently viewed** lists the pages you opened last; the [quick search](/search-and-notifications#order-path-and-recently-viewed) with nothing typed shows records too, grouped by day.

## Page comments

**Comments** in the page's `⋯` menu opens the page's comments. The header's speech bubble shows with open comments or an open panel. Wide windows with the panel on the right get **Discussions** first (latest open comments, **See all** for the panel); phones and comments above the text open the comments directly. {since=0.15.1} The funnel in the panel filters by **Type** (page, passages), **Status** and **Person**; comments on database records sit below the record. With **Settings → Appearance & language → Editor → Page comments → Above the text** {since=0.15.1} page comments appear below the properties, also on records opened as a page. More than three open comments collapse into one line. Text comments stay in the margin. **All comments and filters** shows every discussion, including resolved ones. In the field above the text, ++Enter++ sends, ++⇧ Enter++ starts a new line and **Aa** shows the formatting tools. On a page without comments, **Add comment** sits beside **Add cover**. In the panel, ++⌘ Enter++ sends. You write page and record comments like text comments: formatted (lists, links, quotes, code), with `@` for people and pages, with [attachments and link previews](#attachments-pages-and-links-in-comments). Clicking into the field opens the toolbar. Through the API, plain text with `@` and a member's full name or e-mail address (`@Anna Berg`) mentions the person. A mentioned person gets a notification, provided they may see the page and the record.

You can edit or delete your own page and record comments afterwards {since=0.11.4}: **Edit comment** in the comment's `⋯` menu opens it in the editor, where you change text, mentions and attachments; **Save change** applies it, and the comment then shows “edited”. If it was changed in the meantime (say, by you in another tab), your draft is kept. Newly mentioned people get a notification, nobody else does. **Delete comment** asks first and removes the comment with its reactions. Attachments you remove or delete with it go to the file trash unless used elsewhere. Nobody can change or delete other people's or guests' comments, not even editors or admins – except in databases with locked comments (see below).

### Comments can't be changed after sending {since=0.14.3}

For tickets, approvals or minutes, a database can be set so that comments on its records stay as they were sent: in the database's `⋯` menu, **Comments can't be changed after sending** switches this on or off. Everyone who may change the database's settings can do so; it is off by default.

- Nobody edits or deletes these comments, not even their authors. A lock takes the place of the pencil and bin; its hint explains that a correction is a new comment. New comments, reactions and **Mark as resolved** still work.
- The API, the app and a change started offline that only arrives after the switch is on are refused with the same message.
- Owners of the workspace can still remove such a comment, for example for legal reasons: **Remove comment** in the `⋯` menu asks first, then text, attachments and reactions go. “Comment removed by <name>” takes its place, and the instance's audit log records who removed which comment of whom – without its text.
- Switching it on locks the records' existing comments too; earlier edits stay as they are – what already showed “edited” stays so.
- Locked stays locked: switching it off doesn't release these comments, and they stay locked when the record moves to another database, becomes a page or comes back from the trash. Only comments written afterwards can be changed again.
- Comments on the database itself and [text comments](#text-comments) in a record's content are not affected – they belong to text that can still change.

### Internal or reply to requester {since=0.14.3}

If a record came in through an [inbound address with replies to requesters](/inbound-email#replies-to-requesters), choose **Internal** (the default, stays in the team) or **Reply to requester** above the comment box: then only this comment goes to the requester by e-mail. Their answer shows as a comment “External · by e-mail”. Neither can be changed.

## Text comments

Below a document and in a database record's content, **Text comments (n)** opens the panel with all threads and the **Show** filter – while there are open ones; resolved ones are in the page comments under **Resolved**. {since=0.15.1} To comment, select text or a block and use the speech bubble in the toolbar or text menu, ++⌘/Ctrl ⌥/Alt M++ or **New** in the panel; without a selection Flowplan asks for one. The X or **Text comments** closes the panel. {since=0.9.8}

- The commented text is highlighted; a click on it opens the thread.
- Replies, emoji reactions, **Resolve** and **Reopen**.
- Posts can be formatted (lists, links, quotes, code); `@` searches people and pages.
- Your own posts can be edited and deleted. People newly mentioned in an edit get a notification; those mentioned before are not notified again.
- If the text is deleted later, the quote stays in the thread.
- Line breaks in the passage stay line breaks in the quote, and embedded media show as “media block”. When you move a block up or down (or drag it), its comments move with it. {since=0.9.8}
- Drafts stay saved until you send or discard them.

### In the margin beside the text {since=0.11.0}

When there is enough room beside the text – with the sidebar open from a window about 1180 pixels wide – open text comments appear as cards in the right margin, each at the height of its passage, on pages and on [records opened as a page](/databases#records). A card shows the first post's start, its author and the number of replies. Cards of nearby passages stack in text order. Comments on images and other blocks sit beside their block.

- A click on the highlight or the card opens the thread right in the card, with replies, reactions, mentions and **Resolve thread**; the passage is highlighted more strongly and the page does not jump away. ++Esc++ or a click in the text collapses the card again.
- A new comment (++⌘/Ctrl ⌥/Alt M++ or **Comment** in the text menu) opens its field right in the margin beside the passage.
- **Reply** opens one line, here and beside the passage: ++Enter++ sends, ++⇧ Enter++ adds a line, ++Esc++ closes it. {since=0.15.1}
- Resolved threads leave the margin; the [page comments](#page-comments) list them under **Resolved**.
- Pages then show no **Text comments (n)**; the speech bubble lists every thread. {since=0.15.1}
- While cards are in the margin, the [table of contents](/reading-and-presenting#table-of-contents) folds into its small button at the text's edge; a click opens it as a list.

Under **Settings → Appearance & language → Editor**, set **Text comments** to **In the margin** (the default) or **Below the document**. With **Below the document**, a click on a highlight opens the thread in the panel there. It applies on all your devices.

### Beside the passage when there is no margin {since=0.11.4}

When there is too little room beside the text – a narrow window, a record in a dialog, the page comments are open – a click on a highlight or a new comment opens the thread as a window right beside or below the passage, with replies, reactions and **Resolve thread**. On phones the thread comes up as a sheet from the bottom: the passage stays visible above it, the sheet sits on the keyboard while you type, and swiping down closes it.

### Colour, count and preview {since=0.11.4}

- **Colour:** Whoever starts a text comment picks the highlight colour with the colour dot next to **Cancel**: yellow (the default) or another background colour of the text menu. The author and the page's editors can change it later in the thread; everyone sees the same colour.
- **Count:** A small raised number after the passage (at the corner of images and blocks) counts the thread's posts; copying and exports leave it out.
- **Preview:** Resting the pointer on a highlight shows a small card with who commented, the comment's start, the number of replies and whether it is resolved; a click opens the thread, ++Esc++ closes the card.
- **Replies in the page comments:** **Reply** under an open text comment opens its reply field {since=0.15.1}; **Show n replies** shows the replies so far.

Text comments exist in documents and in the contents of database records, also in exports and content archives.

## Attachments, pages and links in comments {since=0.11.4}

In page, record and text comments, in replies and in comments on whiteboards:

- **Attachments:** The paperclip, dragging or pasting attaches files and images, up to 10 per comment. Images show a preview and open large, PDFs open in the PDF viewer, videos play in place; other files show their name and size. A comment may consist of attachments only. Usual file limits apply; attachments count towards your storage. Only people who may read the page – and, for a record, the record – can see them. If you remove an attachment while editing or delete the comment, the file moves to the trash unless it is used elsewhere. Encrypted spaces have no comments and so no attachments.
- **Mentioning pages:** `@` suggests pages and records you may read as well as people. The mention shows the page's icon and current title; a click opens the page, ++⌘/Ctrl++-click a new tab. People who may not read the page see only "No access". Mentioning a page notifies nobody.
- **Links:** Addresses become links. The first two get a small preview with title, site and image; in a draft you remove it with ×.
- Notifications only state the number of attachments ("📎 2 attachments"), never their content.

## Mentions

- `@Name` in text or a comment notifies the person. The person search only shows members who may read the page.
- Only people who may see the page – and, for a record, the record – are notified; never the author. Someone who would hear about the comment anyway gets a single notification, the mention. If the page lies in a [journal with a PIN](/journal), the notification only says “This journal is locked.” until the PIN is entered.
- Guests do not see other members; their mentions notify nobody.

## Inbox

The **Inbox** (the bell in the sidebar) collects mentions, comments and replies that concern you ([who hears about comments](/notifications#who-hears-about-comments)), date reminders as well as comments and records from guests. Unread items are marked; a click jumps to the spot – for text comments straight into the thread. You choose which events arrive as push notifications under **Settings → Notifications** (see [Search, inbox and push](/search-and-notifications)).

## Hide comments {since=0.12.4}

If you don't need comments, hide them for yourself with the **Comments** switch under **Settings → Features** ([Show and hide features](/settings#show-and-hide-features)). Unlike the other features, what exists goes as well: no **Text comments (n)** bar, no speech bubble, no highlighted passages, no **Comments** section in records, no comments on whiteboards and no **Comment** in the menus. You no longer get notifications about comments – mentions in comments included. Nobody else is affected; switched on again, you see their comments.

If admins switched comments off for the whole instance ([Switching comments off](/instance-features#switching-comments-off)), the switch is off and locked: then nobody comments, and **Read and comment** links only allow reading. Everything stays stored.
