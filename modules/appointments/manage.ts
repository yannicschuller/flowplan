// A member's own booking page and appointment types (#1655): what the
// settings and the commands "appointments.…" read and change. Everyone
// manages their own; the page is made with the first change. A team's types
// (#1656, ./team.ts) go through the same commands.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { all, audit, id as newId, one, run } from "@/modules/platform/db";
import { mailConfig } from "@/modules/notifications/mail";
import { publicBase } from "@/modules/publishing/public-pages";
import { listRooms } from "@/modules/rooms/book";
import type { BookingTeam, CalendarQuestion } from "@/modules/calls/meeting-bookings";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Identity } from "@/modules/shared/types";
import { bookingNumbers, setNoShow } from "./afterwards";
import { answerCalendar, questionOf } from "./calendar-events";
import { cancelBooked } from "./cancel-booked";
import { calendarSettings, setCalendars } from "./calendars";
import { APPOINTMENT_LIMITS, configInput, defaultConfig, readConfig, slugOf, validTypeSlug } from "./config";
import { readWebsites } from "./embed";
import { checkEntryTarget, entryTargets } from "./entries";
import { freeTypeSlug } from "./lifecycle";
import { changeHost, teamOf } from "./hosts";
import { createLink, deleteLink, ownLinks } from "./one-time";
import { fail, ownType, requireOwn, teamPage, uuid, websitesInput } from "./own";
import { TEXTS, freePageSlug, savePage, typeView, typesOf, type OwnType, type TypeOpen } from "./pages";
import type { AppointmentCalendars, BookingNumbers, OneTimeLink } from "./shared";
import { answerTeam, deleteTeam, exportTeams, hostsInput, setTeam, setTeamMember, setTypeHosts, teamTypeView, teamsOf, type TeamEntry } from "./team";
import { HOSTED, TYPE_BY_LINK, TYPE_LISTED, TYPE_OFF, answersOf, bookingById, callsWork, type BookingRow, type PageRow, type TypeRow, type VisitorRow } from "./store";

export type { OwnType, TypeOpen };
export type OwnBooking = { id: string; meetingId: string | null; type: string; name: string; email: string; start: number; end: number; state: "held" | "confirmed"; question: CalendarQuestion | null; team?: BookingTeam };
// Over and firm; `mailAt`: its "did not show up" e-mail goes out then.
export type PastBooking = { id: string; type: string; name: string; start: number; end: number; noShow: boolean; mailAt: number | null; team?: string };
export type OwnAppointments = {
  // websites: who may show it in a frame (#1657, ./embed.ts).
  page: { slug: string; title: string; intro: string; enabled: boolean; websites: string[] };
  base: string;
  types: OwnType[];
  upcoming: OwnBooking[];
  rooms: { id: string; name: string }[];
  // Databases a type's visitors can be entered in (#1657, ./entries.ts).
  targets: { id: string; title: string }[];
  // Whether visitors can be mailed, and Flowplan calls with a guest link.
  mail: boolean;
  calls: boolean;
  // Connected calendars (#1666): the person's, the same in every workspace.
  calendars: AppointmentCalendars;
  // #1667: links for one booking, what is over while its visitor is known
  // (30 days), and the counts of the last twelve months.
  links: OneTimeLink[];
  past: PastBooking[];
  numbers: BookingNumbers[];
  // Team pages (#1656) one is in, was asked to join or manages; `owner`:
  // may make new ones.
  teams: TeamEntry[];
  owner: boolean;
};

const pageOf = async (user: Identity, workspaceId: string) => await one<PageRow>("SELECT * FROM appt_pages WHERE workspace_id=? AND user_id=?", workspaceId, user.id);
async function ensurePage(user: Identity, workspaceId: string, now: number) {
  const page = await pageOf(user, workspaceId);
  if (page) return page;
  await run("INSERT INTO appt_pages(id,workspace_id,user_id,slug,title,created_at,updated_at) VALUES(?,?,?,?,'',?,?) ON CONFLICT DO NOTHING", newId(), workspaceId, user.id, await freePageSlug(user.name), now, now);
  return (await pageOf(user, workspaceId)) ?? fail(409, TEXTS.taken);
}

