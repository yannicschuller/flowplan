// Calendars by iCal link in "Alle Kalender", the start page's agenda and the
// sidebar's Calendar tab (#1924):
//
// - a person's own links (ical_subscriptions), personal and per workspace:
//   nobody else sees them, they go with the account or the membership;
// - the link of a journal, for everybody who may edit that journal, as on
//   its days (a reader never saw these events) – not while
//   its PIN is locked, not in encrypted spaces, not when the journal leaves
//   its calendar out of the day. A link the person has as well shows once,
//   as their own.
//
// Read only. The link is a secret address: stored encrypted (lib/secret-box.ts),
// only its host is ever answered. Loading and reading: lib/ical-feed.ts.
//
//   icalCalendar.add     { workspaceId, url, name?, color? }
//   icalCalendar.update  { id, name?, color? }
//   icalCalendar.remove  { id }
import { z } from "zod";
import { allow } from "./action-limits";
import { HttpError } from "./auth";
import { CALENDAR_COLOR } from "./calendar-color";
import { caldavAllowPrivate } from "./calendar-sync";
import { ct } from "./content-locale";
import { isDay } from "./date-grid";
import { all, audit, id as newId, one, run } from "./db";
import { feedState, loadFeed, readFeeds, type FeedAddress, type FeedEvent, type FeedState } from "./ical-feed";
import { EVENTS_ICS, icsUrlSchema, journalSettings } from "./journal-extras";
import { pageAccess, readablePages, widgetContext, zonedDay } from "./mobile-widgets";
import { requireMember } from "./permissions";
import { openSecret, sealSecret } from "./secret-box";
import type { Identity } from "./types";
import { moduleOffIn } from "./workspace-modules";

// Links per person, over all their workspaces, and links of one answer.
export const ICAL_PER_PERSON = 20;
const SOURCES = 40;
export const ICAL_EVENTS = 1500;
const NAME_MAX = 80;

type Row = { id: string; user_id: string; workspace_id: string; secret: string; name: string; color: string | null; host: string; created_at: number };
const aad = (id: string) => `ical-subscription:${id}`;
function addressOf(row: Pick<Row, "id" | "secret">): string | null {
  try {
    return openSecret(row.secret, aad(row.id));
  } catch {
    return null;
  }
}

// ---- A person's links ----

