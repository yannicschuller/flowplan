# Watch API (#1471) – contract

Status: **contract v1**, implemented (pinning: API only, used by the iPhone app; the web settings list and unpin) on the server branch `feat/watch-api`
(`lib/watch*.ts`, `app/api/watch/[action]/handler.ts`). The watchOS app
(flowplan-app) and the Android phone app's watch-friendly notifications code
against this file. A change of a shape here changes all three.

Everything below is JSON over HTTPS. Times are epoch milliseconds, days are
`YYYY-MM-DD` (the phone's or watch's local day), zones are IANA names.
Errors answer `{ "error": "…" }` with the HTTP status, the message in the
profile's language (`?lang=de|en|fr`, else `Accept-Language`), as the
mobile widget API does. Every answer carries `Cache-Control: no-store`
except the snapshot (below).

## 1. Who may call what

| Credential | Where it comes from | Reaches |
|---|---|---|
| Session cookie of the phone app's web view | signing in in the app | `POST/DELETE /api/watch/token`, `GET /api/watch/devices`, `GET/POST/DELETE /api/watch/pins` |
| Device token `Bearer fpd_…` of the phone installation | `POST /api/mobile/register` | the same as the session, plus `GET /api/watch/snapshot` and `POST /api/watch/actions` (the phone bridge: WatchConnectivity relays the watch's requests with the phone's own token, same shapes) |
| Watch token `Bearer fpw_…` | `POST /api/watch/token` | **only** `GET /api/watch/snapshot`, `POST /api/watch/actions`, `DELETE /api/watch/token` (sign out itself) and `POST /api/watch/audio` (voice note audio) |

A watch token is refused (401, as no token at all) by every other route of
the instance: `/api/command`, `/api/upload`, `/api/mobile/*`, `/api/mcp`,
pages, exports, settings, administration. Personal API tokens (`fp_…`) are
refused by every `/api/watch/*` route (403).

Rights are always the person's own, as on the web: page, record, property
and chat permissions, journal PINs, locks, read-only instances (423 for a
change while the instance moves). A watch never gets administration rights
and never more than the person has.

### Scopes of a watch token (fixed, returned with the token)

```
tasks.read     today's, overdue and My tasks
tasks.write    tick off, postpone
capture        quick capture into the inbox or as a task, voice note audio
timer          time tracking timer start/stop/state
focus          focus sessions start/stop/state
calendar.read  events of today and tomorrow (with join link)
chat.read      unread conversations and mentions (last messages)
chat.write     reply in a conversation or to a mention
approvals      answer workflow approvals (approve needs the watch's confirmation key)
journal        journal question of the day, mood and a short entry
habits         tick habits of the pinned habit databases
quick          pinned database quick actions (only pinned records/fields)
```

No pages, no search, no settings, no exports, no administration.

## 2. Watch token

### POST /api/watch/token

