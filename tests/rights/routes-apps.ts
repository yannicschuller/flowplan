// Rights matrix, the reads of the handlers beside the general one: exports,
// chat, meetings, calls, rooms, displays, files, and administration.
import { ADMIN, OWNER } from "./access-common";
import { EDITORS, EVERYONE, MEMBERS } from "./matrix";
import { forAdmins, gate, mine, READERS, type RouteCase, type Routes } from "./routes-common";

const read = (query?: string, more: Partial<RouteCase> = {}): RouteCase => ({ as: READERS, query, ...more });
const own = (query: string, name = "a record of the owner's"): RouteCase => ({ name, as: OWNER, query });
const DAY = `from=${Date.UTC(2031, 0, 14)}&to=${Date.UTC(2031, 0, 15)}`;
const NOT_THERE = "there is none; whoever asks hears the same";
const OFF = "switched off on this instance; says so to everybody";
// Every export of a text, of a database whose reader does not read
// everything, of one record and of a record only the owner opens.
const exported = (more: Partial<RouteCase> = {}): RouteCase[] => [
  read("page=[text]", more),
  read("page=[plan]", { name: "a database", ...more }),
  read("page=[plan]&row=[first]", { name: "a record", ...more }),
  own("page=[plan]&row=[locked]"),
];