export async function ownAppointments(user: Identity, workspaceId: Parameters<typeof uuid.parse>[0], now = Date.now()): Promise<OwnAppointments> {
  const wid = uuid.parse(workspaceId);
  await requireOwn(user, wid);
  const page = await pageOf(user, wid);
  const upcoming = await all<BookingRow & VisitorRow & Pick<OwnBooking, "state">>(
    `SELECT b.*,v.* FROM appt_bookings b JOIN appt_visitors v ON v.booking_id=b.id WHERE ${HOSTED} AND b.workspace_id=? AND b.ends_at>? AND (b.state='confirmed' OR (b.state='held' AND b.hold_until>?)) ORDER BY b.starts_at LIMIT 100`,
    user.id,
    user.id,
    wid,
    now,
    now,
  );
  const past = await all<BookingRow & VisitorRow & { team: string | null }>(
    `SELECT b.*,v.*,p.title team FROM appt_bookings b JOIN appt_visitors v ON v.booking_id=b.id LEFT JOIN appt_pages p ON p.id=b.team_id WHERE ${HOSTED} AND b.workspace_id=? AND b.ends_at<=? AND b.state='confirmed' ORDER BY b.starts_at DESC,b.id LIMIT 200`,
    user.id,
    user.id,
    wid,
    now,
  );
  const questions = new Map<string, CalendarQuestion | null>();
  const teams = new Map<string, BookingTeam>();
  for (const b of upcoming) {
    if (b.state === "confirmed") questions.set(b.id, await questionOf(b.id, user.id, now));
    const full = b.team_id ? await bookingById(b.id) : null;
    const team = full && (await teamOf(full, now));
    if (team) teams.set(b.id, team);
  }
  return {
    page: page ? { slug: page.slug, title: page.title, intro: page.intro, enabled: !!page.enabled, websites: readWebsites(page.websites) } : { slug: await freePageSlug(user.name), title: "", intro: "", enabled: false, websites: [] },
    base: `${publicBase()}/book/`,
    types: page ? await typesOf(page.id) : [],
    upcoming: upcoming.map((b) => {
      const team = teams.get(b.id);
      return { question: questions.get(b.id) ?? null, ...(team && { team }), id: b.id, meetingId: b.meeting_id, type: b.type_name, name: b.name, email: b.email, start: Number(b.starts_at), end: Number(b.ends_at), state: b.state };
    }),
    rooms: (await listRooms(user, wid)).rooms.map((r) => ({ id: r.id, name: r.name })),
    targets: await entryTargets(user, wid),
    mail: !!mailConfig(),
    calls: await callsWork(wid),
    calendars: await calendarSettings(user, now),
    links: page ? await ownLinks(page.id, now) : [],
    past: past.map((b) => ({ id: b.id, type: b.type_name, name: b.name, start: Number(b.starts_at), end: Number(b.ends_at), noShow: !!b.no_show_at, mailAt: b.no_show_mail_at && !b.no_show_mailed_at ? Number(b.no_show_mail_at) : null, ...(!!b.team && { team: b.team }) })),
    numbers: await bookingNumbers({ userId: user.id }, wid, now),
    ...(await teamsOf(user, wid)),
  };
}

// ---- Commands ----

