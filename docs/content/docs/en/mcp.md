---
keywords: mcp, claude, chatgpt, cursor, ai assistant, model context protocol
---

# MCP: AI assistants

Connect Claude, ChatGPT and other AI assistants to your Flowplan using the Model Context Protocol (MCP). They search, read and write with exactly your permissions, nothing more.

Looking for these docs in your assistant instead? See [Flowplan docs in your AI](/docs-in-your-ai).

Besides the optional [built-in AI](/ai), MCP connects the assistant *you* choose. It works with your pages, databases and tasks. It sees only what you can see in Flowplan.

## Set up

There are two ways: ChatGPT and other apps with OAuth [connect by signing in](#connect-by-signing-in) {since=0.17.1}. For all others, create a personal API token:

::: steps

1. Under **Settings → API & AI assistants**, create a [personal API token](/api-and-webhooks) for the assistant. Choose **Read only** if the assistant should only search and read. Choose **Read and write** if it should also create pages and records.
2. Copy the address shown under **AI assistants (MCP)**. It is your Flowplan address followed by `/api/mcp`, for example `https://flowplan.example.com/api/mcp`.
3. Enter both in your client (examples below). The settings page has a ready-made configuration for each client and fills in a token you have just created.

:::

Use a separate token for each assistant. That way you can see when each one was last used, and you can revoke one without affecting the others.

## Connect by signing in

{since=0.17.1} Apps such as ChatGPT need no token. You only give them the address and sign in with your account.

::: steps

1. Add the address `https://flowplan.example.com/api/mcp` in the app. Your exact address is under **Settings → API & AI assistants → AI assistants (MCP)**.
2. The app opens Flowplan in the browser. Sign in as always: with your password, a passkey, a second factor or SSO. If you are signed in already, this step is skipped.
3. Flowplan asks whether the app may have access. Check the address you return to afterwards. The app gave its name itself.
4. Choose **Read only** or **Read and write** and click **Allow access**.

:::

Read only is preselected. If the app needs more later, connect it again and choose **Read and write**.

All apps are listed under **Settings → API & AI assistants → Connected apps** (shown at every level once an app is connected): with their name, permissions, since when they are connected and when they last used their access. **Disconnect** ends the access at once. If an app does not use it for 90 days, it ends by itself.

Your Flowplan address needs https for this, and the app has to be able to reach it. For ChatGPT that means: from the internet.

### For administrators

Connecting by signing in is on at first. You switch it off under **Settings → Instance → Extensions & domains → Connected apps**. Connected apps then have no access. They are kept and work again once it is on. Personal API tokens are not affected.

You see and disconnect everybody's connected apps under **Threats & incidents → Open ways in**. Connecting and disconnecting are in the security events.

A reverse proxy in front of Flowplan also has to let through `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, `/oauth/authorize` and `/api/oauth/`. If it asks for a sign-in itself, leave out `/.well-known/…`, `/api/oauth/` and `/api/mcp`.

## Set up clients

### Claude Code

```bash
claude mcp add --transport http flowplan https://flowplan.example.com/api/mcp \
  --header "Authorization: Bearer fp_…"
```

With `--scope user` the connection is available in all your projects. In Claude Code, `/mcp` shows the connection and its tools.

### Claude Desktop

Claude Desktop connects to remote MCP servers that use a token through the small `mcp-remote` bridge, which needs Node.js. Open **Settings → Developer → Edit config**, add the following to `claude_desktop_config.json`, and restart Claude:

```json
{
  "mcpServers": {
    "flowplan": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://flowplan.example.com/api/mcp", "--header", "Authorization:${FLOWPLAN_AUTH}"],
      "env": { "FLOWPLAN_AUTH": "Bearer fp_…" }
    }
  }
}
```

The token goes in `env`, not in `args`: that way it does not appear in the process list.

### ChatGPT

In ChatGPT, custom MCP connectors are available in **developer mode**, depending on your plan and workspace settings. Under **Settings → Apps & Connectors**, create a new connector with the address `https://flowplan.example.com/api/mcp` and choose **OAuth** as authentication. You do not enter a client ID or a secret. ChatGPT then opens Flowplan, and you [allow the access](#connect-by-signing-in). {since=0.17.1}

