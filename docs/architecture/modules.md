# Modules and their boundaries

Status: the layout is in place; the boundaries are a **ratchet**: today's
violations are listed in a baseline, new ones fail `pnpm test`.

## 1. Layout

All sources live in `modules/<module>/`, one folder per module (68 today):

```
modules/<module>/          what was lib/  (server and shared code)
modules/<module>/ui/       what was components/  (React components), and the
                           style sheet a component imports, next to it
src/routes/                TanStack Start file routes and document shell
src/server/                request-scoped data loaders and resource dispatch
app/                       Web Request handlers and global style sheets
```

`lib/` and `components/` must stay empty: upstream still uses them, and a
file there is a violation of its own (see §5).
`.claude/skills/sync-upstream/modules.json` maps every original `lib/` or
`components/` file to its module, and each style sheet that moved out of
`app/` (`app/<name>.css` → `modules/<module>/ui/<name>.css`);
`.claude/skills/sync-upstream/move.mjs` moves files by that map and
rewrites their imports. Both belong to the `sync-upstream` skill, with the
other mapping data and tools of §6.

### Shared React hooks

Before adding an effect, derive values during render, use a query for server data,
handle user actions in events, attach DOM behavior with a callback ref, or read
an external store with `useSyncExternalStore`.

For external work, import the named hook from the file under `@/modules/ui/ui/`.

- `browser-effects` — `useEventListener`, `useWindowListener` and `useDocumentListener`
  keep the latest handler and unsubscribe on target, event or option changes and unmount.
  `useInterval` and `useTimeout` restart when the delay changes. A new callback alone
  keeps the timer running. Pass `null` to stop it. `useDebouncedValue` returns the initial
  value immediately, then waits again after each value or delay change (see `modules/workflows/ui/runs.tsx`).
- `use-media-query` — `useMediaQuery(query)` starts false until subscription. Pass `"immediate"`
  as the second argument to read on the first client render. Both modes start false on the
  server and during hydration. A null query disables the listener and returns false.
- `observer-effects` — On a stable node, `useResizeMeasure` measures immediately and on resize.
  `useNearOnce` stops at the first intersection and stays true (see `modules/ui/ui/pdf-loader.tsx`).
- `use-live-ref` — `useLiveRef` holds the latest committed value and clears to `null` on unmount.
- `use-abortable-task` — Stabilize the task with `useCallback` and pass its signal to the request.
  `useAbortableTask` cancels pending starts and aborts on unmount or before restarting when
  task identity, delay or reload changes (see `modules/files/ui/media-picker.tsx`).
- `effects` — Return real cleanup from `useSubscription`. Reserve `useLayoutSync` for work
  before paint. Write dependency arrays inline and avoid raw effects or new aliases.

## 2. Layers

Low → high. A module may import any lower layer, and a peer in its own
layer only if no cycle among peers results. It may never import a higher
layer. `app/` (with `proxy.ts` and `instrumentation.ts`) sits on top.