const pageInput = z.object({ workspaceId: uuid, slug: z.string().trim().max(60).optional(), title: z.string().trim().max(120).optional(), intro: z.string().trim().max(APPOINTMENT_LIMITS.intro).optional(), enabled: z.boolean().optional(), websites: websitesInput.optional() });
export async function setPage(user: Identity, input: Parameters<typeof pageInput.parse>[0], now = Date.now()) {
  const b = pageInput.parse(input);
  await requireOwn(user, b.workspaceId);
  await savePage(user, await ensurePage(user, b.workspaceId, now), b, now);
  const { page: view, base } = await ownAppointments(user, b.workspaceId, now);
  return { ...view, url: `${base}${view.slug}` };
}
// The type's settings lie next to its name, not in an object of their own.
const openOf = (open: TypeOpen) => (open === "link" ? TYPE_BY_LINK : open ? TYPE_LISTED : TYPE_OFF);
const typeFields = { name: z.string().trim().min(1).max(120), slug: z.string().trim().max(60), enabled: z.union([z.boolean(), z.literal("link")]), position: z.number().int().min(0).max(1000) };
// A team's type (#1656): whom it is booked with, together or in turn.
const teamFields = { together: z.boolean().optional(), hosts: hostsInput.optional() };
export const createInput = z.object({ workspaceId: uuid, teamId: uuid.optional(), ...teamFields, name: typeFields.name, slug: typeFields.slug.optional(), enabled: typeFields.enabled.optional(), ...configInput.shape });
export const updateInput = z.object({ typeId: uuid, ...teamFields, name: typeFields.name.optional(), slug: typeFields.slug.optional(), enabled: typeFields.enabled.optional(), position: typeFields.position.optional(), ...configInput.shape });
async function checkRoom(user: Identity, workspaceId: string, roomId: string | null | undefined) {
  if (roomId && !(await listRooms(user, workspaceId)).rooms.some((r) => r.id === roomId)) fail(400, "Diesen Raum gibt es nicht (mehr).");
}
const onlyTeams = (b: { together?: boolean; hosts?: unknown }) => (b.together !== undefined || b.hosts !== undefined) && fail(400, "Mitglieder wählst du nur bei Terminarten einer Team-Buchungsseite.");
export async function createType(user: Identity, input: Parameters<typeof createInput.parse>[0], now = Date.now()): Promise<OwnType> {
  const b = createInput.parse(input);
  await requireOwn(user, b.workspaceId);
  const page = b.teamId ? await teamPage(user, b.teamId) : await ensurePage(user, b.workspaceId, now);
  if (page.workspace_id !== b.workspaceId) fail(404, "Diese Team-Buchungsseite gibt es nicht (mehr).");
  if (!b.teamId) onlyTeams(b);
  const have = await one<{ n: number; last: number | null }>("SELECT COUNT(*) n,MAX(position) last FROM appt_types WHERE page_id=?", page.id);
  if (Number(have?.n) >= APPOINTMENT_LIMITS.types) fail(400, TEXTS.many);
  if (b.slug && !validTypeSlug(b.slug)) fail(400, TEXTS.typeSlug);
  await checkRoom(user, b.workspaceId, b.roomId);
  await checkEntryTarget(user, b.workspaceId, b.contact?.pageId);
  const id = newId();
  const config = { ...defaultConfig(), ...configInput.parse(b) };
  await run(
    "INSERT INTO appt_types(id,page_id,slug,name,enabled,position,config,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
    id,
    page.id,
    await freeTypeSlug(page.id, b.slug || slugOf(b.name)),
    b.name,
    openOf(b.enabled ?? true),
    Number(have?.last ?? -1) + 1,
    JSON.stringify(config),
    now,
    now,
  );
  if (b.teamId) {
    await run("UPDATE appt_types SET together=? WHERE id=?", b.together ? 1 : 0, id);
    await setTypeHosts(page.id, id, b.hosts, true);
  }
  await audit(user.id, "appointments.create", id, b.name);
  if (b.teamId) return await teamTypeView(page.id, id);
  return typeView((await one<TypeRow>("SELECT * FROM appt_types WHERE id=?", id))!);
}
// Bookings made before keep the length, place and reminders they had.
export async function updateType(user: Identity, input: Parameters<typeof updateInput.parse>[0], now = Date.now()): Promise<OwnType> {
  const b = updateInput.parse(input);
  const type = await ownType(user, b.typeId);
  if (!type.team) onlyTeams(b);
  if (b.slug !== undefined && b.slug !== type.slug) {
    if (!validTypeSlug(b.slug)) fail(400, TEXTS.typeSlug);
    if (await one("SELECT 1 FROM appt_types WHERE page_id=? AND slug=?", type.page_id, b.slug)) fail(409, TEXTS.taken);
  }
  await checkRoom(user, type.workspace_id, b.roomId);
  await checkEntryTarget(user, type.workspace_id, b.contact?.pageId, readConfig(type.config).contact?.pageId);
  await run(
    "UPDATE appt_types SET slug=?,name=?,enabled=?,position=?,config=?,updated_at=? WHERE id=?",
    b.slug ?? type.slug,
    b.name ?? type.name,
    b.enabled === undefined ? type.enabled : openOf(b.enabled),
    b.position ?? type.position,
    JSON.stringify({ ...readConfig(type.config), ...configInput.parse(b) }),
    now,
    type.id,
  );
  if (type.team) {
    if (b.together !== undefined) await run("UPDATE appt_types SET together=? WHERE id=?", b.together ? 1 : 0, type.id);
    await setTypeHosts(type.page_id, type.id, b.hosts, false);
  }
  await audit(user.id, "appointments.update", type.id, b.name ?? type.name);
  if (type.team) return await teamTypeView(type.page_id, type.id);
  return typeView((await one<TypeRow>("SELECT * FROM appt_types WHERE id=?", type.id))!);
}
const deleteInput = z.object({ typeId: uuid });
// What is booked stays booked.
export async function deleteType(user: Identity, input: Parameters<typeof deleteInput.parse>[0]) {
  const { typeId } = deleteInput.parse(input);
  const type = await ownType(user, typeId);
  await run("DELETE FROM appt_bookings WHERE type_id=? AND state='held'", type.id);
  await run("DELETE FROM appt_types WHERE id=?", type.id);
  await audit(user.id, "appointments.delete", type.id, type.name);
  return { ok: true };
}