Credential: session cookie (with the web view's Origin) or `Bearer fpd_…`.
The new watch token belongs to that session (the phone's profile): it stops
working when that session ends (signing out in the app, "Sign out" under
Settings → Account → Signed-in devices, account disabled), when it is
revoked, or after 90 days without use. Using it keeps the phone's session
alive like the widgets do.

Request:

```json
{
  "watchId": "6f1c2b9e-…-uuid",      // stable per watch app installation and profile
  "name": "Yannic's Apple Watch",      // ≤ 80, shown in the settings
  "model": "Apple Watch Ultra 2",      // ≤ 80, optional
  "platform": "watchos",               // "watchos" | "wearos", default "watchos"
  "appVersion": "1.4.0",               // ≤ 40, optional
  "approvalKey": "base64url(SHA-256(secret)), 43 chars"   // optional, see §5 approval.answer
}
```

Answer 200:

```json
{
  "id": "uuid of this watch entry",
  "token": "fpw_…",                    // shown once; only its hash is stored
  "scopes": ["tasks.read", "tasks.write", "capture", "timer", "focus", "calendar.read", "chat.read", "chat.write", "approvals", "journal", "habits", "quick"],
  "approvals": true,                   // an approvalKey was registered
  "createdAt": 1766300000000
}
```

The same `watchId` again replaces the entry: the previous token stops at
once. At most 10 watches per account (409). 10 requests per person and hour
(429). An `Idempotency-Key` retry never gets the token again (409).

### DELETE /api/watch/token

- With `Bearer fpw_…`: the watch signs itself out. `{ "ok": true }`.
- With the session or `Bearer fpd_…` and `?id=<watch id>` (or body
  `{ "id": "…" }`): revokes that watch. `{ "ok": true, "removed": true|false }`.

### GET /api/watch/devices

Session or `fpd_`: `{ "watches": [ { "id", "name", "model", "platform", "appVersion", "createdAt", "lastUsedAt", "approvals": bool } ] }`.

## 3. Pinned quick actions ("pin to watch")

Pins are per person. A pin names a database property the watch may change,
either on one record or on the first records of a view.

### GET /api/watch/pins → `{ "pins": [Pin] }`
### POST /api/watch/pins (session or `fpd_`)

```json
{ "pageId": "uuid", "rowId": "uuid", "fieldId": "f1", "label": "Water" }      // one record
{ "pageId": "uuid", "viewId": "v1", "fieldId": "f1", "label": "Shopping" }    // a view: its first 8 records
{ "pageId": "uuid", "kind": "habits" }                                       // a habit database (checkbox properties per day)
```

Answer `{ "pin": Pin }`. Checked when pinning and again on every use: the
person must be able to write the record and the property (as on the web);
the property's type must be one of `checkbox`, `select`, `status`,
`number`, `text` (`kind` is derived from it). At most 20 pins per person
(409). Pages of end-to-end encrypted spaces or behind a journal PIN cannot
be pinned (409).

```json
Pin = { "id": "uuid", "kind": "field" | "view" | "habits", "pageId", "rowId"?: "uuid", "viewId"?: "…", "fieldId"?: "…", "label": "…", "createdAt": 0, "database": "Health", "field": "Water" }   // names only in GET (empty when no longer readable)
```

### DELETE /api/watch/pins?id=<pin id> → `{ "ok": true }`

## 4. GET /api/watch/snapshot

Credential: `fpw_` or `fpd_`. Query: `today=YYYY-MM-DD` (the watch's day,
default the server's day in `zone`), `zone=Europe/Berlin` (default UTC),
`lang`. 60 requests per person and minute.

Answers with `ETag: "w1-<hash>"` and `Cache-Control: private, no-cache`;
`If-None-Match` with the same tag answers `304` without a body.

```json
{
  "version": 1,
  "at": 1766300000000,
  "today": "2026-12-21",
  "zone": "Europe/Berlin",
  "profile": { "name": "Yannic", "watchId": "uuid of the watch entry or null for fpd_" },

  "tasks": {
    "overdue": 2, "dueToday": 3, "open": 24,          // counts over all open tasks of "My tasks"
    "items": [                                          // ≤ 30, overdue first, then today, upcoming, undated
      {
        "id": "d:<pageId>:<rowId or empty>:<index>:<key>" | "r:<pageId>:<rowId>",   // opaque, pass back unchanged
        "title": "Write the offer",                     // "" when encrypted
        "due": "2026-12-21" | null,
        "group": "overdue" | "today" | "upcoming" | "none",
        "page": "Sprint",                               // "" when encrypted
        "encrypted": true,                              // only when the page is in an end-to-end encrypted space
        "canEdit": true,
        "url": "/#page=…"                               // for "open on iPhone" (Handoff)
      }
    ]
  },

  "agenda": [                                           // events of today and tomorrow, ≤ 20, by start
    { "id": "<rowId>@<start>", "title": "Standup", "start": "2026-12-21T09:30", "end": "2026-12-21T09:45",
      "allDay": false, "day": "today" | "tomorrow", "location"?: "Room 2", "joinUrl"?: "https://…",
      "calendar": "Team calendar", "url": "/#page=…" }
  ],

  "timer": null | { "start": 1766300000000, "pageId", "rowId", "fieldId", "title": "Offer", "database": "Projects", "url": "/#…" },
  "recentTimers": [ { "pageId", "rowId", "fieldId", "title", "database" } ],   // ≤ 5, to start again

  "focus": { "phase": "idle" | "focus" | "break", "startedAt": 0 | null, "focusEndsAt": 0 | null, "breakEndsAt": 0 | null,
             "task": null | { "title", "database", "url" } },

  "chat": {
    "unread": 4,
    "conversations": [                                  // ≤ 8 with unread messages, newest first
      { "id": "channel id", "title": "Anna" | "#general", "kind": "direct" | "channel",
        "unread": 2, "at": 0, "canReply": true,
        "messages": [ { "id", "author": "Anna", "text": "plain text ≤ 300", "at": 0, "mine": false } ] }   // last 5, oldest first
    ]
  },                                                    // conversations of end-to-end encrypted spaces are left out

  "mentions": { "unread": 3, "items": [                 // ≤ 10 unread mentions, newest first
      { "id": "notification id", "title": "Sprint", "text": "Anna: @Yannic can you …", "at": 0, "canReply": true, "url": "/#…" } ] },

  "approvals": [                                        // open workflow approvals the person may decide, ≤ 10
      { "id": "uuid", "workflow": "Invoice approval", "message": "Pay 1,200 €?", "createdAt": 0, "expiresAt": 0 | null, "confirm": true } ],
                                                        // confirm: approving needs the confirmation (§5)

  "journal": null | {
    "id": "journal page id", "name": "Journal", "encrypted"?: true,
    "written": false, "streak": 5, "canWrite": true,
    "mood": 1..5 | null, "moodTracker": "mood" | null,  // null: the journal tracks no mood
    "question": { "id": "q7", "text": "What are you grateful for today?" }
  },

  "habits": [                                           // the pinned habit databases (§3)
      { "pinId", "pageId", "name": "Habits", "done": 2, "total": 4, "canWrite": true,
        "items": [ { "fieldId": "f2", "name": "Read", "done": true } ] } ],

  "quick": [                                            // the pinned fields, ≤ 40 entries
      { "pinId", "pageId", "rowId", "fieldId", "label": "Water", "record": "Today", "database": "Health",
        "kind": "checkbox" | "select" | "number" | "text",
        "value": true | "Doing" | 3 | "…" | null,
        "options"?: ["Todo", "Doing", "Done"],            // select/status
        "canEdit": true } ]
}
```

Encryption: the server holds no plaintext of end-to-end encrypted spaces;
their items carry `"encrypted": true` with empty titles where they appear
at all, and the watch shows "Open on iPhone". Chat of such spaces is left
out. Journals behind a PIN show `null`.

## 5. POST /api/watch/actions

Credential: `fpw_` or `fpd_`. 30 requests per person and minute, at most
25 actions per request, body ≤ 64 KB.

```json
{
  "today": "2026-12-21",          // the watch's day (for "tomorrow", habits, journal)
  "zone": "Europe/Berlin",
  "actions": [
    { "clientId": "A1B2…", "type": "task.done", "task": "d:…" }
  ]
}
```

`clientId`: 8–128 characters `A–Z a–z 0–9 _ -`, one per action, kept by the
watch (and its offline queue) for retries. Idempotent per person: the same
`clientId` again within 7 days answers the stored result with
`"replayed": true` and changes nothing; the same `clientId` with another
type or other parameters answers `ok: false, status: 422`. Actions run in
order, each on its own: one failing never stops the others.

Answer 200 (also when single actions failed):

```json
{ "results": [
    { "clientId": "A1B2…", "type": "task.done", "ok": true, "done": true },
    { "clientId": "C3D4…", "type": "quick.set", "ok": false, "status": 403, "error": "…" }
] }
```

A whole request fails only when it cannot be read (400), the credential is
missing (401), the limit is reached (429) or the instance is read-only (423).

| type | parameters | ok result |
|---|---|---|
| `task.done` | `task` (id from the snapshot), `done?: true` (false reopens) | `done` |
| `task.postpone` | `task`, `until`: `"tomorrow"` \| `"nextWeek"` (next Monday) \| `YYYY-MM-DD` | `due` |
| `capture` | `text` (1–2000; first line the title, the rest its text), `target`: `"inbox"` \| `"task"`, `workspaceId?` (task: default the first workspace), `audioId?` (from `POST /api/watch/audio`), `targetId?` (inbox/voice: a database or document instead of the inbox); a task's text is read like "Add task" reads it ("tomorrow 3pm", "!1h", #tag) | `pageId`, `rowId?`, `url` |
| `timer.start` | `pageId`, `rowId`, `fieldId` (from `recentTimers`) | `timer` |
| `timer.stop` | – | `timer: null` |
| `focus.start` | `minutes?` (1–180, 25), `breakMinutes?` (0–60, 5), `pageId?`, `rowId?`, `fieldId?` | `focus` |
| `focus.stop` | – | `focus` |
| `chat.reply` | `conversation` (channel id), `text` (1–2000), `threadId?` | `messageId` |
| `mention.reply` | `notification` (mention id), `text` (1–2000) | – |
| `mention.read` | `notification` | – |
| `approval.answer` | `id` (approval id), `approve`: bool, `confirmation?` (the secret behind the watch's wrist detection / passcode; required to approve) | `decision`, `already?` |
| `journal.answer` | `journalId?` (default the snapshot's), `mood?` 1–5, `text?` (≤ 2000; appended to today's day under the question), `questionId?` | `dayId` |
| `habit.tick` | `pageId` (a pinned habit database), `fieldId`, `done?: true` | `rowId`, `done` |
| `quick.set` | `pinId`, `rowId`, `value` (checkbox: bool; select: an option or null; number: a number, or `delta` instead of `value`; text: ≤ 500) | `value` |

Rules:

- `quick.set` only on a pinned field: the record of a record pin, or one of
  the first 8 records of a view pin's view. Anything else answers 403.
  Values are checked against the property (options, numbers, length);
  property and record permissions as on the web.
- `approval.answer` with `approve: true` needs `confirmation` whose SHA-256
  is the `approvalKey` given for this watch (or, through the phone bridge,
  the phone's own approval key); declining needs none. Ten approvals per
  device and ten minutes.
- `capture` with `audioId`: saved like the voice memo of the capture
  widget into the inbox (or `targetId`, a database or document the person
  may add to): the recording attached, transcribed where the instance has a
  transcription service; `text` (the watch's own transcript) becomes the
  title when given.

## 6. POST /api/watch/audio

Credential: `fpw_` (scope capture) or `fpd_`. `multipart/form-data` with one
`file` (audio, ≤ 25 MB, `audio/mp4`, `audio/m4a`, `audio/aac`, `audio/wav`,
`audio/mpeg`, `audio/ogg`, `audio/webm`). Answer `{ "audioId": "uuid" }`,
kept 24 hours until a `capture` action takes it. 20 per person and hour.

## 7. Phone bridge

When the watch is near the phone it sends the same request bodies through
WatchConnectivity; the phone calls the same endpoints with its `fpd_` token
(per profile) and hands back the same answers. Encrypted spaces: the phone
may fill in titles it can decrypt locally before forwarding the snapshot;
the server never does.

## 8. Not in v1

Wear OS app (Android gets watch-friendly notifications instead), pages,
search, files, attachments other than voice notes.