// Plain http only to calendar servers in the own network, where the instance
// allows those (as for meeting rooms and CalDAV).
const urlInput = z.string().trim().max(1000);
function icalUrl(raw: string): FeedAddress {
  if (!raw) throw new HttpError(400, "Gib die Adresse des Kalenders ein.");
  const allowPrivate = caldavAllowPrivate();
  if (!(allowPrivate && /^http:\/\//i.test(raw)) && !icsUrlSchema.safeParse(raw).success) throw new HttpError(400, "Nur https- oder webcal-Adressen.");
  let url: URL;
  try {
    url = new URL(raw.replace(/^webcal:/i, "https:"));
  } catch {
    throw new HttpError(400, "Ungültige Adresse.");
  }
  if (url.username || url.password) throw new HttpError(400, "Ungültige Adresse.");
  url.hash = "";
  return { url: url.href, allowPrivate };
}
const name = z.string().trim().max(NAME_MAX);
const color = z.string().regex(CALENDAR_COLOR).nullable();
export const icalAddInput = z.object({ workspaceId: z.uuid(), url: urlInput, name: name.optional(), color: color.optional() });
export const icalUpdateInput = z.object({ id: z.uuid(), name: name.min(1).optional(), color: color.optional() });
export const icalRemoveInput = z.object({ id: z.uuid() });

function inBrowser(user: Identity) {
  if (user.demo || user.apiScope) throw new HttpError(403, "Kalender lassen sich nur im Browser verbinden.");
}
// Each test asks a server of the person's choice: at most 30 an hour, with
// the test of a journal's link (lib/journal-extras.ts testIcsCalendar).
function mayAsk(user: Identity) {
  if (!allow(`ics-test:${user.id}`, 30, 60 * 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
}

// "Verbindung testen" of the wizard for a link of one's own.
export async function testIcalCalendar(user: Identity, raw: unknown) {
  inBrowser(user);
  const address = icalUrl(z.object({ url: urlInput }).parse(raw).url);
  mayAsk(user);
  return { url: address.url, ...(await loadFeed(address)) };
}

const own = async (userId: string, workspaceId?: string) =>
  await all<Row>(`SELECT * FROM ical_subscriptions WHERE user_id=?${workspaceId ? " AND workspace_id=?" : ""} ORDER BY created_at,id`, ...(workspaceId ? [userId, workspaceId] : [userId]));

// What icalCalendar.add asks the other server, before the command's
// transaction (lib/api.ts).
export type NewIcal = { address: FeedAddress; name: string; events: number };
export async function readNewIcal(user: Identity, raw: unknown): Promise<NewIcal> {
  inBrowser(user);
  const input = icalAddInput.parse(raw);
  await requireMember(user, input.workspaceId);
  const address = icalUrl(input.url);
  if ((await own(user.id)).length >= ICAL_PER_PERSON) throw tooMany();
  mayAsk(user);
  return { address, ...(await loadFeed(address)) };
}
const tooMany = () => new HttpError(400, "Mehr als 20 iCal-Kalender gehen nicht. Entferne zuerst einen.");
export async function addIcal(user: Identity, raw: unknown, read?: NewIcal) {
  const { address, ...feed } = read ?? (await readNewIcal(user, raw));
  const input = icalAddInput.parse(raw);
  await requireMember(user, input.workspaceId);
  const rows = await own(user.id);
  if (rows.length >= ICAL_PER_PERSON) throw tooMany();
  if (rows.some((r) => r.workspace_id === input.workspaceId && addressOf(r) === address.url)) throw new HttpError(409, "Diesen Kalender hast du hier schon hinzugefügt.");
  const id = newId();
  const host = new URL(address.url).hostname;
  const called = input.name || feed.name.slice(0, NAME_MAX).trim() || host;
  await run(
    "INSERT INTO ical_subscriptions(id,user_id,workspace_id,secret,name,color,host,created_at) VALUES(?,?,?,?,?,?,?,?)",
    id,
    user.id,
    input.workspaceId,
    sealSecret(address.url, aad(id)),
    called,
    input.color?.toLowerCase() ?? null,
    host,
    Date.now(),
  );
  await audit(user.id, "icalCalendar.add", id);
  return { id, name: called, events: feed.events };
}
async function mine(user: Identity, id: string) {
  inBrowser(user);
  const row = await one<Row>("SELECT * FROM ical_subscriptions WHERE id=? AND user_id=?", id, user.id);
  if (!row) throw new HttpError(404, "Unbekannter Kalender.");
  return row;
}
export async function updateIcal(user: Identity, raw: unknown) {
  const input = icalUpdateInput.parse(raw);
  const row = await mine(user, input.id);
  await run("UPDATE ical_subscriptions SET name=?,color=? WHERE id=?", input.name ?? row.name, input.color === undefined ? row.color : (input.color?.toLowerCase() ?? null), row.id);
  return { id: row.id };
}
export async function removeIcal(user: Identity, raw: unknown) {
  const row = await mine(user, icalRemoveInput.parse(raw).id);
  await run("DELETE FROM ical_subscriptions WHERE id=?", row.id);
  await audit(user.id, "icalCalendar.remove", row.id);
}

export type IcalSubscription = { id: string; name: string; color: string | null; host: string; workspaceId: string; workspace: string; state: FeedState };
// For the settings: never the link itself.
export async function icalSubscriptions(user: Identity): Promise<IcalSubscription[]> {
  const rows = await all<Row & { workspace: string }>("SELECT i.*,w.name workspace FROM ical_subscriptions i JOIN workspaces w ON w.id=i.workspace_id WHERE i.user_id=? ORDER BY i.created_at,i.id", user.id);
  const allowPrivate = caldavAllowPrivate();
  return rows.map((r) => {
    const url = addressOf(r);
    return { id: r.id, name: r.name, color: r.color, host: r.host, workspaceId: r.workspace_id, workspace: r.workspace, state: url ? feedState({ url, allowPrivate }) : "failed" };
  });
}

// ---- As calendars ----

export type IcalSource = { id: string; name: string; color?: string; address: FeedAddress | null; journal: boolean };
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
// The iCal calendars this person sees in the workspace, each link once.
export async function icalSources(user: Identity, workspaceId: string): Promise<IcalSource[]> {
  if (user.demo || (await moduleOffIn("calendar", workspaceId))) return [];
  const allowPrivate = caldavAllowPrivate();
  const out: IcalSource[] = [];
  const known = new Set<string>();
  for (const r of await own(user.id, workspaceId)) {
    const url = addressOf(r);
    // Twice after two accounts were merged.
    if (url && known.has(url)) continue;
    if (url) known.add(url);
    out.push({ id: r.id, name: clip(r.name, 40), ...(r.color ? { color: r.color } : {}), address: url ? { url, allowPrivate } : null, journal: false });
  }
  const linked = new Set(
    (await all<{ page_id: string }>("SELECT j.page_id FROM journal_settings j JOIN pages p ON p.id=j.page_id WHERE p.workspace_id=? AND p.deleted_at IS NULL AND j.ics_url IS NOT NULL AND j.ics_url<>''", workspaceId)).map((r) => r.page_id),
  );
  if (!linked.size || (await moduleOffIn("journal", workspaceId))) return out;
  for (const page of await readablePages(user, ["journal"], 400, workspaceId)) {
    if (!linked.has(page.id) || page.pinLocked || page.encrypted) continue;
    // Somebody's own calendar: not for people who may only read the journal.
    const access = await pageAccess(user, page.id);
    if (!access || !["editor", "owner"].includes(access.role)) continue;
    const { icsUrl, options } = await journalSettings(page.id);
    if (!options.events || options.eventsOff.includes(EVENTS_ICS)) continue;
    let url: string;
    try {
      const parsed = new URL(icsUrl);
      parsed.hash = "";
      url = parsed.href;
    } catch {
      continue;
    }
    if (known.has(url)) continue;
    known.add(url);
    out.push({ id: page.id, name: `${clip(page.title || ct("Ohne Titel", "Untitled"), 33)} (iCal)`, address: { url, allowPrivate: false }, journal: true });
    if (out.length >= SOURCES) break;
  }
  return out;
}

export type IcalItem = { calendar: string; key: string; title: string; start: string; end: string; timed: boolean };
export type IcalCalendar = { id: string; name: string; color?: string; state: FeedState };
const shownTitle = (e: FeedEvent) => clip(e.title.replace(/\s+/g, " ").trim(), 200) || ct("Ohne Titel", "Untitled");
// The events of these calendars from the day `from` to the day `to`, those
// that began before included.
export async function icalEvents(sources: IcalSource[], from: string, to: string, zone: string, max = ICAL_EVENTS): Promise<{ calendars: IcalCalendar[]; items: IcalItem[]; capped: boolean }> {
  const readable = sources.filter((s): s is IcalSource & { address: FeedAddress } => !!s.address);
  const answers = new Map((await readFeeds(readable.map((s) => s.address), from, to, zone)).map((a, i) => [readable[i].id, a]));
  const items: IcalItem[] = [];
  let capped = false;
  for (const s of sources) {
    const answer = answers.get(s.id);
    if (answer?.cut) capped = true;
    for (const e of answer?.events ?? []) {
      const first = e.timed ? zonedDay(Date.parse(e.start), zone) : e.start,
        last = e.timed ? zonedDay(Math.max(Date.parse(e.start), Date.parse(e.end) - 1), zone) : e.end;
      if (first > to || last < from) continue;
      if (items.length >= max) {
        capped = true;
        break;
      }
      items.push({ calendar: s.id, key: e.key, title: shownTitle(e), start: e.start, end: e.end, timed: e.timed });
    }
  }
  return { calendars: sources.map((s) => ({ id: s.id, name: s.name, ...(s.color ? { color: s.color } : {}), state: answers.get(s.id)?.state ?? "failed" })), items, capped };
}

// One event with its place and description: POST /api/home/calendars/event.
const day = z.string().refine(isDay);
export const icalEventInput = z.object({ workspaceId: z.uuid(), calendar: z.uuid(), key: z.string().min(1).max(40), day, zone: z.string().max(100).optional() });
export async function icalEvent(user: Identity, raw: unknown) {
  const input = icalEventInput.parse(raw);
  await requireMember(user, input.workspaceId);
  if (!allow(`all-calendars:${user.id}`, 120, 60_000)) throw new HttpError(429, ct("Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.", "Too many requests in a short time. Please try again later."));
  const gone = () => new HttpError(404, "Diesen Termin gibt es nicht mehr.");
  const source = (await icalSources(user, input.workspaceId)).find((s) => s.id === input.calendar.toLowerCase());
  if (!source?.address) throw gone();
  const { zone } = widgetContext(user, input.day, input.zone);
  const [answer] = await readFeeds([source.address], input.day, input.day, zone);
  const event = answer.events.find((e) => e.key === input.key);
  if (!event) throw gone();
  // What the calendar marks as private stays with whoever subscribed to it:
  // the journal's other editors see the title, as on its days.
  const hidden = source.journal && event.confidential;
  return {
    title: shownTitle(event),
    start: event.start,
    end: event.end,
    timed: event.timed,
    calendar: source.name,
    ...(source.color ? { color: source.color } : {}),
    location: hidden ? "" : event.location,
    description: hidden ? "" : event.description,
  };
}
