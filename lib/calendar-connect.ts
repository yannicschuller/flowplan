import type { CalendarSyncProvider, CalendarSyncStatus } from "./calendar-sync-view";

// "Kalender verbinden" as steps (components/calendar-wizard.tsx): which
// kinds of calendar the instance offers, the addresses as the server will
// take them, what is still missing per step, and the commands that save
// the choice. Pure, no server imports: the tests check it, the wizard uses
// it. Two ways in exist and stay as they were:
//
//   iCal link   read only: one of the person's own calendars, shown in
//               "Alle Kalender", the start page's agenda and the sidebar
//               (icalCalendar.add, lib/ical-calendars.ts, #1924), or into a
//               journal's day bar (journal.settings icsUrl,
//               lib/journal-extras.ts; tested first with
//               POST /api/calendar-sync/ics-test)
//   accounts    Google, Microsoft 365 (OAuth: signing in leaves the
//               page) and CalDAV (server, username, app password:
//               POST /api/calendar-sync/caldav connects and checks at
//               once), synced both ways with a database view every ten
//               minutes (calendarSync.map, lib/calendar-sync.ts)

export type CalendarKind = "ics" | CalendarSyncProvider | "account" | "device";
export type CalendarDraft = {
  kind: CalendarKind;
  icsUrl: string;
  // The journal, or "" for one of the person's own calendars, which has a
  // name (empty: the calendar's) and a colour.
  journalId: string;
  icalName: string;
  icalColor: string;
  server: string;
  username: string;
  // Only in the open wizard's memory: sent once to the server, never into
  // an address, the activity log or an answer.
  password: string;
  // The account: chosen ("account") or just connected (CalDAV).
  connectionId: string;
  calendarId: string;
  calendarName: string;
  // The database, or NEW_DATABASE: one made with the sync (#1752), with
  // this title (null: the calendar's name) in this space.
  pageId: string;
  viewId: string;
  newTitle: string | null;
  newSpaceId: string;
};
export const NEW_DATABASE = "new";
export const newDatabaseTitle = (draft: CalendarDraft) => (draft.newTitle ?? draft.calendarName).trim().slice(0, 300);

// How often each way fetches (lib/journal-extras.ts icsCache,
// lib/calendar-sync.ts SYNC_INTERVAL_MS) – shown, not chosen.
// lib/ical-feed.ts, lib/journal-extras.ts icsCache …
export const ICAL_REFRESH_MIN = 10;
export const ICS_REFRESH_MIN = 30;
export const SYNC_INTERVAL_MIN = 10;

// The colours new iCal calendars start with, one after the other.
export const ICAL_COLORS = ["#4c6ef5", "#12b886", "#fd7e14", "#e64980", "#7950f2", "#15aabf", "#fab005", "#fa5252"];
export const nextIcalColor = (used: number) => ICAL_COLORS[used % ICAL_COLORS.length];

export function emptyCalendarDraft(o: { kind?: CalendarKind; journalId?: string; pageId?: string; viewId?: string; newSpaceId?: string } = {}): CalendarDraft {
  return {
    kind: o.kind ?? "ics",
    icsUrl: "",
    journalId: o.journalId ?? "",
    icalName: "",
    icalColor: "",
    server: "",
    username: "",
    password: "",
    connectionId: "",
    calendarId: "",
    calendarName: "",
    pageId: o.pageId ?? "",
    viewId: o.viewId ?? "",
    newTitle: null,
    newSpaceId: o.newSpaceId ?? "",
  };
}

export type AddressProblem = "empty" | "scheme" | "invalid";
// An iCal link as the journal stores it: https (webcal becomes https), no
// credentials in it. `http`: one's own calendar may also be on a server in
// the own network, where the instance allows that (the server decides).
export function icsAddress(raw: string, http = false): { url: string; problem: AddressProblem | null } {
  const value = raw.trim();
  if (!value) return { url: "", problem: "empty" };
  if (!/^(https|webcal):\/\//i.test(value) && !(http && /^http:\/\//i.test(value))) return { url: value, problem: "scheme" };
  const url = value.replace(/^webcal:/i, "https:");
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password || !parsed.hostname || url.length > 1000) return { url, problem: "invalid" };
  } catch {
    return { url, problem: "invalid" };
  }
  return { url, problem: null };
}
// Whose calendar it becomes: the person's own, or a journal's.
export const ownIcal = (draft: CalendarDraft) => draft.kind === "ics" && !draft.journalId;
export const draftAddress = (draft: CalendarDraft) => icsAddress(draft.icsUrl, ownIcal(draft));
// A CalDAV server as connectCalDav takes it: "cloud.example.org" means
// https://cloud.example.org; no query.
export function caldavAddress(raw: string): { url: string; problem: AddressProblem | null } {
  const value = raw.trim();
  if (!value) return { url: "", problem: "empty" };
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return { url, problem: "scheme" };
    if (parsed.search || parsed.username || parsed.password || !parsed.hostname || url.length > 2000) return { url, problem: "invalid" };
  } catch {
    return { url, problem: "invalid" };
  }
  return { url, problem: null };
}