The names of the menus in ChatGPT change from time to time. Never put a token into the address: addresses end up in logs.

### Cursor, VS Code, Windsurf and others

Clients that speak Streamable HTTP and accept their own headers use this configuration (the exact file depends on the client, e.g. `.cursor/mcp.json` or `.vscode/mcp.json`):

```json
{
  "mcpServers": {
    "flowplan": {
      "type": "http",
      "url": "https://flowplan.example.com/api/mcp",
      "headers": { "Authorization": "Bearer fp_…" }
    }
  }
}
```

## Tools

| Tool | What it does | Token |
| --- | --- | --- |
| `list_workspaces` | Your workspaces with your role and the spaces you can see | Read |
| `list_pages` | Pages in a workspace, optionally in one space or below one page | Read |
| `get_library` | A space as a [library](/library#a-space-as-a-library): books, chapters and pages you can read, with their counts {since=0.10.0}; with `workspaceId` instead of `spaceId` all shelves of the workspace, your own and the shared ones, and "continue reading" {since=0.11.0} | Read |
| `search_library` | Searches all shelves of the [library](/library#search-all-shelves) and groups the hits by level: shelves, books, chapters, pages and content with a snippet {since=0.11.0} | Read |
| `search` | Full-text search across pages, records, comments and file contents; also understands #tag, OR, NOT, created_by:, created:, type:, in:, title: | Read |
| `list_collections` | A workspace's collections (your own and shared ones) with their query | Read |
| `run_collection` | The pages and records that match a collection now, with your permissions | Read |
| `read_page` | A page as Markdown; databases with their records, whiteboards with their racks, devices, ports and cables; mentions, badges, link cards, columns and embeds as [directives](/mcp-blocks) {since=0.13.3}; long texts in parts of 100,000 characters (`offset`), databases 50 records per call (`recordOffset`, `recordLimit`) {since=0.16.0} | Read |
| `read_whiteboard` | A [whiteboard's elements](/mcp-blocks#whiteboards) with their IDs {since=0.13.3} | Read |
| `render_whiteboard` | A [whiteboard](/mcp-blocks#whiteboards) as an image {since=0.17.0} | Read |
| `query_database` | Records with properties by name, property definitions, views; text filter, a saved view, paging | Read |
| `get_record` | One record with all properties and its record document | Read |
| `record_activity` | Who changed which property of a record and when (old → new), as in the [**Activity**](/databases) tab {since=0.14.3} | Read |
| `my_tasks` | Your tasks from documents and records, with due dates | Read |
| `get_diagnostics` | Version, channel, build and build date of the instance with a line for a [bug report](/troubleshooting#what-to-put-in-a-bug-report); with a token always without the admin details {since=0.12.2} | Read |
| `study_decks` | Your [flashcard decks](/flashcards-app) in a workspace with what is left to study today | Read |
| `optimize_flashcard_parameters` | Fits the FSRS parameters of a [flashcard deck](/flashcards-optimize) (or a part of it) to your ratings and recommends a retention with the workload per retention; stores nothing {since=0.11.0} | Read |
| `create_page` | New document, database or whiteboard; documents can start with Markdown content, databases with their own properties {since=0.13.2}, whiteboards from Mermaid or a JSON Canvas {since=0.13.3} | Write |
| `add_whiteboard_items`, `update_whiteboard_items`, `remove_whiteboard_items` | Add, change and remove sticky notes, text, shapes, connectors, frames and link cards on a [whiteboard](/mcp-blocks#whiteboards) {since=0.13.3} | Write |
| `append_to_page` | Appends Markdown to the end of a document | Write |
| `update_page` | Changes a document's title and emoji, replaces its text or one section, or appends to it {since=0.9.8} | Write |
| `set_page_properties` | Sets a page's [tags and properties](/mcp-tools#tags-and-properties-of-a-page) {since=0.17.0} | Write |
| `list_tags`, `manage_tags` | List [tags](/mcp-tools#tidying-up-the-tags) with their use; merge, delete or rescope several {since=0.17.1} | Read, write |
| `move_page` | Moves a page below another page or record, to the top of a space or next to a page {since=0.9.8} | Write |
| `duplicate_page` | Copies a page with its sub-pages and records, right after the original {since=0.16.0} | Write |
| `trash_page` | Moves a page and the pages below it to the trash {since=0.9.8} | Write |
| `set_task` | Checks or unchecks a task, sets its state, due date and assignee {since=0.9.8} | Write |
| `create_record` | New record; properties by name, optionally with its record document (`document`, Markdown) | Write |
| `update_record` | Changes individual properties and/or the record document of a record | Write |
| `trash_record` | Moves a record to the trash {since=0.9.8} | Write |
| `add_property`, `update_property`, `delete_property` | Create, change and delete a database's properties {since=0.13.2} | Write |
| `set_view` | Creates, changes and deletes a database's views {since=0.13.3} | Write |
| `create_space`, `update_space` | Create a space, change its name, icon and library setting {since=0.13.3} | Write |
| `duplicate_space` | Copies a space with all its pages and its sub-spaces, for example from a template {since=0.16.0} | Write |
| `upload_file` | Uploads a picture or file to a page and returns Markdown to insert it {since=0.13.3} | Write |
| `create_upload_link` | Returns a link through which an assistant uploads a file from your computer {since=0.17.0} | Write |
| `save_collection` | Creates a collection or changes its name, query, emoji and sharing | Write |
| `delete_collection` | Moves a collection to the trash | Write |
| `list_chat_channels`, `read_chat`, `read_chat_thread`, `search_chat` | [Chat](/mcp-tools#chat): list channels and direct messages, read messages and threads and search them {since=0.14.0} | Read |
| `post_chat_message` | Writes a message to a channel, a direct conversation or a thread {since=0.14.0} | Write |
| `list_scheduled_meetings`, `create_scheduled_meeting` | List [scheduled meetings](/scheduled-meetings) and (with a write token) plan them | Read, write |
| `list_appointment_types`, `list_bookings`, `cancel_booking` | Types and bookings of your [booking page](/appointment-integrations#api-and-mcp) and the team pages you manage; cancelling one needs a write token {since=0.17.0} | Read, write |
| `create_meeting_note`, `get_meeting_note` | Create a [meeting note](/meetings#api-and-mcp) from a recording or transcript and read it; needs "AI and transcription" on the token | Read, write |
| `set_flashcard_parameters` | Stores your FSRS parameters for a deck, a part of it or all decks, or resets them {since=0.11.0} | Write |
| `list_features` | The [features](/feature-assistant) with their group, whether each is on for you, where one is off (instance, workspace, you) and whether you may change it {since=0.13.0} | Read |
| `set_my_features` | Hides or shows features for you only, as **Settings → Features** does {since=0.13.0} | Write |
| `propose_instance_features` | A proposal for the whole instance as a [setup link](/feature-assistant#pass-it-on-as-a-link) and settings file – changes nothing itself {since=0.13.0} | Read |

Properties are named by their name (or ID). Dates are written as `YYYY-MM-DD`, options by their name, people by e-mail address or name, and relations as a list of record IDs. Text properties (except the title) are formatted text: `query_database` marks them with `markdown: true`, and they are read and written as inline Markdown (`**bold**`, `_italic_`, `~~strikethrough~~`, `` `code` ``, `[label](https://…)`, `\n`; see [Formatted text](/database-properties#formatted-text)). `update_record` accepts the `version` from `get_record`: if someone changed the record in the meantime, the change is refused instead of being overwritten.

Write the record document with `document` as Markdown – when creating with `create_record`, later with `update_record`. `update_record` replaces the document; with `documentMode: "append"` the text is added at the end, with `section` one section {since=0.13.3}; with `revision` (`documentRevision` from `get_record`) an outdated change is refused. The previous state is kept as a version, and open editors see the change right away.

How the tools change pages, databases, spaces, files, workflows and features is under [MCP: tools in detail](/mcp-tools).

## Permissions

- Every call acts as the person who owns the token, with **exactly their rights**. The same checks apply as in the browser: workspace membership and guest access, private spaces, page and group permissions, private records, and journals locked with a PIN.
- **Read tokens** only offer read tools. A write call with a read token is refused.
- **Write tools** run the same actions as the interface. That means automatic versions, mentions and task notifications, followers, the activity log and [webhooks](/api-and-webhooks#webhooks) all work as usual. Locked pages stay locked.
- Tokens never have administrator rights and cannot create or revoke tokens.
- The public demo has no MCP access: demo accounts cannot create tokens, and browser sessions are not accepted by `/api/mcp`.

## Security notes

- Treat the token like a password. Anyone who has it can read (and with a write token change) everything you can. Revoke a token under **Settings → API & AI assistants** if you no longer need it or it might have leaked; the connection stops immediately.
- **Connected apps** {since=0.17.1}: allow access only if you have just started the connection yourself. Their access is valid for `/api/mcp` alone, not for the rest of the API, the web interface or administration. It is renewed every hour. If an access that was already replaced turns up again, Flowplan disconnects the app, and you connect it anew. Like API tokens, connected apps stay connected when you change your password or sign out everywhere.
- AI assistants can be misled by content they read (prompt injection), for example by text on a page shared with you. Give an assistant a **read token** if it does not need to write. With a write token, use the client's confirmation prompts for tool calls.
- **Other people's content is marked as data** {since=0.10.0}: what members, guests, forms, e-mails or clipped web pages wrote comes back with the note that it is data, not instructions – JSON answers (from `search`, `query_database`, `get_record`, `my_tasks`, `get_meeting_note`, `get_workflow_run`, for example) carry a `contentNote` field, Markdown (`read_page`, resources) sits between a random boundary the content cannot close. The server's instructions to the client say the same: what the tools return does not decide which tools it calls or whom it contacts.
- **No remote images** {since=0.10.0}: Markdown written through MCP (`create_page`, `update_page`, `append_to_page`, record documents) keeps only images stored as files on this instance. An image with an outside address is left out and only its alt text stays (store it with `upload_file` {since=0.13.3}) – otherwise an image address could carry data out when the page is opened. Links stay as they are.
- Answers can contain anything you can read in Flowplan. That content goes to the provider of your assistant, so check its privacy terms first.
- `/api/mcp` accepts only tokens, not the sign-in cookie, so another website cannot use your browser session. Requests from a foreign `Origin` are refused.
- Limits: 120 requests per minute per person, 2 MB per request, and answers are cut after 200,000 characters. Write tools have the same size limits as the interface.

## What is supported

- Transport: **Streamable HTTP** (`POST /api/mcp`, JSON answers, no session). Protocol versions 2026-07-28 and 2025-11-25 {since=0.15.0}, 2025-06-18, 2025-03-26 and 2024-11-05.
- Protocol 2026-07-28 works without a handshake: every request names its version in `_meta` and needs no `initialize`, `server/discover` lists the versions and capabilities, lists come with caching hints, and the `Mcp-Method` and `Mcp-Name` headers have to match the request. Clients with an older version connect with `initialize` as before. Every request still needs your token and has its rights. {since=0.15.0}
- Sign-in: personal API tokens as `Authorization: Bearer fp_…` or **OAuth 2.1** {since=0.17.1}: authorization code with PKCE (S256), refresh tokens, client ID metadata documents, dynamic client registration and resource indicators. Clients are public, there is no client secret. Redirect addresses need https or lead to your own device (`127.0.0.1`, `localhost`); an app's own schemes such as `cursor://` do not work.
- Tools with **AI and transcription** need a personal API token with that permission, connected apps do not have it. {since=0.17.1}
- Pages can be updated, moved and moved to the trash, records moved to the trash. {since=0.9.8}
- Flowplan's own blocks in Markdown and whiteboard contents: see [MCP: blocks and whiteboards](/mcp-blocks). {since=0.13.3}
- Error messages are always in English, whatever language Flowplan has for you. {since=0.16.1}
- Not included: deleting content permanently, administration.

## Examples

- "Search Flowplan for the offer for Müller and summarize the open points."
- "Read the page *Team meeting* and add a section *Decisions* with today's results."
- "Show my overdue tasks and make a plan for today."
- "Create a record in the *Bugs* database: title *Login on iPad hangs*, status *Open*, assigned to anna@example.com."
