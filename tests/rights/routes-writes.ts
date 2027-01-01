// Rights matrix, the writes of the handlers beside the general one: ink,
// uploads in parts, comments and facilitation of boards, rooms, meetings,
// calls, exports into a page, and what administrators do.
import { ADMIN, NOBODY, OWNER } from "./access-common";
import { EDITORS, EVERYONE } from "./matrix";
import { daysAroundNow } from "./routes-content";
import { gate, mine, READERS, upload, type RouteCase, type Routes } from "./routes-common";

const edit = (body: RouteCase["body"], more: Partial<RouteCase> = {}): RouteCase => ({ as: EDITORS, body, ...more });
const read = (body: RouteCase["body"], more: Partial<RouteCase> = {}): RouteCase => ({ as: READERS, body, ...more });
const own = (body: RouteCase["body"], more: Partial<RouteCase> = {}): RouteCase => ({ name: "of a record of the owner's", as: OWNER, body, ...more });
const CLIENT = "3f2b1c9e-5d47-4a7e-9c11-2f6a8b0d4e21";
const REACHES_OUT = "the valid request asks another server";
const OFF = "switched off on this instance; says so to everybody";
const NOT_THERE = "there is none; whoever asks hears the same";
const ADMINS_ONLY = "the valid request changes the instance; its own tests try it";
const zone = "Europe/Berlin";