// Handing a team's booking to somebody else: modules/api/api.ts asks their calendars
// before its transaction (askHandover).
const COMMANDS = { "appointments.team": setTeam, "appointments.teamDelete": deleteTeam, "appointments.teamMember": setTeamMember, "appointments.teamAnswer": answerTeam, "appointments.page": setPage, "appointments.create": createType, "appointments.update": updateType, "appointments.delete": deleteType, "appointments.calendars": setCalendars, "appointments.calendarAnswer": answerCalendar, "appointments.link": createLink, "appointments.linkDelete": deleteLink, "appointments.noShow": setNoShow, "appointments.cancel": cancelBooked } as const;
const isCommand = (action: string): action is keyof typeof COMMANDS => Object.hasOwn(COMMANDS, action);
export async function appointmentsCommand(user: Identity, action: string, input: Parameters<CommandRunner>[1], live?: string[]) {
  if (action === "appointments.host") return await changeHost(user, input, Date.now(), live);
  if (!isCommand(action)) throw new HttpError(400, "Unbekannte Aktion.");
  return await COMMANDS[action](user, input);
}

// The person's data export (GET /api/export).
export async function exportAppointments(user: Identity, workspaceId: string) {
  const page = await pageOf(user, workspaceId);
  const bookings = await all<BookingRow & Partial<VisitorRow>>(`SELECT b.*,v.name,v.email,v.time_zone,v.answers,v.reason FROM appt_bookings b LEFT JOIN appt_visitors v ON v.booking_id=b.id WHERE ${HOSTED} AND b.workspace_id=? ORDER BY b.starts_at LIMIT 10000`, user.id, user.id, workspaceId);
  const teams = await exportTeams(user, workspaceId);
  if (!page && !bookings.length && !teams.length) return null;
  const { accounts, calendars } = await calendarSettings(user);
  return {
    page: page ? { slug: page.slug, title: page.title, intro: page.intro, enabled: !!page.enabled, websites: readWebsites(page.websites) } : null,
    types: page ? await typesOf(page.id) : [],
    calendars: calendars.map((c) => ({ account: accounts.find((a) => a.id === c.connection)?.account ?? "", name: c.name, busy: c.busy, bookingsEntered: c.target })),
    oneTimeLinks: (page ? await ownLinks(page.id, Date.now()) : []).map((l) => ({ note: l.note, state: l.state, ends: new Date(l.expires).toISOString() })),
    ...(teams.length > 0 && { teams }),
    bookings: bookings.map((b) => ({
      ...(!!b.team_id && { team: true }),
      type: b.type_name,
      state: b.state,
      didNotShowUp: !!b.no_show_at,
      start: new Date(Number(b.starts_at)).toISOString(),
      end: new Date(Number(b.ends_at)).toISOString(),
      visitor: b.name ? { name: b.name, email: b.email, timeZone: b.time_zone, answers: answersOf({ answers: b.answers ?? "[]" }).map((a) => ({ question: a.label, answer: a.value })), reason: b.reason } : null,
    })),
  };
}
