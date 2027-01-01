# Displays, rooms and the Apple TV app (#1480): contract

Status: **contract v1**, implemented on the server (#1472 to #1475, #1477 to
#1479) and by the browser display (`lib/displays/web/client`). The tvOS app
(#1476, repository flowplan-app) is written against this file. A change of a
shape here changes all three; additions are allowed, renames only after
telling the other side. The app works against the mock in
flowplan-app (`tools/display-mock.mjs`) until the server is ready.

## 1. Principles

- **A display is a device, not a person.** It has a token of its own that
  reaches only `/api/display/*`. It has no user id, no mailbox, no settings,
  no search, and never administration rights.
- **What it shows is given to it.** An administrator assigns content, or a
  member on a display of their own (§2). Every
  piece of content is rendered with the read rights of the person who
  assigned it ("shown by"), limited to exactly that page, and checked again
  on every read. When that person loses access or is deactivated, the item
  answers `unavailable` until somebody else assigns it. The administration
  shows who that is.
- **Never shown:** database properties with a read rule (whatever the
  assigning person may read), private records and pages below them,
  pages of end-to-end encrypted spaces, pages behind a
  journal PIN or a page protection, personal dashboard tiles (My tasks,
  recent pages, journal). They are refused when assigned and again when read.
- **No HTML.** tvOS has no web view. The server sends render models (§6) and
  pictures; whiteboards and drawings arrive as PNG. The browser display uses
  the same endpoints and models, so both stay the same.
- **One state document.** The display reads `GET /api/display/state` and
  follows it. Events only say "read again"; losing an event loses nothing.
- **Privacy in a room.** Title and organizer of a booking are shown only when
  the organizer marked it as visible in the room. Otherwise the display gets
  neither: the server leaves the fields out, the display has nothing to hide.

JSON over HTTPS. Times are epoch milliseconds, days `YYYY-MM-DD`, zones IANA
names. Errors: `{ "error": "message", "code": "machine_readable" }` in the
language of `?lang=` (else `Accept-Language`). Unknown fields, unknown `type`
values and unknown events are ignored, never an error: the server may be
newer than the app. `Cache-Control: no-store` except where an ETag is named.

Codes any endpoint may answer with: 401 (no or an ended token), 403
`displays_off`, 429 with `Retry-After`, 423 `read_only` (the instance is being
moved: changes wait, reading goes on), 400 `idempotency_key_required`.

**In the browser** the token is only ever an `HttpOnly` cookie: the poll's
answer has no `token`, and all requests need the page's own origin.

## 2. Pairing

The display shows a code; an administrator enters it under Settings →
Instance → Displays (or scans the QR code) and picks a name, a workspace and
optionally a room.

**Displays of one's own (#1516).** Every member pairs displays for themselves
under Settings → Offline & devices (`/api/displays`, `lib/displays/member.ts`;
browser sessions only). For the display nothing differs: the same code, token
and state, always `kind: "wall"` and `room: null`. The rules:

- One core with the administration (`manageDisplays`), narrowed to displays
  with `created_by` = the person, `kind='wall'` and no room. Every other id
  answers 404. An entry the administration moves into a room, or pairs again,
  is no longer the member's.
- Pairing and changing need a membership (not as a guest) in the display's
  workspace. Refused with 403: rooms, doors, the room overview, opening for
  everybody's presentations, laptop screens. Removing always works.
- The owner presents on it without that switch (`presentable()` in
  `lib/displays/store.ts`), pages of the workspace it is paired in, while
  members may have displays of their own. Nobody else is offered it.
- 10 displays per person; members together leave the last 100 of the
  instance's 500 to the administration.
- A message sent by a member ends with their membership, as their content does.
- The instance setting `memberDisplays` (on by default, only while `displays`
  is on) switches pairing and changing off; paired displays keep running.

`url` in the QR code is the same for everybody: the web app leads
administrators to the instance's section and everybody else to their own
(`settingsRouteFor`), also after signing in.

### POST /api/display/pair (no credential)

```json
{ "deviceId": "uuid, created once per installation", "platform": "tvos",
  "model": "Apple TV 4K (3rd generation)", "appVersion": "1.5.0",
  "osVersion": "19.1", "lang": "de" }
```

`platform`: `tvos` | `web` | `ipados`. Answer 201:

```json
{ "pairId": "uuid", "secret": "43 characters, base64url", "code": "K7QM2WPD",
  "url": "https://flowplan.example/#settings/displays/pair/K7QM2WPD",
  "at": 1766300000000, "expiresAt": 1766300600000, "pollMs": 3000 }
```

- `code`: 8 characters without 0, O, 1, I, L; shown as `K7QM 2WPD`. It lives
  10 minutes and works once. The QR code holds `url`.
- `at` is the server's clock, so that the display can count down.
- The same `deviceId` pairs again (after 401 or "Pair again"): an
  administrator still confirms the code, with the display's previous entry
  preselected, so name, room and playlist stay. Nothing is taken over without
  that confirmation: a `deviceId` is no secret.
- `secret` is never displayed or logged. It proves that the poller is the
  display that asked.
- 10 pairings per address and hour (429 with `Retry-After`).
- 403 `displays_off`: the administrator switched displays off. Every other
  endpoint answers the same to a paired display, which **keeps its token**:
  it shows nothing of the old content, only that displays are switched off,
  and asks again every 60 s.
- 404: the server is older than displays. The app says that it needs a newer
  Flowplan server.

### POST /api/display/pair/poll `{ "pairId", "secret" }`

- `{ "state": "waiting", "pollMs": 3000 }`
- `{ "state": "paired", "token": "fpt_…", "display": { "id", "name" } }`:
  the same answer again until the token was used for the first time (an
  answer may get lost) or the 10 minutes are over; after that the server
  keeps only its hash.
- 410 `expired`: ask for a new code without a word on the screen.
- 403 `declined`: say so and offer "New code".

### Token

`Authorization: Bearer fpt_…`. Refused (401) by every other route. It does
not expire by time; it ends when the display is removed, or after 90 days
without contact. **401 on any call means: delete the token and show the
pairing screen.** Any other failure (offline, 5xx) keeps the token and the
last content.

`DELETE /api/display/token`: the display signs itself out. `{ "ok": true }`.

## 3. State

### GET /api/display/state

ETag, `If-None-Match` answers 304. Read at start, **again as soon as the event
stream stands** (also after every reconnect), on `state` events, and every 60 s
when the event stream is down. The stream repeats nothing: a change between the
first read and the open stream would otherwise be missed.

```json
{
  "version": 1,
  "at": 1766300000000,
  "zone": "Europe/Berlin",
  "lang": "de",
  "hour12": false,
  "display": { "id": "uuid", "name": "Meeting room Alster", "kind": "room" },
  "brand": { "name": "Example GmbH", "accent": "#4146E6", "logoUrl": "/api/display/media/logo" },
  "appearance": "dark",
  "power": { "on": true, "until": 1766340000000 },
  "message": null,
  "room": { "…": "§4, null without a room" },
  "playlist": {
    "rotateSeconds": 30,
    "items": [
      { "id": "uuid", "type": "dashboard", "title": "Sales", "rev": "a1b2c3", "seconds": 45 },
      { "id": "uuid", "type": "announcements", "title": "News", "rev": "9f8e7d", "seconds": null }
    ],
    "until": 1766305800000
  },
  "present": null,
  "call": null,
  "sent": null,
  "share": null,
  "features": { "book": true, "checkin": true, "calls": true, "screenShare": true, "notes": true }
}
```

- `version` rises only with a breaking change. An app that knows less than the
  state's version keeps its last view and says that it needs an update.
- `lang` is also the language of the display's own texts ("Free", "Busy").
- `display.kind`: `room` (a TV in a room), `door` (next to a door), `wall`
  (signage). `appearance`: `dark` | `light` | `auto`.
- `power`: the schedule, already evaluated. `on: false` means a black screen
  (the display cannot switch the TV off). `until`: when to read again; null
  (here and in `playlist`): nothing changes in the next week.
- `playlist`: what is due now by time of day, `until` when that changes.
  Items that may not be shown at the moment are left out.
  `rev` changes with the content; same `rev`, no need to load. `seconds:
  null` uses `rotateSeconds`. That is the time of an item that fits on one
  screen; one with several pages may stay longer. One item does not rotate.
- `message`: `{ "id", "text", "level": "info" | "urgent", "until" }`, a
  message the administration sends to the screen. `urgent` fills the screen
  above everything, also a black one; `info` is a banner over whatever is
  shown, but not over a black screen.
- `features`: what is allowed and available; false hides the buttons.

- `sent`: somebody sent their running call here (§8 "A call sent to the
  display"); null otherwise, absent on an older server.

**What is on screen, highest first:** `message` (urgent) → `call` the display
is in → `present` → screen share → `power.on === false` (black) → a room
display within 10 minutes before and during a booking: room view → playlist →
room view (kind `room`/`door`) or the welcome screen.

"The `call` the display is in" is the one it joined itself, also one that was sent to it: `state.call` alone
(another display of the room joined) changes nothing on this one. What is
covered goes on: a call that starts during a presentation covers it, and the
presentation is back at its present slide when the display leaves.
A display that shows its playlist may show the room view for a while (60
seconds, say) after a press of the remote, so that a free room can be booked.
While a presentation or a laptop's screen covers the room, the display still
has to offer "Join" when the call of the running booking can be joined
(`join.available`, §8); the browser shows it in the corner for 20 seconds, and
again after a key or a touch. A laptop that shares moves into the call by
itself when the room joins.

### GET /api/display/events (Server-Sent Events)

`Authorization` header as above (on the web display a cookie of the same
token, `HttpOnly`, path `/api/display`). A comment every 20 s; no sign of life
for 60 s: reconnect with growing pauses (1 s to 60 s, with jitter).

| event | data | what to do |
|---|---|---|
| `state` | `{}` | read the state |
| `content` | `{ "id", "rev" }` | load that item again when it is shown |
| `present` | `{ "id", "index", "pointer"?: {"x","y"}, "zoom"?: {"x","y","scale"} }` | move at once (§7) |
| `notes` | `{ "rev" }` | load the notes again (§9) |
| `call` | `{ "callId", "type": "captions" \| "recording" \| "ended", … }` | §8 |
| `identify` | `{}` | show the display's name large for 10 s, also on a black screen |
| `reload` | `{}` | forget all caches and start over |

### POST /api/display/heartbeat

Every 60 s: `{ "appVersion", "osVersion", "showing": "item id or room|call|present|share|message|welcome|notes|off|starting", "uptime": 3600, "error": "last error code or null" }`
→ `{ "ok": true }`. The administration shows a display without contact for
3 minutes as offline.

## 4. Room

```json
"room": {
  "id": "uuid", "name": "Alster", "capacity": 8,
  "equipment": ["screen", "camera", "whiteboard", "phone"],
  "status": "free" | "busy" | "checkin",
  "statusUntil": 1766307600000,
  "current": Booking | null,
  "next": [ Booking ],
  "book": { "minutes": [15, 30, 60], "maxMinutes": 60 },
  "guestQr": [ { "id", "title": "Guest Wi-Fi", "text": "Network: Guest", "qr": "WIFI:T:WPA;S:Guest;P:…;;" } ],
  "source": "flowplan" | "external"
}

Booking = {
  "id": "opaque", "start": 0, "end": 0, "private": true,
  "title"?: "Sprint planning", "organizer"?: "Anna Berg",
  "checkin": { "required": true, "done": false, "by": 1766300600000 } | null,
  "join": { "kind": "flowplan" | "external", "available": true, "reason"?: "not_started" | "no_media_server" | "listeners_only" } | null,
  "canEnd": true, "canExtend": [15, 30]
}
```

- `status: "checkin"`: a booking has started and nobody checked in; at
  `checkin.by` (10 minutes after the start) the server frees the room.
  `statusUntil` is then that moment too, not the booking's end (`current.end`).
- `book.minutes` and `canExtend` hold only what fits at `at`, before the next
  booking. Time passes: leave out what no longer fits.
- A booking made at the display has no title and no organizer.
- `private: true` has no `title` and `organizer`; the display writes "Busy".
- `next`: the rest of the day, at most 8. `statusUntil: null`: free all day.
- `equipment` values are open; unknown ones are not shown.
- An external meeting (Teams, Zoom) has `join.kind: "external"` and is not
  joined by the display; it shows that the meeting takes place elsewhere.
- `guestQr`: content for QR codes (at most 213 bytes in UTF-8, as for the `qr`
  item), drawn by the display itself. Kept with the
  room under Settings → Instance → Rooms, at most 6; empty when there is none.

- `source: "external"`: the room has an external calendar (CalDAV or an iCal
  link, connected under Settings → Instance → Rooms). Its events are bookings
  like any other in `current` and `next`, with `checkin: null`, `join: null`,
  `canEnd: false` and `canExtend: []`; `end` and `extend` answer 403
  `not_allowed`. They are `private: true` unless an administrator lets the
  room show them, and always when marked private there. Bookings made at the
  display are written to a CalDAV calendar afterwards, never while the display
  waits: `book` does not answer 502 `calendar_unreachable` today; keep handling
  it. A booking whose time turns out to be taken there loses the room while it
  has not begun: read the state on every `state` event.

### POST /api/display/room/{action}

`Idempotency-Key` header required (a UUID per press of the button).

| action | body | answer |
|---|---|---|
| `book` | `{ "minutes": 30 }` | `{ "ok": true, "state": State }` |
| `checkin` | `{ "booking": "id" }` | same |
| `extend` | `{ "booking": "id", "minutes": 15 }` | same |
| `end` | `{ "booking": "id" }` | same |

409 `conflict` (someone was faster; the answer has the fresh `state`), 409
`not_now`, 403 `not_allowed`, 502 `calendar_unreachable` (external calendar).
The display never changes its own state before the answer.

The answer of an `Idempotency-Key` is kept for 24 hours: a repeat with the same
key and body gets it again and nothing happens twice. A refused action (409,
403) keeps nothing, so a repeat is tried anew. 409 with `Retry-After`: the first
request is still running. 423 `read_only` has no `Retry-After`: try
again after a minute.

## 5. Content

### GET /api/display/content/{id}

ETag. The current render model of a playlist item:

```json
{ "id": "uuid", "type": "dashboard", "title": "Sales", "rev": "a1b2c3", "updatedAt": 0, "body": { } }
```

`{ "id", "type": "unavailable" }` when it may not be shown any more: skip it.
403 `not_assigned` for an id not in the display's playlist.

| type | body |
|---|---|
| `dashboard` | `{ "tiles": [Tile] }` |
| `board` | `{ "columns": [ { "id", "name", "color", "count": 12, "cards": [Card] } ] }`, at most 30 cards per column |
| `calendar` | `{ "from": "2026-12-21", "days": 7, "events": [ { "id", "day", "endDay", "start": 0 \| null, "end": 0 \| null, "title", "color", "location"? } ] }`, `start: null` is all day |
| `announcements` | `{ "items": [ { "id", "title", "blocks": [Block], "imageUrl"?, "author"?, "at" } ] }`, at most 10 |
| `roomPlan` | `{ "rooms": [ { "id", "name", "capacity", "status", "statusUntil", "label"? } ] }` |
| `welcome` | `{ "headline": "Welcome", "guests": ["Ms. Novak, ACME"], "text": [Block], "imageUrl"? }` |
| `qr` | `{ "items": [ { "id", "title", "text", "qr" } ] }` |
| `page` | `{ "blocks": [Block] }`, a document |
| `picture` | `{ "imageUrl", "width", "height" }`, a whiteboard as PNG |

`Card = { "id", "title", "due"?: "2026-12-24", "overdue"?: true, "people"?: ["Anna"], "fields"?: [ { "name", "text", "color"? } ] }`

### GET /api/display/media/{id}?w=1920

Pictures named by a model (`imageUrl`, `logoUrl` are paths of the same
instance and need the token). `w`: 480, 960, 1920 or 3840. PNG or JPEG.
Never load a URL from another host.

## 6. Render models

Colours are names of Flowplan's palette (`gray`, `brown`, `orange`, `yellow`,
`green`, `blue`, `purple`, `pink`, `red`) or null; the display has a light and
a dark value for each. All texts are plain text, numbers and dates are
already formatted for `lang` where they come with a `text`.

```json
Tile = { "id", "size": "small" | "medium" | "large" | "full", "title", … } and one of
  { "type": "number", "text": "12,400 €", "value": 12400, "target": 20000, "progress": 0.62, "caption"?: "Open deals" }
  { "type": "chart", "kind": "bar" | "horizontal" | "line" | "donut", "unit": "€",
    "points": [ { "label": "Mon", "value": 12, "text": "12 €", "color": "blue" } ] }          // ≤ 40 points
  { "type": "table", "columns": [ { "id", "name", "align": "start" | "end" } ],
    "rows": [ { "id", "cells": [ { "text": "ACME", "color"?: "green", "done"?: true } ] } ], "more": 14 }   // ≤ 8 columns, ≤ 20 rows
  { "type": "board", "columns": [ … ] }                  // as the content type
  { "type": "calendar", … }                              // as the content type
  { "type": "text", "blocks": [Block] }
  { "type": "unavailable" }

Grid: 4 columns; small 1, medium 2, large 3, full 4 wide; in order, wrapping.

Block =
  { "type": "heading", "level": 1 | 2 | 3, "spans": [Span] }
  { "type": "paragraph", "spans": [Span] }
  { "type": "list", "ordered": false, "start"?: 4, "items": [ { "spans": [Span], "depth": 0, "ordered"?: true, "checked"?: true } ] }
  { "type": "quote", "blocks": [Block] }
  { "type": "callout", "color", "icon"?: "💡", "blocks": [Block] }
  { "type": "code", "text", "language"? }
  { "type": "image", "imageUrl", "width", "height", "alt"? }
  { "type": "table", "header": true, "rows": [ [ [Span] ] ] }
  { "type": "divider" }
  { "type": "unsupported", "label": "Video (only in Flowplan)" }   // what a TV cannot show, named

Span = { "text", "bold"?: true, "italic"?: true, "strike"?: true, "code"?: true, "color"?: "red" }
```

- `start`: the number an ordered list goes on with (after a picture or code
  block); missing: 1. An item's `ordered` differs from the list's only for
  nested lists; missing: as the list.
- Drawings (whiteboards, draw.io, flow diagrams) arrive as `image`. Formulas
  arrive as `code`, Mermaid diagrams and function graphs as `unsupported`:
  the server cannot draw them without a browser. Emoji are missing in drawn
  pictures.
- Linked databases become a heading and a `table`.
- A calendar covers today and the next 6 days (`from`, `days`). `endDay` is
  inclusive; an event over several days comes once, with its first `day`
  (which may be before `from`).
- A tile `unavailable` is left out and the grid closes the gap.
- `imageUrl` of announcements and welcome, and `logoUrl`, come without sizes:
  keep a fixed frame and fit the picture into it.
- Ids of cards, rows, columns and events are stable but say nothing about the
  records behind them.
- At most 400 blocks and 40 pictures in a document, 20 board columns, 200
  events. What is cut off is not announced; `more` exists only for tables.

## 7. Presenting (#1479)

`present` in the state while someone presents on this display:

```json
"present": { "id": "uuid", "kind": "slides" | "board", "title": "Quarterly review",
             "by": "Anna", "count": 14, "index": 3 }
```

- `GET /api/display/present/{id}/slides/{index}` (ETag) →
  `{ "index": 3, "type": "slide", "blocks": [Block] }` or
  `{ "index": 3, "type": "picture", "imageUrl", "width", "height" }`.
  Load the next one ahead. Speaker notes are never sent.
- Moves arrive as `present` events (pointer and zoom in 0…1 of the slide,
  `pointer` missing: hide it). The state is the truth after a reconnect.
- The phone and the laptop control it through their own session, not here.
- Pointer and zoom count in 0…1 of the picture for `type: "picture"`, else of
  the whole area the slide is shown in. `zoom.x`/`y` is the point in the
  middle; no `zoom` in an event: not zoomed.
- A slide changed while it is presented keeps its index: ask for the shown
  slide again with its ETag every 60 seconds.
- 410 `ended`: the presentation is over (stopped, taken over, or the presenter
  signed out, lost the page, began to present on another display or was not
  heard of for 2 minutes). Read the state.
- The remote may move as well: `POST /api/display/present/{id}` `{ "index": 4 }`.

## 8. Calls and the screen (#1475, #1476, #1477)

A room joins as a participant of its own kind (`room`): it speaks, shows its
camera and hears everybody. It cannot moderate, ring, chat, record or start
breakout rooms. Only calls over the media server (LiveKit); others say
`join.reason: "no_media_server"`. Calls of end-to-end encrypted spaces cannot
be joined.

### POST /api/display/call/join `{ "booking": "id", "consent"?: true }`

or `{ "callId": "…" }`, the call of the booking that runs now or the one that
was sent here. Answer:

```json
{ "callId": "uuid", "title": "Sprint planning",
  "media": { "url": "wss://livekit.example", "token": "jwt", "expiresAt": 0 },
  "me": "identity in the media room", "publish": { "microphone": true, "camera": true, "screen": false },
  "captions": false, "recording": null }
```

- 428 `consent`: the call is being recorded. Ask on the screen, then join
  with `consent: true`. While recorded, the display shows it all the time.
- `recording` = `{ "status": "asking" | "recording" | "stopping", "kind":
  "av" | "audio", "by": "Anna" | null }` or null.
- 409 `not_started`: nobody has started the call yet; the button waits.
- 409 `no_media_server`: the instance has none, or this call runs without it.
- `captions`: whether captions are on in this call right now. Show `captions`
  events whenever they come; nothing else depends on it.
- 409 `full`; 403 `not_allowed` (not a call of this room, or somebody removed
  the room from it).
- `state.call` = `{ "callId", "title", "since" }` on every display of the
  room; null when it is in none. `title` is "Meeting" (in `lang`) for a
  private booking.
- **The room is in a call once.** Another display of the room that joins takes
  over; the one before gets `ended`.
- Joining counts as checking in.
- The room may stay up to 10 minutes after its booking's end, unless the
  room's next booking begins; then `alive` answers 410 `ended`.
- In a webinar the room only listens: `join.reason` is `listeners_only`
  (`available` stays true) and `publish` is false for everything.
- A display of kind `door` does not offer to join. Microphone and camera start
  **off**; somebody in the room switches them on.

**A recording that starts while the room is in the call** arrives as a `call`
event `{ "callId", "type": "recording", "recording": { … } | null }`, as above.
`asking`: ask in the room and answer with a second
`POST /api/display/call/join { "callId", "consent": true | false }`, which
gives the answer and a fresh `media` (the running connection stays). null: no
recording any more. A `recording` event always has the field `recording`.

- **`consent: false`** while `asking`: nobody is recorded, the request ends for
  the whole call (`recording: null` follows, without saying who refused) and
  the room stays in the call. Nothing is ever recorded without the room.
- **No answer:** the server ends the request after two minutes, with the same
  result. A display may answer no by itself before that (after 60 seconds, say).
- While `recording`, `false` answers 428 `consent` as for a newcomer; to be
  recorded no more, the room leaves.

### Other call endpoints

| endpoint | body | |
|---|---|---|
| `POST /api/display/call/token` | `{ "callId" }` | a new `media`; needed for a reconnect after `expiresAt` (5 minutes), a running connection lives on |
| `POST /api/display/call/media` | `{ "callId", "mic", "cam" }` | what the room sends, for the others' lists |
| `POST /api/display/call/alive` | `{ "callId" }` | every 15 s; 410 `ended`: leave |
| `POST /api/display/call/leave` | `{ "callId" }` | also ends a call that was sent here |
| `POST /api/display/call/speak` | `{ "callId" }` | after a press in the room: may send from now on (a call that was sent here) |

Participants and tracks come from LiveKit itself: `participant.name`, and
`participant.metadata` = `{ "person", "device", "room"?: true }`; several
devices of one person count as one. A `moderator` mutes the room through
LiveKit; the display never switches a microphone on by itself.

Captions: `call` event `{ "type": "captions", "name": "Anna", "text": "…" }`,
shown for 6 s, never stored. `{ "callId", "type": "ended" }`: the display is
out of the call, whatever the reason; disconnect. `call` events go only to the
display that joined.

### A call sent to the display (#1518)

Somebody in a running call sends it here. The state then has

```json
"sent": { "id": "uuid", "callId": "uuid", "title": "Meeting", "by": "Anna Berg", "listens": false }
```

and the display joins **by itself**, nobody presses anything. `by` is a name
or empty; `title` is "Meeting" (in `lang`) on a room's display and the call's
own title on a display of one's own. `listens: true`: a display of one's own
(kind `wall`), which only watches and listens.

- **Join** with `POST /api/display/call/join { "callId": sent.callId }` as soon
  as `sent` appears. The answer is that of any join, with
  `"sent": { "by": "Anna Berg", "speak": true | false }` and `publish`
  false for everything. Token, `media`, `alive`, events and reconnecting are
  the same as in any call. A display that has not joined after 3 minutes is
  taken out and the room is free again.
- **428 `consent`**: the call is recorded. Ask in the room (naming `by`), then
  join with `consent: true`, or `POST call/leave`. The 3 minutes go on. A
  display of one's own sends nothing and is never asked.
- **Microphone and camera: nobody listens into a room from afar.** The token
  allows nothing to be sent and `call/media` answers 403 until somebody at the
  display pressed "microphone" or "camera". Only then:
  `POST /api/display/call/speak { "callId" }` → `{ "publish": { "microphone":
  true, "camera": true, "screen": false }, "media": { … } }`. The media server
  gives the running connection the right (`canPublish`) within a moment; if it
  does not, connect again with this `media`. Then switch on what was pressed.
  Never call it without a press. 403: a webinar, or a display that only
  listens (`speak: false`: offer no buttons). Every fresh `call/join` closes
  it again.
- **Show who sent it** all the time, and a button that ends it:
  `POST /api/display/call/leave { "callId" }`, also before it has joined. This
  ends the sending and frees the room.
- **Standby ends it too.** When the display goes to standby or its app leaves
  the screen, it sends `call/leave`: no call goes on where nobody sees it, and
  the room is free. It does not come back when the display wakes up; whoever
  sent it sends it again.
- **The end**: `sent` is null, or has another `id`; the event `ended` and 410
  come as well. Do not join the same `id` again after ending it here. After a
  temporary failure try again every 10 seconds while the state still has it.
- The room is booked meanwhile: `room.current` is a private booking with
  `join: null`, held until the meeting's end, at most until the next booking.
  While the call runs and nobody else has the room it is extended by itself.
  Ending the booking at the display ends the call here too.

What the server decides (`lib/displays/send.ts`, `lib/displays/send-store.ts`):

- The sender is a signed-in member (no guest, demo or API token) who is in the
  call. Rooms need the right to speak there; the room is open to the call's
  workspace. The switch `receive_calls` per room display is on by default.
- Not offered and refused: doors, displays that are off or opted out, rooms
  that are taken or in use, end-to-end encrypted spaces, no media server.
- The sending ends when the sender loses access or is removed from the call,
  not when they only leave it. Sender and moderators take it out.
- API for the web app: `GET /api/displays/send?call=&client=`,
  `POST /api/displays/send { call, client, display }` (409: taken),
  `POST /api/displays/send/{id}/end { call, client }`.

#### Changes for the app

An app that does not know `sent` goes on as before: it shows the room as busy,
does not join, and the server gives the room free after 3 minutes. To take
part, the app must do exactly this:

1. Read `state.sent` (optional, may be absent) with every state.
2. When it appears with a new `id` and the display is in no other call:
   `call/join { "callId": sent.callId }`, without a press, above playlist,
   room view, presentation and a black screen, like any call. In another call:
   leave that one first; the server has already ended it for this display.
3. Handle 428 with the question for the recording it has already, plus `by`.
4. Show "Sent by {by}" and "End it here" (`call/leave`) during the call.
5. Start with the microphone and the camera off. When `sent.speak` is true and
   `publish.microphone` is false, still show both buttons; a press calls
   `call/speak`, waits for the right (or reconnects with the new `media`) and
   then switches on. When `speak` is false, show no buttons but "This display
   only watches and listens".
6. When `sent` becomes null or its `id` changes: disconnect, say that the call
   has ended, show what is due. Remember the `id` that was ended here.
7. A display of one's own (`kind: "wall"`, no room) can be in a call now: the
   call view must not need `state.room`.

### Sharing a laptop screen

With `features.screenShare` the room view shows `state.share`:

```json
"share": { "code": "7K4M2QXP", "url": "https://flowplan.example/share-screen/7K4M2QXP", "expiresAt": 0,
           "active": null | { "id": "uuid", "name": "Laptop of Ben", "media": { "url", "token", "expiresAt" } } }
```

The laptop opens `url` in its browser, or `/share-screen` and types the code,
and shares, without an account; the display then gets `active` and subscribes
(view only). `POST /api/display/share/stop` `{}` ends it from the remote.

- `code`: 8 letters and digits (as the pairing code), shown as `7K4M 2QXP`. It works **once** and for 15 minutes;
  after that the state has a new one. Read the state again at `expiresAt`.
- `share` is null without `features.screenShare`: an administrator allows it
  per display (off by default), only for kind `room` with a room, with a media
  server, and not while the instance is read-only. It is also null while
  `power.on` is false.
- `active.media.token` lives 4 hours and is not part of the state's ETag: the
  state may bring another token for the same screen; stay connected. A new
  laptop has another `id` (and another media room), also when `active` was
  never null in between: leave the old one and connect to the new. To connect
  again after `expiresAt`, read the state **without** `If-None-Match`: the
  answer has a fresh token, a 304 has none.
- **During a call** the laptop's screen goes into the call as a device of the
  room (`participant.metadata.person` is the room's `me`) and arrives as a
  normal screen track; `share.active` stays null.
- What the laptop's page gets: 404 `wrong_code`, 409 `busy` (somebody else
  shares to this display), 409 `full` (as many screens as the call may have),
  410 `ended`, 429.

## 9. Live meeting notes (#1478)

`GET /api/display/notes` (ETag; 404 `no_notes`) for the running booking:

```json
{ "rev": "…", "title": "Sprint planning", "agenda": [Block],
  "tasks": [ { "text": "Send the offer", "person"?: "Ben", "due"?: "2026-12-24", "done": false } ],
  "decisions": [ { "text": "Launch on Monday" } ],
  "transcribing": true, "summary": [Block] }
```

Only when the organizer shows the notes in the room. `transcribing: true`:
"This meeting is being transcribed" stays visible, also outside this view.
A recording is announced even when the notes are not shown: the answer then has
`transcribing: true` and everything else empty. `features.notes` is true
whenever this endpoint has an answer. `title` is empty when the organizer does
not show it. Tasks and decisions come in the order of the minutes, the oldest
first. The display changes nothing in the notes.

The notice also shows on a screen that is black by its schedule: whoever is in
the room is being recorded, and that comes before a dark screen.

## 10. Limits and offline

- 120 requests per display and minute (429 with `Retry-After`).
- The last state and contents are kept on the device (without `media`
  tokens and QR codes) and shown when the server cannot be reached, with a
  small mark after 2 minutes. Bookings older than 15 minutes are not shown
  as current: the room view then says "No connection".
- The display's clock may be wrong: compare times with `at` of the last state.

## 11. Order of implementation

1. Pairing, state, events, heartbeat, administration (#1473)
2. Rooms with bookings and check-in (#1472, #1475)
3. Content: dashboard, announcements, room plan, board, calendar (#1474)
4. Calls and screen share (#1475, #1477)
5. Presenting and notes (#1479, #1478)
6. External room calendars (#1472)