export const writeRoutes: Routes = {
  "POST pages/[notebook]/ink": edit({ base: 0, doc: { v: 1, strokes: [] } }, { query: "surface=[sheet]" }),
  "PUT pages/[notebook]/ink": edit({ base: 0, doc: { v: 1, strokes: [] } }, { query: "surface=[sheet]" }),
  "POST pages/[notebook]/recordings": gate(EDITORS, 404, "there is no such recording", { body: { action: "rename", recId: "[doc]", name: "x" } }),
  "POST pages/[plan]/link-check": gate(EDITORS, 400, REACHES_OUT, { body: { fieldId: "title", rowIds: ["[first]"] } }),
  "POST files/[pdf]/ink": edit({ base: 0, doc: { v: 1, pages: {} } }),
  "PUT files/[pdf]/ink": edit({ base: 0, doc: { v: 1, pages: {} } }),
  "POST files/[file]/sheet": gate(EDITORS, 415, "a text file is no spreadsheet", { body: { sheet: 0, header: true } }),
  "POST files/[pdf]/versions/[doc]/restore": gate(EDITORS, 404, "there is no such version; a real one is tried by the commands", { body: {} }),
  "DELETE files/[pdf]/versions/[doc]": gate(EDITORS, 404, "there is no such version"),
  "POST clips/register": gate(OWNER, 400, "only whoever uploaded the file; it is no video", { body: { fileId: "[file]", seconds: 3, source: "camera" } }),
  "POST office/new": edit({ pageId: "[folder]", kind: "document", name: "Letter" }),
  "POST office/files/[file]/open": gate(READERS, 415, "the editor does not open a text file", { body: {} }),
  "POST nextcloud": gate(EDITORS, 400, REACHES_OUT, { body: { pageId: "[doc]", url: "https://c.example.test/s/abc" } }),
  "POST image-library/import": gate(EVERYONE, 400, "no picture has this id; " + REACHES_OUT, { body: { pageId: "[doc]", photoId: "x" } }),

  "POST uploads": edit({ purpose: "upload", name: "x.txt", size: 4, type: "text/plain", fields: { pageId: "[doc]" } }),
  "PUT uploads/[doc]": gate(EVERYONE, 404, "an upload of nobody", { query: "offset=0", body: () => new TextEncoder().encode("text") }),
  "POST uploads/[doc]/complete": gate(EVERYONE, 404, "an upload of nobody", { body: { size: 4 } }),
  "DELETE uploads/[doc]": mine(),

  "POST record-history": [
    edit({ action: "add", pageId: "[db]", rowId: "[row]", kind: "note", at: "2026-12-01", text: "x" }),
    own({ action: "add", pageId: "[plan]", rowId: "[locked]", kind: "note", at: "2026-12-01", text: "x" }),
  ],
  "POST contacts": gate(READERS, 400, "the database holds no contacts", { body: { action: "vcard.export", pageId: "[plan]" } }),
  "POST issue-sync": gate(EDITORS, 404, "the database is connected to nothing", { body: { op: "run", pageId: "[plan]" } }),
  "POST issue-sync/preview": mine({ body: { urls: ["https://git.example.test/x"] }, ownerSeesNothingPrivate: "no connection knows the address" }),
  "POST calendar-profile": read({ calendars: [{ pageId: "[plan]", viewId: "days" }] }),
  "POST calendar-sync/run": gate(EVERYONE, 400, "one's own calendars; none is connected", { body: {} }),
  "POST pdf-templates/preview": edit({ workspaceId: "[workspace]", databaseId: "[plan]", source: "= Letter", pageId: "[plan]", rowId: "[first]" }),
  "POST pdf-files": edit({ pageId: "[text]", saveTo: { pageId: "[text]" } }),
  "POST print": gate(EVERYONE, 200, "keeps the page the browser sent, for the sender", { body: () => new TextEncoder().encode("<!doctype html><p>x</p>") }),
  "POST time-reports": [
    { name: "a rate", as: OWNER, body: { action: "rate", workspace: "[workspace]", kind: "project", targetId: "[first]", rate: 10 }, noHidden: "owners set rates for the projects of the workspace" },
    { name: "the currency", as: OWNER, body: { action: "currency", workspace: "[workspace]", currency: "EUR" }, noHidden: "one of the workspace", noMixed: "one id" },
    { name: "billed", as: EDITORS, body: { action: "billing", status: "billed", filter: { page: "[plan]", ...daysAroundNow } }, noMixed: "one id" },
  ],

  "POST whiteboards/[board]/comments": read({ trash: ["[doc]"] }),
  "POST whiteboards/[board]/facilitation": edit({ action: "estimate.end" }),
  "POST whiteboards/[board]/links": gate(EDITORS, 400, REACHES_OUT, { body: { url: "http://x" } }),

  "POST rooms/available": { as: READERS, body: { workspaceId: "[workspace]", start: "2031-01-14T10:00", timeZone: zone, duration: 30 }, noHidden: "rooms belong to the workspace", noMixed: "one id" },
  "POST rooms/booking": [edit({ pageId: "[plan]", rowId: "[first]", timeZone: zone, room: null }), own({ pageId: "[plan]", rowId: "[locked]", timeZone: zone, room: null })],
  "POST rooms/checkin": gate(EVERYONE, 404, "a booking of nobody", { body: { id: "[doc]" } }),
  "POST rooms/admin": gate(ADMIN, 400, ADMINS_ONLY, { body: {} }),
  "POST rooms/calendar": gate(ADMIN, 400, ADMINS_ONLY, { body: {} }),
  "POST meetings": edit(async (c) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ title: "Talk", pageId: c.doc, transcript: "Hello", consent: "1" })) form.set(key, value);
    return form;
  }),
  "POST meetings/settings": { as: OWNER, body: { workspaceId: "[workspace]", settings: { retention: "keep" } }, noHidden: "one of the workspace", noMixed: "one id" },
  "POST meetings/[doc]/start": gate(EVERYONE, 501, OFF, { body: { pageId: "[doc]", tracks: ["me"], consent: true } }),
  "POST calls/join": [
    read({ kind: "page", id: "[doc]", client: CLIENT }),
    read({ kind: "channel", id: "[channel]", client: CLIENT }, { name: "of a channel" }),
  ],
  "POST calls/record": gate(EVERYONE, 404, "a call nobody is in", { body: { call: "[doc]", client: CLIENT } }),
  "POST chat/presence": { list: READERS, query: "workspace=[workspace]", body: {}, ownerSeesNothingPrivate: "who is there" },
  "POST displays": gate(NOBODY, 403, "displays of one's own are switched off", { body: { action: "pair.check", code: "ABCDEF" } }),
  "POST displays/present": gate(EVERYONE, 404, "there is no such display", { body: { displayId: "[doc]", pageId: "[doc]" } }),
  "DELETE displays/present/[doc]": gate(EVERYONE, 410, "a presentation of nobody"),
  "POST backup": gate(EDITORS, 400, "the file is no archive", { query: "workspace=[workspace]", body: () => new TextEncoder().encode("no archive") }),

  "PUT me/device-clock": mine({ body: { hours24: true } }),
  "POST device-calendars/unlink": gate(EVERYONE, 404, "a calendar of nobody", { body: { deviceId: "device-1", calendarId: "x" } }),
  "POST device-calendars/sync": { as: EDITORS, body: { workspaceId: "[workspace]", source: { deviceId: "device-12345678", platform: "ios", calendarId: "x" }, range: { start: "2031-01-01T00:00:00Z", end: "2031-02-01T00:00:00Z" }, events: [] }, noHidden: "into the workspace; the page is made for the person alone", noMixed: "one id" },
  "DELETE device-calendars": gate(EVERYONE, 404, "a calendar of nobody", { body: { deviceId: "device-1", calendarId: "x" } }),
  "POST messengers": gate(EVERYONE, 400, "one's own connection; " + REACHES_OUT, { body: {} }),
  "POST banners": gate(EVERYONE, 200, NOT_THERE, { body: { action: "dismiss", id: "[doc]" } }),
  "POST branding/upload": gate(OWNER, 400, "the file is no picture", { body: upload({ workspaceId: "[workspace]", slot: "logo" }, "x.png", "no picture", "image/png") }),
  "POST share-screen/start": gate(EVERYONE, 400, "a share is started by the app that has its secret", { body: { token: "x" } }),

  "POST mail/ai": gate(EVERYONE, 404, OFF, { body: {} }),
  "POST mail/card": gate(EVERYONE, 404, OFF, { body: {} }),
  "POST mail/fetch": gate(EVERYONE, 404, OFF, { body: {} }),
  "POST mail/icons": gate(EVERYONE, 404, OFF, { body: {} }),
  "POST mail/shares": gate(EVERYONE, 404, OFF, { body: {} }),
  "POST mail/serial": gate(EVERYONE, 400, OFF, { body: {} }),
  "PUT mail/vault": gate(EVERYONE, 404, OFF, { body: {} }),
  "DELETE mail/vault": gate(EVERYONE, 404, OFF),
  "POST ai/ask": gate(NOBODY, 403, OFF, { body: { workspaceId: "[workspace]", question: "x" } }),
  "POST transcribe/finish": gate(EVERYONE, 501, OFF, { body: {} }),
  "POST transcribe": gate(EDITORS, 501, OFF, { body: upload({ pageId: "[doc]" }, "x.webm", "sound", "audio/webm") }),

  "GET admin/instance-backup": gate(ADMIN, null, "reads the whole instance from the disk"),
  "POST admin/instance-backup": gate(ADMIN, null, "replaces the whole instance", { body: {} }),
  "DELETE admin/instance-backup": gate(ADMIN, null, "takes back a prepared restore"),
  "POST admin/backup-run": gate(ADMIN, null, "writes a backup to the disk", { body: {} }),
  "POST admin/encrypt-existing": gate(ADMIN, null, "rewrites every stored file", { body: {} }),
  ...Object.fromEntries(
    ["backups", "directory", "displays", "instance-move", "messengers", "monitoring", "operations", "push", "reports", "security", "sftp-backup"].map((name) => [
      `POST admin/${name}`,
      gate(ADMIN, 400, ADMINS_ONLY, { body: { action: "none" } }),
    ]),
  ),
};