// The tiles of the first step: an iCal link always,
// the providers the instance has set up, and the accounts already
// connected (to sync another calendar of one); in the phone app also the
// device's own calendars (#1756), which are chosen in the app's settings.
export type KindTile = { kind: CalendarKind; connectionId?: string; provider?: CalendarSyncProvider; account?: string; disabled?: boolean };
export function kindTiles(status: CalendarSyncStatus | null, o: { demo: boolean; device?: boolean }): KindTile[] {
  const tiles: KindTile[] = [{ kind: "ics", disabled: o.demo }];
  if (o.device && !o.demo) tiles.push({ kind: "device" });
  if (!status || o.demo) return tiles;
  for (const p of ["caldav", "google", "microsoft"] as const) if (status.providers.some((x) => x.id === p && x.configured)) tiles.push({ kind: p });
  for (const c of status.connections) if (c.sync !== false) tiles.push({ kind: "account", connectionId: c.id, provider: c.provider, account: c.account });
  return tiles;
}

// The steps of each kind (their ids; the wizard names them).
export type CalendarStep = "kind" | "address" | "signin" | "sync" | "place" | "summary";
export function calendarSteps(kind: CalendarKind): CalendarStep[] {
  if (kind === "device") return ["kind"];
  if (kind === "google" || kind === "microsoft") return ["kind", "signin"];
  if (kind === "account") return ["kind", "sync", "place", "summary"];
  return ["kind", "address", "sync", "place", "summary"];
}

export type CalendarProblem = "url" | "server" | "username" | "password" | "connect" | "calendar" | "database" | "view" | "title" | "space";
// What is still missing before a step can be left (the address step of
// CalDAV also needs the connection made with "Verbinden und prüfen").
export function stepProblems(draft: CalendarDraft, step: CalendarStep): CalendarProblem[] {
  const out: CalendarProblem[] = [];
  if (draft.kind === "ics") {
    if ((step === "kind" || step === "address") && draftAddress(draft).problem) out.push("url");
    return out;
  }
  if (step === "address" && draft.kind === "caldav") {
    if (!draft.connectionId) {
      if (caldavAddress(draft.server).problem) out.push("server");
      if (!draft.username.trim()) out.push("username");
      if (!draft.password) out.push("password");
      out.push("connect");
    }
  }
  if (step === "sync" && !draft.calendarId) out.push("calendar");
  if (step === "place") {
    if (!draft.pageId) out.push("database");
    else if (draft.pageId === NEW_DATABASE) {
      if (!newDatabaseTitle(draft)) out.push("title");
      if (!draft.newSpaceId) out.push("space");
    }
    else if (!draft.viewId) out.push("view");
  }
  return out;
}
// Everything missing before saving.
export const calendarProblems = (draft: CalendarDraft) => calendarSteps(draft.kind).flatMap((s) => stepProblems(draft, s).map((problem) => ({ problem, step: s })));

// The quick path: an iCal link pasted on the first step, as one's own
// calendar or into the journal it was opened from.
export const quickReady = (draft: CalendarDraft) => draft.kind === "ics" && !draftAddress(draft).problem;

// The commands that save the choice.
export function icsPayload(draft: CalendarDraft) {
  return { action: "journal.settings", pageId: draft.journalId, icsUrl: icsAddress(draft.icsUrl).url };
}
export function icalPayload(draft: CalendarDraft, workspaceId: string) {
  const name = draft.icalName.trim();
  return { action: "icalCalendar.add", workspaceId, url: draftAddress(draft).url, ...(name ? { name } : {}), ...(draft.icalColor ? { color: draft.icalColor } : {}) };
}
export function mappingPayload(draft: CalendarDraft, o: { move?: boolean } = {}) {
  return {
    action: "calendarSync.map",
    connectionId: draft.connectionId,
    ...(draft.pageId === NEW_DATABASE ? { newDatabase: { spaceId: draft.newSpaceId, title: newDatabaseTitle(draft) } } : { pageId: draft.pageId, viewId: draft.viewId }),
    calendarId: draft.calendarId,
    calendarName: draft.calendarName.slice(0, 300),
    ...(o.move ? { move: true } : {}),
  };
}
// What goes to POST /api/calendar-sync/caldav: the address as typed (the
// server adds https:// itself), the username trimmed, the password as is.
export const caldavPayload = (draft: CalendarDraft) => ({ url: draft.server.trim(), username: draft.username.trim(), password: draft.password });
