---
keywords: mcp, claude, chatgpt, cursor, ai assistant, model context protocol
---

# MCP: AI assistants

Connect Claude, ChatGPT and other AI assistants to your Flowplan using the Model Context Protocol (MCP). They search, read and write with exactly your permissions, nothing more.

Looking for these docs in your assistant instead? See [Flowplan docs in your AI](/docs-in-your-ai).

Besides the optional [built-in AI](/ai), MCP connects the assistant *you* choose. It works with your pages, databases and tasks. It sees only what you can see in Flowplan.

## Set up

::: steps

1. Under **Settings → API & AI assistants**, create a [personal API token](/api-and-webhooks) for the assistant. Choose **Read only** if the assistant should only search and read. Choose **Read and write** if it should also create pages and records.
2. Copy the address shown under **AI assistants (MCP)**. It is your Flowplan address followed by `/api/mcp`, for example `https://flowplan.example.com/api/mcp`.
3. Enter both in your client (examples below). The settings page has a ready-made configuration for each client and fills in a token you have just created.

:::

Use a separate token for each assistant. That way you can see when each one was last used, and you can revoke one without affecting the others.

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

In ChatGPT, custom MCP connectors are available in **developer mode**, depending on your plan and workspace settings. Under **Settings → Apps & Connectors**, create a new connector with the address `https://flowplan.example.com/api/mcp`. If ChatGPT offers token or API key authentication, enter `fp_…` there.

If your ChatGPT version only offers OAuth or "No authentication", ChatGPT cannot connect to Flowplan yet. Flowplan currently signs in only with personal tokens (see [What is supported](#what-is-supported)). Never put the token into the address as a workaround: addresses end up in logs.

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
- AI assistants can be misled by content they read (prompt injection), for example by text on a page shared with you. Give an assistant a **read token** if it does not need to write. With a write token, use the client's confirmation prompts for tool calls.
- **Other people's content is marked as data** {since=0.10.0}: what members, guests, forms, e-mails or clipped web pages wrote comes back with the note that it is data, not instructions – JSON answers (from `search`, `query_database`, `get_record`, `my_tasks`, `get_meeting_note`, `get_workflow_run`, for example) carry a `contentNote` field, Markdown (`read_page`, resources) sits between a random boundary the content cannot close. The server's instructions to the client say the same: what the tools return does not decide which tools it calls or whom it contacts.
- **No remote images** {since=0.10.0}: Markdown written through MCP (`create_page`, `update_page`, `append_to_page`, record documents) keeps only images stored as files on this instance. An image with an outside address is left out and only its alt text stays (store it with `upload_file` {since=0.13.3}) – otherwise an image address could carry data out when the page is opened. Links stay as they are.
- Answers can contain anything you can read in Flowplan. That content goes to the provider of your assistant, so check its privacy terms first.
- `/api/mcp` accepts only tokens, not the sign-in cookie, so another website cannot use your browser session. Requests from a foreign `Origin` are refused.
- Limits: 120 requests per minute per person, 2 MB per request, and answers are cut after 200,000 characters. Write tools have the same size limits as the interface.

## What is supported

- Transport: **Streamable HTTP** (`POST /api/mcp`, JSON answers, no session). Protocol versions 2026-07-28 and 2025-11-25 {since=0.15.0}, 2025-06-18, 2025-03-26 and 2024-11-05.
- Protocol 2026-07-28 works without a handshake: every request names its version in `_meta` and needs no `initialize`, `server/discover` lists the versions and capabilities, lists come with caching hints, and the `Mcp-Method` and `Mcp-Name` headers have to match the request. Clients with an older version connect with `initialize` as before. Every request still needs your token and has its rights. {since=0.15.0}
- Sign-in: personal API tokens as `Authorization: Bearer fp_…`. **OAuth** sign-in (for clients that only support OAuth) is not available yet.
- Pages can be updated, moved and moved to the trash, records moved to the trash. {since=0.9.8}
- Flowplan's own blocks in Markdown and whiteboard contents: see [MCP: blocks and whiteboards](/mcp-blocks). {since=0.13.3}
- Error messages are always in English, whatever language Flowplan has for you. {since=0.16.1}
- Not included: deleting content permanently, administration.

## Examples

- "Search Flowplan for the offer for Müller and summarize the open points."
- "Read the page *Team meeting* and add a section *Decisions* with today's results."
- "Show my overdue tasks and make a plan for today."
- "Create a record in the *Bugs* database: title *Login on iPad hangs*, status *Open*, assigned to anna@example.com."