export const appRoutes: Routes = {
  "GET export/confluence": exported({ shows: "Shown" }),
  "GET export/docx": exported({ shows: "Shown" }),
  "GET export/epub": [read("page=[text]", { shows: "Shown heading" }), read("page=[plan]&children=1", { name: "a database", shows: "Shown first" }), { name: "a space", as: READERS, query: "space=[space]", shows: "Shown heading" }],
  "GET export/file": gate(EVERYONE, 410, "the file of an export is found by whoever made it only (tests/export-jobs.test.ts)"),
  "GET export/jira": exported({ shows: "Shown" }),
  "GET export/pdf": [read("page=[text]&children=1", { shows: "Shown heading" }), read("page=[plan]&children=1", { name: "a database", shows: "Shown first" }), { name: "a space", as: READERS, query: "space=[space]", shows: "Shown heading" }],
  // The text of a PDF is compressed: who gets one; what stands in it is the
  // same content as in the print view above.
  "GET export/pdf-file": [read("page=[text]"), read("page=[plan]&view=table", { name: "a view" }), read("page=[plan]&row=[first]", { name: "a record" }), own("page=[plan]&row=[locked]")],
  "POST export/pdf-file": [read(undefined, { body: { pageId: "[text]" } }), read(undefined, { name: "records", body: { pageId: "[plan]", rowIds: ["[first]"] } })],
  "POST markdown-export": [
    read(undefined, { body: { pageId: "[text]", format: "markdown" }, shows: "Shown heading" }),
    read(undefined, { name: "a database", body: { pageId: "[plan]", format: "zip" }, shows: "Shown first" }),
    { name: "a record of the owner's", as: OWNER, body: { pageId: "[plan]", rowId: "[locked]", format: "markdown" } },
    { name: "a space", as: READERS, body: { spaceId: "[space]", format: "zip" }, shows: "Shown heading" },
  ],
  "GET backup": { list: MEMBERS, query: "workspace=[workspace]" },

  "GET files/[file]/office": gate(READERS, 415, "a text file has no preview of its own"),
  "GET files/[file]/office/image": gate(READERS, 415, "a text file has no preview of its own", { query: "name=a.png" }),
  "GET files/[file]/sheet": gate(READERS, 415, "a text file is no spreadsheet"),
  "GET clips/[file]": gate(READERS, 404, "the file is no clip"),
  "GET office/files/[file]/state": gate(READERS, 415, "the editor does not open a text file", { query: "generation=3f2b1c9e-5d47-4a7e-9c11-2f6a8b0d4e21" }),
  "GET nextcloud/[doc]": gate(EVERYONE, 410, "nothing was loaded; whoever asks hears the same"),
  "GET uploads/[doc]": gate(EVERYONE, 404, NOT_THERE),

  "GET pages/[notebook]/ink": [read(), read("surface=[sheet]", { name: "of a sheet" })],
  "GET pages/[notebook]/recordings": read(),
  "GET contacts": gate(READERS, 400, "the database holds no contacts", { query: "page=[plan]&view=duplicates" }),
  "GET rooms/day": { as: READERS, query: `workspace=[workspace]&${DAY}`, noHidden: "rooms belong to the workspace", noMixed: "one id" },
  "GET rooms/booking": [read("page=[plan]&row=[first]"), own("page=[plan]&row=[locked]")],
  "GET rooms/admin": forAdmins(),

  "GET chat/channel": read("id=[channel]", { shows: "Shown channel" }),
  "GET chat/messages": read("channel=[channel]", { shows: "Shown message" }),
  "GET chat/pins": read("channel=[channel]"),
  "GET chat/thread": read("message=[message]", { shows: "Shown message" }),
  "GET chat/export": read("channel=[channel]&format=json", { shows: "Shown message" }),
  "GET chat/people": read("channel=[channel]"),
  "GET chat/scheduled": read("channel=[channel]"),
  "GET chat/typing": read("channel=[channel]"),
  "GET chat/webhooks": { as: OWNER, query: "channel=[channel]" },
  "GET chat/presence": { list: READERS, query: "workspace=[workspace]", ownerSeesNothingPrivate: "who is there" },
  "GET chat/retention": { list: READERS, query: "workspace=[workspace]", ownerSeesNothingPrivate: "a number of days" },
  "GET chat/status": mine(),
  // Whoever may edit the space of a meeting sees it, or is invited.
  "GET scheduling/meeting": { as: EDITORS, query: "id=[meeting]", shows: "Shown meeting" },
  "GET scheduling/waiting": { as: EDITORS, query: "id=[meeting]" },
  // Busy blocks never say with what.
  "GET scheduling/freebusy": { list: READERS, query: `workspace=[workspace]&users=[user:owner]&${DAY}`, ownerSeesNothingPrivate: "times without titles" },
  "GET scheduling/status": { list: READERS, query: "user=[user:owner]", ownerSeesNothingPrivate: "whether they are in a meeting" },
  "GET scheduling/settings": mine(),
  "GET calls/state": [read("kind=page&id=[doc]"), read("kind=channel&id=[channel]", { name: "of a channel" }), { name: "of a meeting", as: EDITORS, query: "kind=meeting&id=[meeting]" }],
  "GET calls/attendance": { as: EDITORS, query: "meeting=[meeting]" },
  "GET meetings/[doc]": gate(EVERYONE, 200, "a block nobody recorded in yet: everybody hears \"new\""),
  "GET meetings/settings": { list: MEMBERS, query: "workspaceId=[workspace]", ownerSeesNothingPrivate: "the defaults of the workspace" },
  "GET displays/present": read("page=[doc]"),

  "GET calendar-sync/status": mine(),
  "GET device-calendars": mine(),
  "GET device-calendars/spaces": { list: EDITORS, query: "workspaceId=[workspace]" },
  "GET image-library/status": mine({ ownerSeesNothingPrivate: "whether the instance has one" }),
  "GET me/clock": mine(),
  "GET messengers": mine(),
  "GET transcribe/quota": mine(),
  "GET maintenance": mine({ ownerSeesNothingPrivate: "a notice for everybody" }),
  "GET banners": mine({ ownerSeesNothingPrivate: "a notice for everybody" }),
  "GET openapi.json": mine({ ownerSeesNothingPrivate: "the description of the API", guestSees: { text: /Shown once/, why: "words of the description" } }),
  "GET mail/vault": gate(EVERYONE, 404, OFF),
  "GET mail/fetch": gate(EVERYONE, 404, OFF),
  "GET mail/shares": gate(EVERYONE, 404, OFF),
  "GET mail/serial": [read("page=[plan]&row=[first]"), own("page=[plan]&row=[locked]")],
  "GET ai/status": gate(EVERYONE, 404, NOT_THERE),

  "GET admin/backups": forAdmins(),
  "GET admin/directory": forAdmins(),
  "GET admin/displays": forAdmins(),
  "GET admin/instance-move": forAdmins(),
  "GET admin/messengers": forAdmins(),
  "GET admin/monitoring": [forAdmins(), forAdmins({ name: "the errors", query: "view=errors" })],
  "GET admin/operations": forAdmins(),
  "GET admin/push": forAdmins(),
  "GET admin/reports": forAdmins(),
  "GET admin/security": forAdmins({ mayName: { who: ADMIN, why: "the log of the instance names what was done" } }),
  "GET admin/sftp-backup": forAdmins(),
  "GET admin/summary": forAdmins(),
};