| Layer | Modules | Why |
|---|---|---|
| base | `shared`, `i18n` | types, pure helpers (among them the speech recognition choice for call recordings from the environment (`call-transcription.ts`), what browser and server share of the AI features, with the prompts and what the on-device AI builds on (`prompts.ts`, `device-prompts.ts`, `ask-suggestions.ts`, the request shapes `ai-run-types.ts`; `ai` keeps re-exports), the editor toolbar layout schema, the start page's widget kinds with its layout schema (`home-layout-schema.ts`), the types the bridges to the native apps carry, the LaTeX-as-text pattern with the longest formula (`latex-pattern.ts`, `MAX_MATH_LENGTH`), the offline budget and keep planning with the keys of the offline copy's data cache (`offline-keys.ts`) and the row generation its queue compares (`offline-generation.ts`), the default accent widgets and displays draw with (`default-accent.ts`), the journal day a mention means (`journal-links`), whether a file is a board drawing (`whiteboard-file-name`), the paper of notebook sheets (`notebook-paper`), the front matter of Markdown files (`frontmatter`), a JSON value, with members that may be missing (`json-value`), the five states of a task with their Markdown symbols (`task-status.ts`), the other names of pages and records (`aliases`), the print options and how this device prints (`print-options`, `print-way`), the ink layer's coordinate transforms that notebooks, PDFs and the pdf.js loader share (`ink/coords.ts`), which provider, server, repository and number a link to an issue or pull request names (`issue-link-url.ts`) with the issue providers and an issue preview (`issue-types.ts`), the times of scheduled meetings: a local time in a zone and the occurrences of a series (`time.ts`), the citation chips of meeting summaries: their labels, screen-reader names and the labelling of exported or read-only HTML (`meeting-cites.ts`), the browser hand-overs with the Flowplan Marketplace (`marketplace-handover.ts`) and what the browser gets of its configuration (`marketplace-client-config.ts`), the ink format that notebooks, drawings, PDF markings and covers store: types, limits, parsing, typefaces and shapes (`ink/model.ts`, `ink/fonts.ts`, `ink/shapes.ts`; the ink tools and editors stay in `notebooks`), where the phone and tablet apps are (`app-links.ts`), the relative dates of the built-in templates' example entries (`catalog-dates.ts`) with the HTML blocks of built-in content (`catalog-html.ts`), the rules of saved templates: who manages one, its visibilities, the refusal for a space's tags (`template-rules.ts`) and which URLs name a file of Flowplan that the viewers open (`file-url.ts`: `fileLink`, with which names and files are PDFs: `isPdfName`, `isPdfFile`) and the links and outline of a PDF read in the browser (`pdf-links.ts`), the cleaning of text recognised in handwriting (`ink/recognized.ts`) and a title as an export file name (`export-name.ts`), XML text with its entities resolved (`xml-entities.ts`: `decode`, for the search index's Office text and the viewers' previews), and the person's preferences the bootstrap carries, each a list of values with its type, default, schema and reading (`motion-pref`, `start-screen`, `sidebar-tools-pref`, `text-size-pref`, `text-menu-pref`, `toolbar-pref`, `quote-shortcut-pref`, `page-icon-pref`, `page-mode`, `whiteboard-canvas-pref`, `notification-sound`, `update-notes-pref`, like `clock-pref`; their browser stores stay with the features), so `types.ts` names them without an upward edge), the summary and progress of restoring a backup (`restore-types.ts`) and the device a user agent names (`device-name.ts`), translations: used by everything, including `ui`; `i18n` also holds the the names of security events and rules in German and English (`security-kinds.ts`), the texts of the save status and the report reasons (`save-status`, `content-report-reasons`) and the currency names (`currencies`)|
| platform | `platform` | database, HTTP plumbing, workers, cluster (with the slots counted across processes, `concurrency.ts`, writing a ZIP from buffers and files with the archive size limits: `zip-write.ts`; the names of ZIP entries: `zip-names.ts`; the AI quota counters and their tables, `ai_quota_usage`, `ai_quota_after_usage` and `ai_instance`, with forgetting a person's: `quota-forget.ts`; how many documents and workspace listeners a process holds, read from the hubs' globals: `live-counts.ts`); knows no feature: the usage numbers collected per minute, hour and day (`metrics.ts` with its tables), the hash of an address (`hash.ts`) and the security events' recorder (`security-recorder.ts`); the data steps the database's opening runs are registered by `api` (`data-steps-registry.ts`, see "Data steps" below), and so is how a worker thread starts (`job-worker-registry.ts`, see "Worker jobs" below); the workflow actions `documents` and `folders` take when a page changes (page created by a folder upload, tag added, trashed workflow page paused, workflow page duplicated: `workflow-page-hooks.ts`), registered by the files of `workflows` that own them and failing loudly when missing, and the workspace search `documents` asks (matching pages, the index brought up to date, the saved collections of the query block: `search-port.ts`), registered by `search/search-index.ts` and `search/collections.ts` (`ai/ask.ts` asks the same slot for the index and the term search), and the Markdown export `ai` asks for a page as a prompt (`markdown-export-port.ts`), registered by `import-export/markdown-export.ts` and failing loudly when missing; also the session cookie name (`session-cookie.ts`), each person's stored language (`user-locale.ts`) and the reader of a page's whole answer that `api` registers (`page-data-reader.ts`, like `command-runner.ts`)|
| ui | `ui`, `settings-kit` | design-system components and the client-safe code they and the frame share: whether an AI feature is usable and a page readable, with the AI switch of Funktionen that `feature-modules` registers (`ai-usable.ts`; `ai` re-exports it), page image types with their validation schemas and helpers (`page-appearance`, `cover-credit`), keymap, heading folds, client prefs and their browser stores (motion, sidebar tools, start screen, sidebar folds, side-panel widths), where ticking a task off animates (`task-tick.ts`), the workspace live signal in the browser (`ui/workspace-live.ts`, `ui/use-workspace-signals.ts`), page locations, date formatting (`ui/format.ts`, with how long ago a time was: `ago`), the bridge to the iPhone, iPad, Android and desktop apps (`native-app.ts`), the offline copy's storage with the names of its caches (`offline-store.ts`) and switching offline use off, which the sign-out must not skip (`offline-disable.ts`) and its marker (`offline-marker.ts`: whether offline use is on), what of this tab waits in the offline queue (`offline-pending.ts`), uploads from the browser with their progress, in parts, and the message for a file the browser cannot read (`upload-progress.ts`, `chunked-upload-client.ts`, `unreadable-file.ts`), setting formulas with KaTeX (`math-render.ts`) and loading KaTeX with the first formula (`math-render-lazy.ts`), which notifications, database cells, documents and the formula editor share, a PDF region on its way into a page (`pdf-clip.ts`), the pdf.js loader that previews and the PDF viewer share (`ui/pdf-loader.tsx`: loading a PDF, drawing a page, the first page as a thumbnail, and the requests to the viewer host in `pdf/ui/pdf-viewer.tsx`: `openPdf`, `openPdfPanel`, `PDF_INK_EVENT`; pdf.js itself still loads with `import()` on first use), the link areas and outline of a PDF that the PDF viewer and notebooks show (`ui/pdf-links.tsx`), the question before a link leaves for another site (`ui/link-question.tsx`), the request to open the AI flashcards dialog (`ui/flashcards-ai.ts`), the AI of this workspace as the browser sees it (`ui/ai-context.tsx`: status, availability, provider line; `ui/ai-model-choice.tsx`), the on-device AI (`device.ts`) and the handwriting request with the error of a refused AI request (`ai-request.ts`: `ai/client.ts` re-exports them), which notebooks and whiteboards show, the call this tab is in as files below the calls read it (`active-call.ts`: `calls/ui/call-store.ts` publishes it, on `globalThis`), the reactions under a comment or message (`ui/reactions.tsx`), drawing blocks that start in drawing mode (`ui/ink/drawing-start.ts`), the time tracking button of database views (`ui/row-timer.tsx`), printing a page's lean copy (`ui/print-page.ts`), the QR code dialog of a link or form (`ui/form-qr.tsx`), a person's picture or initials (`ui/contact-avatar.tsx`), whether the screen is as narrow as a phone's (`ui/use-phone.ts`), the small panel anchored at a button that is a bottom sheet on phones, which the meeting block and a record's property editor open (`ui/meeting-popover.tsx`), the date field of cells, field defaults, the calendar view and date chips (`ui/date-input.tsx`), inline formatting as React for cells, published pages and study cards (`ui/inline-text.tsx`), the frame of the file viewers (PDF, Office, spreadsheet, HTML, 3D, 2D: `ui/viewer-state.tsx` while a viewer loads, `ui/viewer-parts.tsx`, `ui/use-viewer-dialog.ts`) and the registry of the host screens and their slots (`host-slots.ts`, see "Hosts and slots" below); the guest links of shared whiteboards and notebooks (`ui/share-guest.tsx`), the question before an address on a public page opens (`external-links.ts`), the sub-page creator the shell registers (`ui/sub-page-create.ts`), the block menu (`ui/block-menu.tsx`) and the messages between a presentation and its presenter window (`ui/presenter-channel.ts`); may translate and call platform helpers. `settings-kit` holds the building blocks of settings screens that features use for their own panels and that know no feature: the level-aware cards and rows (`SettingGroup`, `SettingRow`, `SwitchRow`, `DangerZone`), the settings dialog layout that feature dialogs use (`settings-dialog.tsx`, styles in `app/settings-dialog.css`), the settings level, the list of settings sections with their hash routes and search, the onboarding goals, sources and the getting-started checklist data, and back and forward in the interface (`history-nav.ts`, which reads the settings hash routes) with how a click opens a place (`open-place.ts`) and Android's back gesture with its preview (`app-back.ts`, `back-preview.ts`): in `settings-kit`, not `ui`, because `settings-kit` imports `ui`; also the upload client (`chunked-upload-client`, `upload-progress`, `image-compress`, `thumbhash`, `ui/image-placeholder`, `unreadable-file`), `page-mode-client`, `read-mode`, `unlock-signal`, `dark-theme`, the edge-swipe preferences (`edge-swipe`, `edge-swipe-pref`, `forward-swipe`) and the side dock with the sidebar's width bounds and resize handle (`side-dock`, `sidebar-width`, `ui/sidebar-resize`); `settings-kit` also holds the docked side panel (`ui/side-panel`), the history buttons (`ui/history-buttons`), the settings level in the browser (`settings-level-client`) and the status line of a settings section (`ui/admin-status`) |
| instance | `instance` | the instance's own configuration that `auth`, `workspaces` and every feature read, knowing none of them: the instance settings administrators change (`instance-settings.ts`), the storage quota of a workspace — how much it holds, the default for workspaces without their own figure, and the refusal before a write that would pass it (`workspace-quota.ts`, cut out of `admin/instance-ops.ts`, whose metrics read the same figures from here), the list of features that can be switched off with their entry points (`feature-modules.ts`, with its schema), the read-only state of a moving instance, version, licence and source address (`about.ts`), the upload size limits, the addresses of the app and of its public pages with the APIs that are public (`public-origin.ts`), the group keys that limits are set for, the update-notes level's browser state (the level and the release-note types are `shared/update-notes-pref.ts`), the administrators' ids (`admin-ids.ts`), the security alerts and their delivery (`ops-alerts.ts`) whether a request may read the metrics endpoint (`metrics-token.ts`), the instance-wide AI settings with the person's own (`ai-instance-settings.ts`, `ai-user-settings.ts`; `ai/settings.ts` re-exports them and holds the keys) the ICE servers of calls from the environment (`turn.ts`), the failed connections of calls per day as the administration reads them (`call-failures.ts`; `calls/failures.ts` counts them), the media server's API client (`media-server-api.ts`, which `calls/livekit.ts` re-exports) and its health check (`media-status.ts`), and reading a ZIP from memory with its zip-bomb checks and the per-entry limit that follows the upload limit (`read-zip.ts`; `import-export/archive.ts` re-exports it); imports `platform`, `settings-kit` and `shared` |
| cross-cutting | `auth`, `workspaces`, `admin`, `feature-modules`, `appearance`, `notifications` | services every feature uses; they must not know the features. `auth` holds the sign-in pages with their link back to the app's profiles (`ui/app-profiles-link.tsx`); what it needs of features it asks through `auth-hooks.ts` (see "Auth hooks"). `notifications` holds the queue of Live Activity pushes (`live-activity-queue.ts`) that the timer writes and the Focus filters of the iPhone app that hold pushes back (`mobile-focus.ts`) and the notice a locked page shows instead of a notification (`locked-notification.ts`). What the channels ask of the chat, the calls, the app widgets, the workflows, the tasks, the AI, the databases and the record access they take from the notification hooks (`notification-hooks.ts`; `api/notification-hooks.ts` fills them, loaded by `data-steps.ts`, the API route handler and the job worker), which throw `NotificationHooksNotRegisteredError` when nothing is registered. `workspaces` holds the live signal (`pagesChanged`, `chatsChanged`, …); following it (`watchWorkspace`) stays in `app-shell`. `workspaces` also holds which of the uploads the content still uses (`file-usage.ts`), the encrypted-space flags the sharing needs (`encrypted-space.ts`), the invitation token (`invite-token.ts`), the browser-admin check of the operations (`ops-admin.ts`) and the slot through which sharing a page sends its e-mail (`share-mail.ts`, registered by `notifications/mail.ts`). `workspaces` also holds the page-lock checks that `notifications` and the access checks ask (`page-lock-check.ts`, `lock-ancestors.ts`, `protected-tree.ts`, `unlock-streams.ts`); `page-locks` re-exports them. `auth` also holds the restore form and the plain-http note of the sign-in page (`ui/setup-restore.tsx`, `ui/plain-http-note.tsx`); `admin` holds creating an account for someone else (`account-create.ts`) |
| page-access | `page-locks`, `record-access`, `files` | whether a page is behind a journal PIN or a protection password the person has not opened; who sees and changes which records and properties of a database (with `requireRow`, and `contact-writable.ts`: the properties the LDAP directory keeps in a contact). Both need `auth` or `workspaces`, so they sit above them. `files` (uploads and media) sits here because the access checks of a file ask `page-locks` and `record-access`; so `auth`, `workspaces` and `ui` calling it are upward edges. `files` also holds who has a file open for editing, over WebDAV or in the office editor, and their turn per file (`file-locks.ts`, asked by `webdav` and `office`, which do not know each other), and the types of the media library's duplicate search (`duplicate-types.ts`; the search is `whiteboards/file-duplicates.ts`, which reads the boards, and the uploads into pages and records are `databases/upload-request.ts`, `file-pages.ts`, `file-records.ts` and `media-reuse.ts`, which need the document and database code above `files`). `files` holds the text of Office and OpenDocument files for the search index (`office-text.ts`; it reads the ZIP with `readZip` of `instance/read-zip.ts`, which `import-export/archive.ts` re-exports) and making a sheet of an uploaded file a database (`ui/sheet-as-database.ts`) with where it goes and whether it is offered (`sheet-database-place.ts`), which the media library and the spreadsheet viewer offer, the text of PDFs for the search index in a worker thread (`pdf-text.ts`), and recording and playing short video clips in the browser (`ui/clip-recorder.tsx`, `ui/clip-player.tsx`, `ui/clip-client.ts`, `clip-media.ts`, `clips-shared.ts`), which chat, pages and PDFs show; storing and transcribing clips stays in `calls/clips.ts`, and the browser side of the imports: sending a file with its progress, waiting for the background job, the size limit and what a refused import says (`import-limit.ts`, `ui/import-client.ts`, `ui/import-state.ts`; the import screens stay in `import-export`, the study deck import calls it). |
| document-model | `document-model`, `database-model` | the editor's document schema, with the blocks other features contribute (tasks, draw.io, meetings, study, …), the Yjs ↔ HTML conversion, a record's stored document and its writes (`ensureRowDocument`, `replaceRowDocument`, `syncRowDocument`, `restoreRow`), the tiles of a dashboard page (`dashboard-schema.ts`) and the download of an exported file (`ui/export-fetch.ts`), what every stored document shares (size cap, revision, lineage, authorship, server-side rewrites, share-link projections), the document's live channel (`documentChanged`) and the page helpers features share (page path, mode and width, covers, archive, presence, text links and backlinks, link targets, embeds, oEmbed, library, save status, the property bar folded or open per person: `page-view-prefs.ts`), the React pieces of covers and tags that pages, databases, sub-spaces and published pages share (`ui/cover-frame.tsx`, `ui/cover-credit.tsx`, `ui/tag-symbol.tsx`, `ui/tag-options-context.ts`, the name of a tag or option colour: `ui/color-label.ts`) and a comment's stored content with what reads it on the server and the attachment cleanup of comments (`comment-content`, `comment-extras`, `comment-recipients`), where a text comment sits in the document (`comment-positions`, `inline-comment-types`; with `BLOCK_MOVE_META`, the transaction meta of a block move that `documents` sets and the comments follow), the stored document opened for that (`comment-document.ts`: `withCommentDocument`) and a page's inline comments in an archive (`inline-comment-archive.ts`, which `databases` and `import-export` call), and which block extensions a published page or shared record shows (`public-plugins.ts`, `publicPluginIds`; registering and the rest of the block extensions stay in `marketplace`), the personal visit history the quick search ranks by (`search-visits.ts`) with who looked at a page, what changed since a person's last visit and following pages (`page-activity.ts`), a dashboard page's stored tiles: read, copied and summed up for exports, with the check of a tile's source (`dashboard-tiles.ts`; what a tile shows stays in `home/dashboard.ts`, the number of a database view is `databases/dashboard-metric.ts`), the IME guard of the date, page and tag chips (`ime-guard.ts`) and finding tags by typing (`tag-suggest.ts`), the plain text of editor HTML (`html-text.ts`; `search` re-exports it), what a flashcard shows and derives from a record (`study-content.ts`, `study-cloze.ts`, `study-handwriting.ts`, `row-document-html.ts`: a record's document HTML read without creating it; `study` keeps re-exports), who may create tags, the check of a page property's value and the words of a page's tags and values for the search index (`tag-rights.ts`, `page-property-value.ts`, `page-meta-search-text.ts`; `documents` keeps re-exports), the editor HTML to Markdown conversion (`markdown.ts`; `import-export` re-exports it, `study` reads it), the journal day of a page in SQL (`journal-day-sql.ts`, which the AI's journal questions and `search` share) and the Markdown to editor HTML conversion with its block directives and the task list, repeat phrase and dollar-math rules it reads (`markdown-html.ts`, `markdown-import.ts`, `markdown-directives.ts`, `marked-start.ts`, `task-list-html.ts`, `task-repeat-parse.ts`, `math-dollars.ts`: the Markdown import in `import-export` and the code preview in `documents` share them; `import-export`, `tasks` and `math` keep re-exports), the journal's options, day titles, day document and review reads (`journal-*.ts`; `journal` keeps re-exports), the pages a person may read across workspaces (`readable-pages.ts`; `mobile` keeps re-exports), the operations on an editor's top-level blocks with how a paste keeps linked blocks apart (`document-blocks.ts`, `linked-paste.ts`), what moving a page to the trash revokes and checks (`record-share-revoke.ts`, `workflow-exists.ts`) and the property types guessed from front matter (`frontmatter-types.ts`); features that read or write document content import it instead of `documents`. `database-model` is the model of a database (schema and settings types, the values the database computes (`field-computed.ts`), filters, rollups, field formats, the data of calendar, timeline, gallery, chart and feed views, the event text a calendar or timeline view sends (`calendar-event-text.ts`), the form settings of a database with its survey questions, logic and suggestion lists (`form-settings.ts`, `survey.ts`, `form-logic.ts`, `form-suggestion-list.ts`), the mapping of a database to the issues of a repository (`issue-sync-config.ts`), the data a database page loads: `database-data.ts`, `DatabaseData` with `ContactsData` (and a contact's hover card, `ContactCardData`), which the database view and the feature files that show one share, and what a new database of a kind starts with, on the server and offline: `database-setup.ts`, the inline shorthand of quick capture, date chips and task reminders (`capture-parse.ts`), the "improve text" request of quick capture (`capture-improve.ts`), the placeholders of record and page templates (`record-placeholders.ts`), the order of open tasks and a database's priority (`task-order.ts`), the destinations of moving a page or record (`move-targets.ts`), the query language of saved collections with its simple view (`collection-query.ts`, `collection-simple.ts`) and the filter builder that edits it (`ui/collection-editor.tsx`, `ui/collection-type-name.ts`), which the query block of `documents` and the collections of `search` share, and the database pickers' grouping by space (`ui/database-picker.tsx`) with the placeholder menu of record and page templates (`ui/placeholder-menu.tsx`) and the picker of a move's destination (`ui/move-target-picker.tsx`)) with the person's choice how a click opens pages and records (`page-open-pref.ts`, it needs the record open mode; its browser store `page-open-pref-client.ts` and `ui/database-picker.tsx` are the files with React), pure except six files that read and write the database (`related-data`, `relation-sync`, `repeat-records`, `ticket-refs`, `synced-attendees`: who attends the calendar events behind a record, and `issue-sync-queue`: the records waiting for a push to GitHub, GitLab or Forgejo, which the write paths note) and the browser store `page-open-pref-client.ts`, which keeps the choice in module state (`setPageOpenLocal`); the database screens in `databases` import it |
| editor-kit | `editor-kit` | the editor's plugins and helpers that features build on and that know no feature: auto-links, heading folds, block gaps, slash-command matching and the slash menu (`ui/slash-menu.tsx`; it follows the phone keyboard through `app-shell/ui/mobile-tab-bar.tsx`, an upward edge), collaborators' cursors and selections, node views for captions, flow diagrams and Mermaid, the link icons in front of links, the state of links to issues and pull requests with their hover card (`ui/issue-links-store.tsx`) and the state icon the editor draws at them (`ui/issue-links.tsx`), ticket numbers in text (`ticket-ref-plugin.ts`), a task's due date with its picker (`task-due-plugin.ts`, `task-due-picker.ts`) and its status menu (`ui/task-status-menu.tsx`), the text the writing assistant works on and how it reads and inserts in the editor (`target.ts`, `editor-bridge.ts`), the node views of database metrics and workflow buttons (`ui/metric-view.ts`, `ui/workflow-button.ts`; that of block extensions is `flowlets/ui/plugin-block.ts`), how a comment shows and the field it is written in (`ui/comment-body.tsx`, `ui/comment-composer.tsx`: the composer is a small editor with auto-links; comments, whiteboard pins and chat messages use them; the body is here, not in `document-model`, because it shows the link icons of `ui/page-link-icons-store.tsx`), and the dialogs of the Flowplan Marketplace that `templates`, `whiteboards`, `workflows`, the settings and the shell open (`ui/marketplace.tsx` with `ui/marketplace.css`: publishing a template, a template file, the receiver of `#marketplace-import`; no editor code: here because it knows no feature (it imports `ui`, `i18n`, `platform`, `shared`, `instance` and `feature-modules`) and features build on it, like the comment composer; the package building on the server stays in `marketplace`), the block shortcuts (`block-shortcuts.ts`) and the mention dialog with how it reads dates and people (`ui/mention-picker.tsx`, `date-chip-parse.ts`, `mention-people.ts`) |
| feature | every other module | documents, databases, whiteboards, journal, chat, calls, scheduling, appointments (public booking pages), folders (pages that hold files), file-versions (a file's content replaced, the earlier ones kept), unsent (text kept on the device until it is sent), vocabulary (words of a space marked in texts, with their card), …; appending HTML to a stored document (`documents/append-html.ts`) is in `documents` and changing a stored whiteboard (`whiteboards/whiteboard-change.ts`) in `whiteboards`, so their callers need not import `mcp`; the editor plugins and node views of `tasks`, `databases`, `ai`, `home`, `marketplace` and `workflows` are in `editor-kit`, so the editor need not import those features for them; small pieces the editor, database views and other features take from `offline`, `pdf`, `comments`, `issues`, `notebooks`, `timetracking`, `journal`, `whiteboards`, `documents` and `app-shell`, and what `offline` and `viewers` took from `databases`, `templates`, `notebooks`, `mobile`, `pdf` and `import-export`, are in `shared`, `ui`, `settings-kit`, `files`, `document-model` and `database-model` (above); the suggestions of the start page's "Fokus & Zeit" widget (`home/time-targets.ts`) are in `home`; the whole page on a whiteboard's large page card is `documents/ui/page-card-doc.tsx`, and every file that shows a board (`app-shell/ui/workspace-app.tsx`, `split-pane.tsx`, `publishing/ui/shared-canvas.tsx`) passes it as the board's required `PageCardDocument` prop (`documents/ui/page-card-lazy.ts`), because `whiteboards` sits below `documents`; `calls` owns the server side of scheduled meetings, which is built on calls: the meetings themselves (`calls/meetings.ts`), their guests and guest links (`guests.ts`, `guest-call.ts`, `call-guest-link.ts`, `tokens.ts`), the call context "meeting" (`call-context.ts`), the iCalendar invitations (`ics.ts`), the live signal of the meeting lists (`live.ts`) and, pure, the limits and address of a meeting that the meeting UI shares (`meeting-rules.ts`); `scheduling` keeps the commands, free/busy, polls, the public answer links and the reminders, with the meeting UI; the status source "Im Meeting" is `chat/presence.ts`; the button for a meeting note on a journal day is `journal/ui/meeting-note-button.tsx` |
| screens | `screens` | the two host screens, the editor (`ui/editor.tsx`) and the database view (`ui/database-view.tsx`), which show the UI of most features, and the parts only the database view shows: its tools menu and panels (`ui/database-tools.tsx`, `ui/database-tool-panels.tsx`), the time report of those panels, which the time settings show too (`ui/time-report.tsx`), and the calendar view (`ui/database-calendar.tsx`), and the page of an end-to-end encrypted space with its own editor, which only the shell shows (`ui/encrypted-page.tsx`: the gate and the title field, `ui/encrypted-editor.tsx`): above every feature, so what they take from the features is a downward edge; below `settings` and the shell, from which they take what they need through slots (see "Hosts and slots") |
| settings | `settings`, `admin-console` | the settings screen composes every feature's settings panel. `admin-console` holds what the administration screens report about and set for every feature, server side: the monitoring overview with its recommendations (AI statistics, calls and media server health: `admin-monitoring.ts`, `recommendations-data.ts`), the limits file and the settings file (`limits-file.ts`, `settings-file.ts`) and where the Feedback entries lead (`feedback-target.ts`); `admin` keeps the services other modules use (metrics, alerts, backups, maintenance notice) and imports no feature: the work of features that its workers run is the list in `api/instance-duties.ts`, which `instrumentation.ts` passes in |
| shell | `app-shell` | the client frame (sidebar, routing, dialogs) may import anything. Its device layout hook (`ui/use-workspace-layout.ts`) restores and saves the sidebar, document list and Ask panel layout, and its centre-page hook (`ui/use-center-page.ts`) keeps the centred page in the address (`?center=`) and returns focus to the opening element; `ui/workspace-app.tsx` calls the frame's feature hooks in a fixed order, each in its feature's folder (`ui/shell-data/`, `ui/navigation/`, `ui/frames/`, `ui/journal/`, `ui/new-page/`, `ui/page-view/`, `ui/preferences/`, `ui/shortcuts/`, `ui/dialogs/`, `ui/sidebar/`, `ui/page-selection/`), keeps the render-time ref writes, collects what the hooks return in one `ShellModel` (`ui/shell-model.ts`) and renders its sections with it: the sidebar (`ui/sidebar/shell-sidebar.tsx`), the top bar with the page menu (`ui/top-bar/`), the screens and the open page (`ui/page-view/`), the split frames (`ui/frames/split-frames.tsx`) and the dialogs (`ui/dialogs/`, `ui/new-page/new-page-dialogs.tsx`); the templates' parts (`ui/templates/`), the palette's commands (`ui/palette-actions.ts`), the hooks `ui/use-offline-journal.ts`, `ui/use-file-page-drops.ts`, `ui/use-doc-list-place.tsx`, and the lazy views (`ui/lazy-views.tsx`); it registers the host screens and their slots (`ui/host-registration.ts`, imported by `ui/workspace-app.tsx`, see "Hosts and slots") |
| api | `api` | the command API (`api.ts`) and its OpenAPI document (`openapi.ts`) compose every feature and read `app-shell` preferences; the data steps of the migrations (`data-steps.ts`) read features and register themselves with `platform` when the file loads; the worker jobs (`worker-jobs.ts`) and the worker thread's entry (`workers/job-worker.ts`) import features, and `job-worker-start.ts` registers with `platform` how a thread starts; moving a task of My tasks and changing several at once (`my-task-move.ts`, `my-tasks-batch.ts`) only the command API calls, and they call it back; what the record view shows around a record in one request (`record-context.ts`) and setting up a starter template with its survey (`starter-templates.ts`, also called by the sample space: an upward edge) with the example workspace of the public demo (`demo-content.ts`, which `auth/demo.ts` asks for through `auth-hooks.ts`), Slack thread replies that become comments (`slack-replies.ts`: an inbound webhook that runs `command()`, so it is here and not in `comments`); lower files that call `command()` back are upward edges |

The table is data: `scripts/modules/layers.json`, with a one-line reason
per module. A module not listed there is a feature.

`settings` sits above the features, not with the cross-cutting modules:
35 of its panel files import from `ai`, `documents` and other features,
while the features mostly import only its building blocks. Those live
below the features: the form primitives in `ui` (`ui/ui/form-primitives.tsx`),
the level-aware cards and rows (`SettingGroup`, `SettingRow`, `SwitchRow`,
`DangerZone` in `settings-kit/ui/settings-ui.tsx`) with the settings level
and the section list in `settings-kit`. It sits below
`app-shell` because the frame opens the settings screen.

### Data steps

The SQLite driver receives its synchronous operations from `platform/db.ts`.
The driver connection owns the opening gate. The same registration that
installs the migrations supplies storage, PostgreSQL restore and index
setup. The gate reads the required provider from `data-steps-provider.ts`,
so it does not import the services that query the database.

The data steps of the migrations (`modules/api/data-steps.ts`) read
features, so `platform` does not import them. The file registers them when
it loads (`registerDataSteps` in `modules/platform/data-steps-registry.ts`);
the database's opening (`dbContext.hooks.open` in `platform/db.ts`), the
restore of the cluster leader (`cluster/duties.ts`) and readiness
(`cluster/health.ts`) take them with `registeredDataSteps()`. Without a
registration that call throws `Data steps are not registered: import
"@/modules/api/data-steps" before the database is opened …`
(`DataStepsNotRegisteredError`, code `DATA_STEPS_NOT_REGISTERED`). The
opening hook takes the registration before anything else, so without it no
step runs; the query that started the opening, and every later query on
that database handle, rejects with that error, also after a late
registration (the handle does not try the opening again: the entry point
has to be fixed). `closeDatabase()` and `reopenDatabase()` drop the handle;
the next one runs an opening of its own. The opening
shows as failed, readiness reports it, and the health routes answer 503 or
fail. Every other failure of the opening is logged, marks it failed and
done, and the query goes on.

Every entry point that opens the database loads the file first:

| Entry point | Registration |
|---|---|
| Start server (`pnpm dev`, `pnpm start`, the standalone `server.js`, each process of `scripts/processes.mjs`) | `instrumentation.ts`, before `startInstance` and before the `!primary` return |
| the tests (`pnpm test`, `test:db`, `fuzz`, children started with `cleanup.mjs`) | `tests/helpers/cleanup.mjs`: loads the file when the database opens |
| test children without `cleanup.mjs` | `tests/helpers/cluster-instance.ts`, `process-worker.ts`, `workflow-instance.ts`, `migrate.fixture.ts` |
| scripts | `scripts/marketplace-official.mjs`, `push-relay-key.mjs`, `db-pg-schema.mjs`, `db-bench.mjs`, `bench-import.ts` |

Worker threads (`platform/worker-pool.ts`, see "Worker jobs") read on a connection of their own
and never run the opening steps. The container's helper scripts
(`db-migrate.mjs`, `db-schema.mjs`, `db-search-rebuild.mjs`, `move.mjs`,
`decrypt.mjs`) do not open the database through `platform/db.ts`. A new
entry point that opens the database adds `await import("@/modules/api/data-steps")`
before it does.

The same file registers what a record's write paths hand to the features
above `databases` (`modules/databases/record-hooks.ts`: workflows and rules
after a record is created or changed, task indexing of a restored record,
the trash and move of a record's sub-pages, the tags of a record that
becomes a page; `modules/api/record-hooks-register.ts`, which the worker
thread loads itself). A record write before that registration fails with
`RecordHooksNotRegisteredError`, so every entry point above also covers it.

### Worker jobs

The jobs a worker thread runs (`modules/api/worker-jobs.ts`) are the
features' own functions, and the thread's entry
(`modules/api/workers/job-worker.ts`) imports that list, so `platform` names
neither. `modules/api/job-worker-start.ts` registers how a thread starts
when it loads (`registerJobWorker` in
`modules/platform/job-worker-registry.ts`); the pool
(`platform/worker-pool.ts`) takes it with `registeredJobWorker()`. The
literal `new Worker(new URL("./workers/job-worker.ts", import.meta.url), { env, workerData, name })`
stays in that api file: Turbopack bundles the entry as a worker chunk only
from that literal, in every bundle that loads the file, and only when it
can read the options object (passed on as one unknown value it copies the
`.ts` file as an asset instead, which the standalone server cannot run), so
the options are spelled out key by key (`JobWorkerOptions` in the registry
names them). Under tsx the TypeScript file runs as it is. The job names reach `offThread()` by
declaration merging: `worker-jobs.ts` extends the registry's `WorkerJobs`
interface, so `platform` imports no type from api.

Without a registration a job sent to the pool fails, whether a thread
would start or not (`ifFree` too): `offThread()` rejects with `The job
worker is not registered: import "@/modules/api/job-worker-start" …` and
the work does not run on the request thread. With no pool in use
(`FLOWPLAN_WORKERS=0`, inside a transaction, inside a worker thread) the
work runs here as before and needs no registration.

A worker thread has its own module graph and `globalThis`: it never sees
the registration and needs none. The entry imports the job list itself.

| Entry point | Registration |
|---|---|
| Start server (`pnpm dev`, `pnpm start`, the standalone `server.js` of the image, each process of `scripts/processes.mjs`) | `instrumentation.ts`, next to the data steps, before `startInstance` and before the `!primary` return |
| the tests (`pnpm test`, `test:db`, `fuzz`, children started with `cleanup.mjs`) | `tests/helpers/cleanup.mjs`, in the test's main thread |
| test children without `cleanup.mjs` | `tests/helpers/cluster-instance.ts`, `process-worker.ts`, `workflow-instance.ts`, `migrate.fixture.ts` |
| scripts | `scripts/bench-import.ts`, `marketplace-official.mjs`, `push-relay-key.mjs`, `db-pg-schema.mjs`, `db-bench.mjs` |

Every file that loads `modules/api/data-steps.ts` reaches the senders of
jobs (through `api/api.ts`), so an entry point that adds the data steps
adds `await import("@/modules/api/job-worker-start")` with them.

### Workflow node implementations

The executions of the workflow node types (`modules/workflows/nodes/`)
read features, so the engine (`modules/workflows/engine.ts`) and the
inline walker (`modules/workflows/inline.ts`) do not import them: the
aggregation (`modules/workflows/nodes/index.ts`, `NODE_IMPLS` and
`EXTERNAL_NODES`) registers both with the registry
(`modules/workflows/node-registry.ts`) when it loads, and they take them
from there (`registeredNodeImpls()`, `registeredExternalNodes()`). The
object the file registers is the object every caller gets, so every
entry that runs workflows sees the same 26 implementations. The entries
that load it are the ones that run steps:

| Entry point | Registration |
|---|---|
| the workflow worker (every instance, started by `instrumentation.ts`) | `modules/workflows/queue.ts` imports `./nodes/index` |
| everything that opens the database (the Start server, the tests through `tests/helpers/cleanup.mjs`, the test children and the scripts of "Data steps") | `modules/api/data-steps.ts` imports it; no step runs before the database is opened |
| a worker thread (`modules/platform/worker-pool.ts`) | `modules/api/workers/job-worker.ts` imports it (a job may write a record and run a workflow's inline part there) |

The two journal steps (`action.journal.append`, `action.journal.read`) are
not in that aggregation: they need the journal and the Markdown import, both
above `workflows`, so they live in `modules/import-export/nodes/journal.ts`
and register their implementations into the same registry when it loads
(`registerNodeImpls` adds to what is registered). `modules/api/data-steps.ts`
and `modules/api/workers/job-worker.ts` import it next to `nodes/index`; the
queue gets it through the data steps that `instrumentation.ts` loads first. A
step whose file was not loaded fails with "Knotentyp … ist hier nicht
verfügbar" (`engine.ts`), it is never skipped.

Without a registration the getter throws
`NodeImplsNotRegisteredError` (`NODE_IMPLS_NOT_REGISTERED`), naming
`@/modules/workflows/nodes/index` to import, as a missing data-steps
registration does for the database. `dispatch.ts` and `automations.ts`
deliberately do not load it: they sit inside the import cycle the
registry cuts (the implementations reach them back through
`modules/api/api.ts`), so loading it there would put the aggregation
back into the cycle.

### Auth hooks

`auth` must not know the features, but a few of its operations need one
step of a feature each: account deletion stops the running timer, account
merge rewrites mentions in documents and rekeys direct conversations, an
appended encrypted update reaches the open editors, revoking a share link
drops its live projections, the emergency access asks the page locks and
exports Markdown, and the demo builds its example workspace
(`demo-content.ts`, in `api`). `modules/api/auth-hooks.ts` names those
steps and registers them with `modules/auth/auth-hooks.ts` when it loads;
`api.ts` and `data-steps.ts` import it, so every route through `api.ts`
and every entry point that opens the database has them. Each operation asks
(`authHooks()`) before it changes anything; with nothing registered it
throws `AuthHooksNotRegisteredError` (code `AUTH_HOOKS_NOT_REGISTERED`)
naming the file to import, never skips a step. The registry is on
`globalThis`.

### Space content steps

Three steps of `modules/workspaces` read features above it: what a new
notebook or workflow page starts with (`createNotebook`,
`createWorkflowRecord`), the copy of a page tree for starter content
(`duplicatePages`) and mapping the tags and properties of pages that move
out of a sub-space (`moveForeignMeta`, `applyMovePlan`). `workspaces` does
not import them: `modules/api/space-content-steps.ts` registers them with
`modules/workspaces/space-content-registry.ts`, and `modules/api/data-steps.ts`
(every entry point that opens the database) and the job worker thread
(`modules/api/workers/job-worker.ts`) load it. Without a registration
`spaceContentSteps()` throws `SpaceContentStepsNotRegisteredError`
(`SPACE_CONTENT_STEPS_NOT_REGISTERED`) naming the file to import; the
registry is on `globalThis`.

### What chat registers with calls and the archive

`calls` and `import-export` sit below `chat`, so they do not import it. What
they need of it, `chat` registers when `modules/chat/chat-registrations.ts`
loads (`modules/api/api.ts` and `modules/api/data-steps.ts` import it; so
does every entry that reaches them):

- a conversation as the context of a call (`chat-calls.ts`:
  `registerCallContext`), what the call log and a poll's result ask of the
  chat (`chat-call-conversation.ts`: `registerCallConversation` of
  `modules/calls/call-context-registry.ts`, the readable conversations and a
  message as the person) and where a conversation's recording goes
  (`chat-recording.ts`: `registerRecordingTarget` of `calls/recording.ts`);
- the chat part of a workspace archive (`chat-archive.ts`:
  `registerChatArchive` of `modules/import-export/archive-chat.ts`, loaded by
  `data-steps.ts` and by the files that import the archive).

Without a registration they throw `CallConversationNotRegisteredError` and
`ChatArchiveNotRegisteredError` naming the file to import. The chat of a
conversation's call (`chat/ui/call-conversation-chat.tsx`) reaches the call
panel through the shell's slot `ConversationCallChat`
(`app-shell/ui/host-registration.ts`, "Hosts and slots" below). Do not-disturb
(`notifications/do-not-disturb.ts`) is below `chat` for the same reason: the
ringing of calls and push read it.

### Files, their versions and folders

The order is `files` < `databases` < `file-versions` < `folders` <
`publishing` and `import-export`. What a lower one asks of a higher one goes
through two slots, both filled by
`modules/api/file-containers-registration.ts` with lazy loaders
(`modules/api/api.ts` imports it, and through it `data-steps.ts` and the job
worker):

- `modules/files/file-containers.ts` (`fileContainers()`): who may read a
  chat's file, the files of hidden records, the name a file gets in a folder
  and that the folder changed (`nameInFolder`, `folderEdited`; the upload, the
  rename and the versions ask), and replacing a file's content
  (`versionBlocked`, `requireVersionChange`, `versionRoom`,
  `replaceFileContent`; the upload and the rename in `databases` ask). The
  types of a new content (`NewContent`, `Replaced`) are there too.
- `modules/folders/public-tree.ts` (`registeredPublicTree()`): the pages a
  share link shows, for the ZIP of a shared folder and the question before a
  move whether the target is public.

Without a registration they throw `FileContainersNotRegisteredError` and
`PublicTreeNotRegisteredError` naming the file to import. The question about
names a folder already has (`folder.sameNames`) is in `folders`
(`folder-same-names.ts`), because it reads a folder and its files' versions.

### What the booking pages register

`appointments` is built on `calls`, `calendar`, `scheduling`, `rooms`,
`forms`, `capture`, `publishing` and `workflows`, so none of them imports it.
What two of them ask of a booking, `modules/appointments/registrations.ts`
registers when it loads (`modules/api/api.ts` and `modules/api/data-steps.ts`
import it; the job worker thread gets it through `api.ts`):

- the booking of a meeting (`registerMeetingBookings` of
  `modules/calls/meeting-bookings.ts`): who booked it, the booking's own
  mails, and the booking following a meeting that moves or goes;
- whose bookings start a workflow (`registerBookingTriggers` of
  `modules/workflows/booking-triggers.ts`): the pages a person may follow,
  whether a trigger fits and its output.

Without a registration they throw `MeetingBookingsNotRegisteredError` and
`BookingTriggersNotRegisteredError` naming the file to import. The rounds need
no slot, `api` runs them: the visitors' reminders after the meetings' round
(`notification-hooks.ts`, `scheduling.dueRound`), and the calendars of the
booking pages as the argument of `startCalendarSyncWorker`
(`server-workers.ts`). The meeting screen (`scheduling/ui/meeting-view.tsx`)
takes the question about a changed calendar event and the handover to another
member from the shell's slots `CalendarChanged` and `HostChange` ("Hosts and
slots" below).

### Hosts and slots

The editor (`modules/screens/ui/editor.tsx`) and the database view
(`modules/screens/ui/database-view.tsx`) are the two **host screens**:
they show the UI of most features, and they sit in a layer of their own,
`screens`, above the features and below `settings` and the shell. What a
host takes from a feature is a downward edge. Feature files that show one
inside themselves – a record's document (`databases/ui/row-document.tsx`), a
related record (`databases/ui/related-record.tsx`), a linked database
(`databases/ui/linked-database.tsx`), a synced block
(`documents/ui/synced-block.tsx`), a dashboard (`home/ui/dashboard-view.tsx`)
– would import upward, so they do not load them with `import()`: they call
`loadHost("editor" | "databaseView")` of `modules/ui/host-slots.ts` inside
the same `dynamic()`, `loadView()` and options as before. The type they
need of the database view, `DatabaseData` (with `ContactsData`), is in
`modules/database-model/database-data.ts`, with `FormConfig` of
`database-model/form-settings.ts` in the same module. And a
host takes what it needs from a layer above its own with `slot(name)`:
today the shell's docked side panel (`slot("SidePanel")`, read once when
`database-view.tsx` loads) and the shell's on-screen keyboard hook
(`slot("useSoftKeyboard")`, the hook function itself, read once when
`editor.tsx` loads, so every render calls the same hook). The upload queue
(`files/ui/file-page-uploads.tsx`) takes the question for names a folder
already has the same way: `slot("SameNamesDialog")`, the dialog of
`file-versions/ui/file-versions-dialog.tsx`, which sits above `files`. All are
registered when `modules/app-shell/ui/host-registration.ts` loads
(`registerHosts`, `registerSlots`); it holds only `() => import(…)` loaders
of the hosts, so each host keeps its own async chunk, and the value of each
slot (a component as its `lazy()`). The types reach `loadHost()` and
`slot()` by declaration merging: the registration file extends the
registry's `Hosts` and `Slots` interfaces, so `ui` imports no type from
above, and a missing host or slot fails `tsc` there.

Rule: no file of the feature layer or below loads a file of the `screens`
layer at run time (`import()`, `dynamic()`, `lazy()`, static import); only
the registration file and the shell's frame (the lazy views of
`workspace-app.tsx` in `lazy-views.tsx`, `split-pane.tsx`) load the hosts, and a host loads the other only through
`loadHost()`. A host imports nothing from `settings`, `app-shell` or `api`:
it reads a slot. `tests/host-loads.test.ts` checks this by layer
(`layers.json`) over every file under `modules/`, the hosts included, and
says what to write instead; it also fails on an `import()` with a computed
argument in the feature layer or below (no check can see what it loads),
except the two it lists with their reason (`files/pdf-text.ts`,
`viewers/ui/viewer2d/parse-worker.ts`: scripts the bundler must not
follow). Type imports are not loads; the boundary check counts them.

Without a registration `loadHost()` and `slot()` throw at once: `The host
"editor" is not registered: import "@/modules/app-shell/ui/host-registration"
before a host loads (it registers the host loaders and the slots; …)`, and
`The slot "SidePanel" is not registered: …`. They throw inside the loader
that `dynamic()` calls, not as a rejected `import()`: `loadView()`
(`ui/ui/view-fallback.tsx`) turns a rejected import into "This part of the
app could not be loaded" and fires the outdated-build check
(`STALE_CHUNK_EVENT`), which would hide the cause. A thrown error goes past
`loadView()` and `React.lazy` (`next/dynamic` calls the loader inside
`lazy()`) to the nearest error boundary: the console shows the error with
its text (in development the error overlay), the user the boundary's
message (in the workspace `ViewBoundary`: "This part of the app could not
be loaded" with "Try again", which throws again); the build check that
boundary asks for (`CHECK_EVENT`) reloads only a page of an older build.
`loadHost()` also checks that the slots are registered, so a host that
reads a slot when its chunk loads never fails inside that chunk (which
would be a rejected import again). Registering twice: in production the
first registration stays (a bundle may hold the file twice; the slot's
component keeps its identity), in development a later one replaces it (hot
reload). A host keeps the slot values it read when its module ran: after a
hot reload of the registration file alone, `database-view.tsx` keeps its
`SidePanel` and `editor.tsx` its `useSoftKeyboard` until the host's own
module runs again or the page reloads (development only).

Every entry point that can show a host or one of the five feature files
goes through `workspace-app.tsx` (runtime import graph, static imports and
`import()`, from each code file under `app/` plus `proxy.ts` and
`instrumentation.ts`; then the same with `workspace-app.tsx` cut out):

| Entry point | Reaches a host | Without `workspace-app.tsx` |
|---|---|---|
| `src/routes/index.tsx` (the workspace) | yes: `app-shell/ui/app-entry.tsx` → `import("./workspace-app")` (also through `capture/ui/start-capture.tsx`) | none of the seven files |
| `src/routes/share.$token.index.tsx`, `src/routes/share.$token.$pageId.tsx` (published and shared pages, `read-only-document.tsx`, `public-record-peek.tsx`) | no | – |
| `src/routes/templates.index.tsx`, `src/routes/templates.$id.tsx` (template gallery and preview) | no | – |
| Forms, tickets, meeting links, presenter, share target, sign-in, account pages, reports and API docs in `src/routes/` | no | – |
| `src/routes/__root.tsx`, metadata, resource and API handlers, `proxy.ts`, `instrumentation.ts` | no | – |

The Node adapter invokes `src/server.ts` for dynamic requests. `app/http-entry.ts` applies the HTTP policy and request-local cookie store before dispatch. A fresh Router and QueryClient are created for each SSR request. The browser reuses its QueryClient within a session. Cache entries are scoped to the account and cleared when signing out. Pages, records and live documents retain their revision, offline and Yjs synchronization rules.

The workspace accepts legacy fragments and validated `/w/` links. These links resolve to fragments while older clients still generate them. The server sends the workspace shell and the application authorizes each subsequent read. Published pages use the public data projection in `src/server/share.ts`.

Only `src/routes/index.tsx` reaches a host. A new entry point that shows a
host without `workspace-app.tsx` imports the registration file itself.

## 3. Rules

For each import between two different modules:

- **upward**: the imported module is in a higher layer.
- **peer-cycle**: same layer, and the two modules are in one cycle of the
  same-layer graph. A cycle through several layers always contains an
  upward edge, which is reported already.

Edges are counted at file level. Runtime and type-only edges are reported
separately; both count. Type-only means `import type`, `export type … from`,
an import whose every specifier is `type`-prefixed, `typeof import("…")`
and `import("…").Name` in a type position. Runtime means everything else:
static imports, side-effect imports (CSS too), `export … from`, `import()`,
`require()` and `new URL("./file", import.meta.url)` worker entry points.

The check does not see specifiers built at run time (template strings with
`${…}`, variables, `new Worker(script)`), CSS `@import` inside `.css`
files, or bare package names.

## 4. Running the check

```
node scripts/modules/boundaries.mjs                   summary: violations, cycles, per module, top files
node scripts/modules/boundaries.mjs --json            everything, including each violating edge
node scripts/modules/boundaries.mjs --write-baseline  rewrite scripts/modules/boundaries-baseline.json
node --import tsx --test tests/module-boundaries.test.ts
```

`tests/module-boundaries.test.ts` runs in `pnpm test` (about 2 s) and fails when:

- a file exists under `lib/` or `components/`;
- an edge violates a rule and is not in the baseline: fix it, or, if it is
  intended, run `--write-baseline` and justify the new entry in the commit;
- the baseline lists an edge that no longer violates ("baseline is stale"):
  run `--write-baseline` and commit the shorter list;
- the module-level cycles differ from the baseline;
- any file cycle exists. The scanner checks runtime imports separately and
  then includes type-only imports so a type edge cannot close a loop either.

## 5. Shrinking the baseline

`boundaries-baseline.json` holds sorted `"importer -> imported"` strings,
one list for runtime and one for type-only edges, plus the module-level
cycles. No line numbers and no counts, so unrelated edits do not touch it
and one violation cannot silently replace another.

To shrink it: pick a file from "most violations" in the summary, move the
shared code it needs down a layer (or invert the dependency with a
registry the lower module owns), run `--write-baseline` and commit the
diff. The test forces this: a removed violation that stays in the baseline
fails as stale.

## 6. Merging upstream

Upstream still has `lib/` and `components/`, so a plain `git merge`
conflicts on every moved file and every changed import line.
`node .claude/skills/sync-upstream/sync-upstream.mjs [--ref upstream/main] [--dry-run]`
applies the same deterministic move (`move.mjs` with `modules.json`) to the
merge base and to the upstream tip in scratch worktrees, then merges HEAD
against those two moved trees. Only real content conflicts remain.

`modules.json` moves whole files and keeps their names. When the fork moves
some exports of a file into another file (a knot cut),
`.claude/skills/sync-upstream/redirects.json` lists them; `redirect-imports.mjs`
re-points the import lines in both moved trees, so callers merge cleanly
and a new upstream caller imports from the new file. An upstream edit
inside a moved declaration still conflicts in the old file (HEAD deleted
it there): port it to the new file by hand.

Before running it, add every new top-level upstream file under `lib/` or
`components/`, and every `app/*.css` they import, to `modules.json`; the
script lists the missing ones and stops. With conflicts nothing is
changed and the conflicted paths are printed. Without, the result is one merge commit with HEAD and the upstream
ref as parents. After a merge, run the boundary check: new upstream code
can add violations, which go into the baseline with the merge commit.

### The port list

`node .claude/skills/sync-upstream/port-list.mjs [--from <sha>] [--to <ref>] [--json] [--only <category,…>]`
says, per upstream declaration, what the fork must do with an upstream
range (default: the last `Upstream-Reviewed:` sha → `upstream/main`).
`sync-upstream.mjs` prints it before merging, in dry runs too. Categories:
`rewritten` (port by hand), `moved` (apply in the file it moved to),
`new-in-split-file` (added to a split file next to or using moved code:
the hint names where it probably belongs), `unmapped` (map it first),
`gone` (the fork deleted it, decide), `other` (non-code files), `auto`
(the merge carries it).

Provenance has three levels: `modules.json` (file → module),
`redirects.json` (exported names moved to another file) and
`rewrites.json` (declarations the fork re-implemented: `from` the fork
path of the upstream file, `names`, `to` the fork file or files, `note`).
Private helpers that moved with a split are not listed: a name missing
from the `from` file and present in a `to` file at HEAD counts as moved.

After a real sync the local branch `upstream-moved` gets a commit whose
tree is the moved upstream tip: `git diff upstream-moved~1 upstream-moved
-- modules/<m>` shows upstream's change in fork paths.
