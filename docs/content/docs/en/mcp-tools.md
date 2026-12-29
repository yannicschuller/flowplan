---
keywords: mcp, tools, change pages, database views, spaces, duplicate, upload files, workflows
---

# MCP: tools in detail

How the [MCP tools](/mcp#tools) change pages, databases, spaces, files, workflows and features. Setup, permissions and security notes are under [MCP: AI assistants](/mcp).

## Change pages {since=0.9.8}

`update_page` replaces a document's text with Markdown (`mode: "replace"`, the default), adds it at the end (`"append"`), or replaces one section: `section` names a heading, and the heading with everything below it up to the next heading of the same or a higher level is replaced. If the Markdown starts with a heading, it takes the old heading's place; otherwise the heading stays. If the heading doesn't exist or appears more than once, the assistant gets the list of headings (pick a duplicate with `occurrence`). Before every replacement Flowplan keeps the text as a [version](/import-export-versions#version-history), and open editors see the change right away.

`read_page` also returns the document's `revision`. Pass it to `update_page`: if the page changed in the meantime – also through someone typing in the editor – the change is refused, and the assistant reads the page again instead of overwriting newer text. `update_page` only changes documents; locked pages and pages in [encrypted spaces](/encrypted-spaces) are refused.

`move_page` follows the same rules as moving in the sidebar: editor rights at both ends, and never below the page itself or one of its sub-pages. `trash_page` and `trash_record` only move to the [trash](/pages-and-spaces#trash) – you restore from there under **Trash → Restore**, and the answer says how long the trash keeps it. **Permanent deletion is not available over MCP.**

`duplicate_page` works like **Duplicate** in the page menu: the page with its sub-pages, records and attachments is copied right after the original, with "(copy)" in its title. It needs editor rights on the page and read access to everything below it; locked pages and [encrypted spaces](/encrypted-spaces) are refused. {since=0.16.0}

`set_task` changes one task without replacing the text: check or uncheck it, set its state, its due date or its assignee (by e-mail address or name; the person is notified). `read_page`, `get_record` and `my_tasks` name each task by `index` and `key`; with both, `set_task` refuses if the task changed in the meantime. The task's text alone works too, as long as it is unique.

In addition, each page is available as a **resource** `flowplan://page/<ID>` (your favourites are listed). There are two **prompts**: *Summarize a page* and *Plan my day*.

## Tags and properties of a page {since=0.17.0}

`set_page_properties` sets the [tags](/page-tags) and properties of a normal page, so that notes an assistant writes show up in search, filters and query blocks. `addTags` and `removeTags` change single tags, `tags` replaces them all; `properties` takes values by property name, and `null` clears one. A new tag name creates the tag if you may create tags. Properties are never created: with an unknown name or a value that doesn't fit, nothing changes, and the assistant is told which properties and options there are.

`read_page` shows tags and properties as frontmatter at the top of the text. `create_page` and `update_page` (when replacing the whole text) take such frontmatter over as tags, properties and aliases; what it doesn't name stays as it is. Anything that can't be set stays at the top of the text as a YAML block, and the answer names it.

## Tidying up the tags {since=0.17.1}

`list_tags` lists the [tags](/page-tags) you see: by name, up to 500 per call, with their scope and how many pages and records carry them. For tags you manage, all uses count, also in the trash and where you cannot read; `elsewhere` counts texts, filters, automations, saved searches, dashboards, workflows and templates that only name the tag. `unused: true` lists only tags nothing uses.

`manage_tags` changes up to 200 tags per call: `merge` puts one tag in the place of several, `delete` removes them, `scope` makes them valid in one space or the whole workspace. It needs a write token and the same rights as **Settings → Tags & properties**. None of it can be undone, so the assistant is told to show you the list first. Tags in use are only deleted with `deleteUsed`; the answer has a result for every tag.

For example: “List my unused tags. Then suggest which of the others belong together, and merge them once I have agreed.”

## Database properties {since=0.13.2}

With `properties`, a new database from `create_page` gets exactly these [properties](/database-properties) after its title property "Name" instead of the task list (Status, Priority …) – each with `name`, `type` and the settings of its type (options, number format, linked database, formula …; the tool lists them all). If one is refused, no database is created.

`add_property` adds a property (`position: 1`: right after the title). `update_property` renames, moves and changes type and settings; `renameOptions` takes the records along. A new type keeps the stored values as they are – as in Flowplan. `read_page` and `query_database` list the properties with ID and type.

`delete_property` works like **Delete** in **Edit property**: **the values in that column disappear from every record.** Flowplan keeps the state before as a [version](/import-export-versions#version-history) to restore. Edit rights are needed; read tokens, locked databases and [encrypted spaces](/encrypted-spaces) are refused.

## Database views {since=0.13.3}

`set_view` creates a [view](/views), changes one (`view`: ID or name) or deletes it (`delete: true`): name, layout, `groupBy`, `subGroupBy`, date properties, `filters` or nested `filterGroup`, `sorts`, visible `properties` and layout settings. Errors list the valid properties, operators and layouts; `read_page` and `query_database` list the views. Conditions on properties you can't read stay hidden and unchanged. Date comparisons also take moving values: `@today`, `@yesterday`, `@tomorrow`, `@today-7`, `@today+30`, `@week_start`, `@week_end`, `@month_start`, `@month_end`, `@year_start`, `@year_end`. {since=0.17.1}

## Spaces {since=0.13.3}

`create_space` creates a [space](/pages-and-spaces#manage-spaces) with name, icon, `library` and `private`, with `parentId` a [sub-space](/subspaces); it needs editor rights in the workspace (no guests). `update_space` changes name, icon and library for the space's managers. [Encrypted spaces](/encrypted-spaces) stay in Flowplan.

`duplicate_space` works like **Duplicate space** in the space's settings and is the way to make new spaces from a template: all pages, databases, records and attachments are copied, and the [sub-spaces](/subspaces) with their pages, as far as you see them. A sub-space can be duplicated itself; its copy goes into the same parent space. Without `name` the copy is named like the original with "(copy)", without `private: false` only you see it at first, as in the dialog. Comments, history, shares and the trash are not copied. It needs the right to manage the space. {since=0.16.0}

## Activity of a record {since=0.14.3}

`record_activity` lists who changed which property of a record and when (old → new), plus creating, duplicating, moving, importing, deleting and restoring it – newest first, and only properties you may read. `automation` names the rule or workflow that made a change. For older entries the assistant passes `next` from the answer as `before`.

## Chat {since=0.14.0}

The [chat](/chat) is open to members of the workspace, not to guests, and has to be switched on there. `list_chat_channels` lists the channels and direct messages you can read with their unread counts. `read_chat` returns the latest messages (older ones with `before`), `read_chat_thread` one message with all its replies, and `search_chat` the messages that contain all the words.

`post_chat_message` writes a message in your name with a write token, with `threadId` as a reply in that thread. The [channel settings](/chat#channel-settings) apply as in the browser. MCP never hands out messages from [encrypted spaces](/encrypted-spaces), and nothing can be posted there.

## Upload files {since=0.13.3}

`upload_file` stores a picture or file on a page – base64 `content` with a `name`, or a public https `url` (no internal addresses). It returns `/api/files/<ID>` and a `markdown` snippet for `update_page` or `append_to_page`: a picture, a [`::file` block](/mcp-blocks) with a preview for PDFs, videos, audio, spreadsheets and Office files, else a link; `asFilePage` makes the file a page of its own. The interface's rules apply: edit rights, your upload size, your storage and the workspace quota; SVG and HTML become downloads. A request may have 2 MB, so base64 takes about 1.4 MB – use `url` for larger files.

`rename_file` renames an uploaded file (`fileId`, the ID in `/api/files/<ID>`, and the new `name`); the extension stays, as when you [rename in Flowplan](/media-library#renaming-files). {since=0.15.0}

For **files on your computer** there is `create_upload_link` (`pageId`, `name`): the assistant gets a link and sends the file there itself, for example with `curl -T photo.jpg "<uploadUrl>"`. It goes straight to Flowplan, not through the AI model and not over a public address, and large files work too. The link takes exactly one file and is valid for 10 minutes; it also ends with the API token. The answer is the same as for `upload_file`. This works with assistants that can run commands (Claude Code, Codex, Cursor), not with a plain chat in the browser. {since=0.17.0}

`upload_file_version` replaces the content of a file with a [new version](/media-library#versions-of-a-file) (`fileId` and `content` or `url`); the address stays. `list_file_versions` lists the versions, `restore_file_version` restores one. All three need edit rights on the file's page. {since=0.17.0}

`create_collect_link` makes a [link to collect files](/folders#collect-files) for a folder, `list_collect_links` lists them with their state and number of files, `update_collect_link` changes, pauses or renews one, `delete_collect_link` deletes it. All need the right to share the folder publicly; a password can only be set in Flowplan. {since=0.17.0}

`list_folder` lists the files of a [folder](/folders) and the pages below it, sorted, filtered and in parts. `create_page` with `kind: "folder"` creates a folder, `create_folders` many with their subfolders at once, `upload_file` uploads into it. `move_files` moves files between folders of the same workspace – all or none, with edit rights in both –, and `copy_files` copies files you may read into a folder. {since=0.17.0}

## Read files {since=0.17.1}

`read_file` gives an assistant the content of a file, such as flipchart photos, scanned documents or slides somebody put on a page. It names the `fileId` from `/api/files/<ID>`, from a [`::file` block](/mcp-blocks) or from `list_folder`.

| File | What the assistant gets |
| --- | --- |
| Pictures | The picture, scaled down to `width` (1400 pixels by default) and without its location and camera data |
| PDF | The text page by page; `page` and `pages` choose the pages |
| PDF with `as: "picture"` | Up to four pages per call as pictures, for scans, forms and plans |
| Word, Excel, PowerPoint, OpenDocument, Numbers, Pages | The text |
| Text, Markdown, CSV, JSON and the like | The content |

Long texts come in parts. For scans and pictures, `as: "text"` returns the text that text recognition found for the search. The tool does not read video or audio.

Only what you may open in Flowplan can be read, and nothing from [encrypted spaces](/encrypted-spaces). The content goes to the assistant and so to its provider, like the text of a page.

## Workflows

For [workflows](/workflows) there are `list_workflows`, `get_workflow`, `get_workflow_catalog`, `list_workflow_runs`, `get_workflow_run` (reading) and, with a write token, `save_workflow_draft` (graph JSON into the draft, also as a new workflow page – with the check), `test_workflow` (always a dry run {since=0.10.0}) and `run_workflow` (only workflows with a manual trigger). **Activating and deciding approvals are not available over MCP** – those are a person's decisions about rights. So an assistant builds drafts, and you check and activate them in Flowplan.

Over MCP, `test_workflow` only runs as a **dry run without outside connections**: no e-mail, no chat message and no HTTP request – not even one the node allows in dry runs. You start a real test run yourself in Flowplan. So an assistant misled by text it read cannot send data out by testing a draft it wrote itself. {since=0.10.0}

## Features {since=0.13.0}

`list_features` lists every building block of the [feature assistant](/feature-assistant) with its group and whether it is on for you. If one is off, `offAt` says where: `instance` (switched off for everyone by the administration), `workspace` (by the workspace's owners, only with `workspaceId`) or `person` (hidden by you or by the instance's default); `mayChange` says whether `set_my_features` can change it for you.

`set_my_features` hides (`hide`) or shows (`show`) blocks for you – with the same rules as **Settings → Features**: hiding takes along what needs the block, showing brings what it needs. What is switched off for the instance or the workspace can't be shown – that is refused. If you already have something of a hidden block, the answer names it under `warnings`; it is kept. `useDefault` goes back to the instance's default.

`propose_instance_features` changes nothing on the instance – not even with an admin's token. It returns a [setup link](/feature-assistant#pass-it-on-as-a-link), a short summary and the same settings file: an admin opens the link signed in in the browser, checks the proposal and applies it there. That is why read tokens can use it too.

## Flowlets {since=0.16.0}

`list_flowlet_actions` lists the actions the [Flowlets](/flowlets) of a workspace bring along, with their inputs and properties. `run_flowlet_action` runs one of them: it creates or changes exactly one record of the database the call names – with a write token, your rights, and only when the Flowlet's permissions are approved. More under [Develop Flowlets](/flowlet-development#for-ai-assistants).
