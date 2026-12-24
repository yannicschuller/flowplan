// Team booking pages (#1656): an address of a team with appointment types
// that are booked with all of their hosts together or with the next free
// one in turn (./free.ts, ./hosts.ts).
//
//   owners    make and delete team pages and say who manages them
//   managers  change the page, its types, links and hosts, ask members to
//             join, see the team's bookings and numbers
//   members   are asked, and count from the moment they say yes: a
//             booking takes their time, and their name may be shown. They
//             can leave whenever they like.
//
// What managers see of the others is who is in and who has which booking –
// never when somebody is busy, nor that a calendar of theirs is not
// reached. Only the person learns that.
import { z } from "zod";
import { all, audit, id as newId, one, run, transaction } from "@/modules/platform/db";
import { mailConfig } from "@/modules/notifications/mail";
import { publicBase } from "@/modules/publishing/public-pages";
import { listRooms } from "@/modules/rooms/book";
import type { Identity } from "@/modules/shared/types";
import { bookingNumbers } from "./afterwards";
import { tellPerson } from "./calendars";
import { APPOINTMENT_LIMITS, slugOf } from "./config";
import { readWebsites } from "./embed";
import { entryTargets } from "./entries";
import { teamOf } from "./hosts";
import { ownLinks } from "./one-time";
import { fail, ownsWorkspace, requireOwn, teamPage, uuid, websitesInput } from "./own";
import { freePageSlug, savePage, typeView, type OwnType } from "./pages";
import type { BookingNumbers, OneTimeLink } from "./shared";
import { bookingById, callsWork, teamHosts, type PageRow, type TypeRow } from "./store";

export type TeamPerson = { id: string; name: string };
export type TeamMember = TeamPerson & { hosts: boolean; agreed: boolean; manages: boolean };
// `open`: somebody can be booked – in turn one who said yes, together all.
export type TeamType = OwnType & { together: boolean; hosts: { id: string; priority: number }[]; open: boolean };
export type TeamBooking = { id: string; meetingId: string | null; type: string; name: string; start: number; end: number; state: "held" | "confirmed"; hosts: TeamPerson[]; others: TeamPerson[] };
export type TeamAppointments = {
  id: string;
  page: { slug: string; title: string; intro: string; enabled: boolean; people: boolean; websites: string[] };
  base: string;
  // Whether this person is an owner: they choose who manages the page.
  owner: boolean;
  types: TeamType[];
  members: TeamMember[];
  // Who else could be asked: the workspace's full members.
  candidates: TeamPerson[];
  upcoming: TeamBooking[];
  rooms: { id: string; name: string }[];
  targets: { id: string; title: string }[];
  mail: boolean;
  calls: boolean;
  links: OneTimeLink[];
  numbers: BookingNumbers[];
};
// A team page in the settings of those who have something to do with it.
export type TeamEntry = { id: string; title: string; slug: string; enabled: boolean; people: boolean; manages: boolean; asked: boolean; agreed: boolean };

// ---- Reading ----

export async function teamsOf(user: Identity, workspaceId: string): Promise<{ owner: boolean; teams: TeamEntry[] }> {
  const owner = await ownsWorkspace(user, workspaceId);
  const rows = await all<PageRow & { hosts: number | null; manages: number | null; agreed_at: number | null }>(
    `SELECT p.*,m.hosts,m.manages,m.agreed_at FROM appt_pages p LEFT JOIN appt_members m ON m.page_id=p.id AND m.user_id=? WHERE p.workspace_id=? AND p.user_id IS NULL${owner ? "" : " AND m.user_id IS NOT NULL"} ORDER BY p.title,p.id`,
    user.id,
    workspaceId,
  );
  return { owner, teams: rows.map((p) => ({ id: p.id, title: p.title, slug: p.slug, enabled: !!p.enabled, people: !!p.people, manages: owner || !!p.manages, asked: !!p.hosts && p.agreed_at === null, agreed: !!p.hosts && p.agreed_at !== null })) };
}
const FULL = "u.disabled=0 AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=u.id)";
async function typesOf(page: PageRow): Promise<TeamType[]> {
  const hosts = await all<{ type_id: string; user_id: string; priority: number }>("SELECT h.* FROM appt_hosts h JOIN appt_types t ON t.id=h.type_id JOIN users u ON u.id=h.user_id WHERE t.page_id=? ORDER BY u.name,u.id", page.id);
  const out: TeamType[] = [];
  for (const t of await all<TypeRow>("SELECT * FROM appt_types WHERE page_id=? ORDER BY position,created_at,id", page.id))
    out.push({ ...typeView(t), together: !!t.together, hosts: hosts.filter((h) => h.type_id === t.id).map((h) => ({ id: h.user_id, priority: Number(h.priority) })), open: (await teamHosts(t)).length > 0 });
  return out;
}
export async function teamAppointments(user: Identity, teamId: Parameters<typeof uuid.parse>[0], now = Date.now()): Promise<TeamAppointments> {
  const page = await teamPage(user, uuid.parse(teamId));
  const wid = page.workspace_id;
  const people = await all<TeamPerson>(`SELECT u.id,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND ${FULL} ORDER BY u.name,u.id`, wid);
  const rows = await all<{ user_id: string; hosts: number; manages: number; agreed_at: number | null }>("SELECT * FROM appt_members WHERE page_id=?", page.id);
  const row = new Map(rows.map((r) => [r.user_id, r]));
  const upcoming: TeamBooking[] = [];
  for (const { id } of await all<{ id: string }>("SELECT id FROM appt_bookings WHERE team_id=? AND ends_at>? AND (state='confirmed' OR (state='held' AND hold_until>?)) ORDER BY starts_at,id LIMIT 200", page.id, now, now)) {
    const b = await bookingById(id);
    const team = b && (await teamOf(b, now));
    // Cancelled since the list was read.
    if (b && team && b.state !== "cancelled") upcoming.push({ id: b.id, meetingId: b.meeting_id, type: b.type_name, name: b.visitor.name, start: b.starts_at, end: b.ends_at, state: b.state, hosts: team.hosts, others: team.others });
  }
  return {
    id: page.id,
    page: { slug: page.slug, title: page.title, intro: page.intro, enabled: !!page.enabled, people: !!page.people, websites: readWebsites(page.websites) },
    base: `${publicBase()}/book/`,
    owner: await ownsWorkspace(user, wid),
    types: await typesOf(page),
    members: people.flatMap((p) => {
      const r = row.get(p.id);
      return r ? [{ ...p, hosts: !!r.hosts, agreed: !!r.hosts && r.agreed_at !== null, manages: !!r.manages }] : [];
    }),
    candidates: people.filter((p) => !row.has(p.id)),
    upcoming,
    rooms: (await listRooms(user, wid)).rooms.map((r) => ({ id: r.id, name: r.name })),
    targets: await entryTargets(user, wid),
    mail: !!mailConfig(),
    calls: await callsWork(wid),
    links: await ownLinks(page.id, now),
    numbers: await bookingNumbers({ teamId: page.id }, wid, now),
  };
}

// ---- Commands ----

const title = z.string().trim().min(1).max(120);
const teamInput = z.object({ workspaceId: uuid.optional(), teamId: uuid.optional(), title: title.optional(), slug: z.string().trim().max(60).optional(), intro: z.string().trim().max(APPOINTMENT_LIMITS.intro).optional(), enabled: z.boolean().optional(), people: z.boolean().optional(), websites: websitesInput.optional() });
// Without `teamId` a new page, off: owners only.
export async function setTeam(user: Identity, input: Parameters<typeof teamInput.parse>[0], now = Date.now()) {
  const b = teamInput.parse(input);
  let page: PageRow;
  if (b.teamId) page = await teamPage(user, b.teamId);
  else {
    const workspaceId = uuid.parse(b.workspaceId),
      name = title.parse(b.title);
    await requireOwn(user, workspaceId);
    if (!(await ownsWorkspace(user, workspaceId))) fail(403, "Das können nur die Eigentümer des Arbeitsbereichs.");
    const have = await one<{ n: number }>("SELECT COUNT(*) n FROM appt_pages WHERE workspace_id=? AND user_id IS NULL", workspaceId);
    if (Number(have?.n) >= APPOINTMENT_LIMITS.teams) fail(400, "Mehr Team-Buchungsseiten passen nicht in einen Arbeitsbereich.");
    const id = newId();
    await run("INSERT INTO appt_pages(id,workspace_id,user_id,slug,title,created_at,updated_at) VALUES(?,?,NULL,?,?,?,?)", id, workspaceId, await freePageSlug(slugOf(name)), name, now, now);
    page = (await one<PageRow>("SELECT * FROM appt_pages WHERE id=?", id))!;
  }
  await savePage(user, page, b, now);
  if (b.people !== undefined) await run("UPDATE appt_pages SET people=? WHERE id=?", b.people ? 1 : 0, page.id);
  const team = await teamAppointments(user, page.id, now);
  return { id: team.id, ...team.page, url: `${team.base}${team.page.slug}` };
}
const deleteInput = z.object({ teamId: uuid });
// What is booked stays with whom it is with, as their own; what nobody has
// any more is only counted for the page and goes with it.
export async function deleteTeam(user: Identity, input: Parameters<typeof deleteInput.parse>[0]) {
  const page = await teamPage(user, deleteInput.parse(input).teamId, true);
  await transaction(async () => {
    await run("DELETE FROM appt_bookings WHERE team_id=? AND (state='held' OR host_id IS NULL)", page.id);
    await run("DELETE FROM appt_pages WHERE id=?", page.id);
  });
  await audit(user.id, "appointments.teamDelete", page.id, page.title);
  return { ok: true };
}

const NOT_A_MEMBER = "Das geht nur mit vollen Mitgliedern dieses Arbeitsbereichs.";
async function dropMember(pageId: string, userId: string) {
  await run("DELETE FROM appt_hosts WHERE user_id=? AND type_id IN (SELECT id FROM appt_types WHERE page_id=?)", userId, pageId);
  await run("UPDATE appt_members SET hosts=0,agreed_at=NULL WHERE page_id=? AND user_id=?", pageId, userId);
  await run("DELETE FROM appt_members WHERE page_id=? AND user_id=? AND hosts=0 AND manages=0", pageId, userId);
}
const memberInput = z.object({ teamId: uuid, userId: uuid, hosts: z.boolean().optional(), manages: z.boolean().optional() });
// hosts: asked to be booked through the page, or not any more; manages: may
// change it (owners decide that). Upcoming bookings stay with whom they are.
export async function setTeamMember(user: Identity, input: Parameters<typeof memberInput.parse>[0], now = Date.now()) {
  const b = memberInput.parse(input);
  const page = await teamPage(user, b.teamId, b.manages !== undefined);
  const row = await one<{ hosts: number; manages: number }>("SELECT hosts,manages FROM appt_members WHERE page_id=? AND user_id=?", page.id, b.userId);
  if ((b.hosts || b.manages) && !(await one(`SELECT 1 FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.id=? AND ${FULL}`, page.workspace_id, b.userId))) fail(400, NOT_A_MEMBER);
  if (b.hosts || b.manages) {
    const have = await one<{ n: number }>("SELECT COUNT(*) n FROM appt_members WHERE page_id=?", page.id);
    if (!row && Number(have?.n) >= APPOINTMENT_LIMITS.people) fail(400, "Mehr Mitglieder passen nicht auf eine Team-Buchungsseite.");
    await run("INSERT INTO appt_members(page_id,user_id,created_at) VALUES(?,?,?) ON CONFLICT DO NOTHING", page.id, b.userId, now);
  }
  if (b.manages !== undefined) await run("UPDATE appt_members SET manages=? WHERE page_id=? AND user_id=?", b.manages ? 1 : 0, page.id, b.userId);
  if (b.hosts && !row?.hosts) {
    const self = b.userId === user.id;
    await run("UPDATE appt_members SET hosts=1,agreed_at=? WHERE page_id=? AND user_id=?", self ? now : null, page.id, b.userId);
    if (!self) await tellPerson(b.userId, { subtype: "booking_team", body: `Team-Buchungsseite: ${page.title}`, link: "#settings/appointments", params: { team: page.title } });
  }
  if (b.hosts === false) await dropMember(page.id, b.userId);
  else await run("DELETE FROM appt_members WHERE page_id=? AND user_id=? AND hosts=0 AND manages=0", page.id, b.userId);
  await audit(user.id, "appointments.teamMember", page.id, [b.hosts === undefined ? "" : b.hosts ? "+host" : "-host", b.manages === undefined ? "" : b.manages ? "+manager" : "-manager"].filter(Boolean).join(" "));
  return { ok: true };
}
const answerInput = z.object({ teamId: uuid, agree: z.boolean() });
// The member's own yes, or leaving – for nobody else, not even an owner.
export async function answerTeam(user: Identity, input: Parameters<typeof answerInput.parse>[0], now = Date.now()) {
  const b = answerInput.parse(input);
  const row = await one<{ workspace_id: string }>("SELECT p.workspace_id FROM appt_members m JOIN appt_pages p ON p.id=m.page_id WHERE m.page_id=? AND m.user_id=? AND m.hosts=1", b.teamId, user.id);
  if (!row) return fail(404, "Diese Team-Buchungsseite gibt es nicht (mehr).");
  await requireOwn(user, row.workspace_id);
  if (b.agree) await run("UPDATE appt_members SET agreed_at=COALESCE(agreed_at,?) WHERE page_id=? AND user_id=?", now, b.teamId, user.id);
  else await dropMember(b.teamId, user.id);
  await audit(user.id, "appointments.teamAnswer", b.teamId, b.agree ? "yes" : "no");
  return { ok: true };
}

// ---- A type's hosts ----

export const hostsInput = z.array(z.object({ id: uuid, priority: z.number().int().min(0).max(2).default(1) })).max(APPOINTMENT_LIMITS.people);
export async function setTypeHosts(pageId: string, typeId: string, hosts: z.infer<typeof hostsInput> | undefined, fresh: boolean) {
  const members = (await all<{ user_id: string }>("SELECT user_id FROM appt_members WHERE page_id=? AND hosts=1", pageId)).map((m) => m.user_id);
  // A new type: with everybody, unless it says otherwise.
  const list = hosts ?? (fresh ? members.map((id) => ({ id, priority: 1 })) : null);
  if (!list) return;
  if (list.some((h) => !members.includes(h.id))) fail(400, "Eine Terminart geht nur mit Mitgliedern ihrer Team-Buchungsseite.");
  await run("DELETE FROM appt_hosts WHERE type_id=?", typeId);
  for (const h of new Map(list.map((h) => [h.id, h])).values()) await run("INSERT INTO appt_hosts(type_id,user_id,priority) VALUES(?,?,?)", typeId, h.id, h.priority);
}
export const teamTypeView = async (pageId: string, typeId: string) => (await typesOf((await one<PageRow>("SELECT * FROM appt_pages WHERE id=?", pageId))!)).find((t) => t.id === typeId)!;

// The person's data export.
export async function exportTeams(user: Identity, workspaceId: string) {
  return (await teamsOf(user, workspaceId)).teams.filter((t) => t.asked || t.agreed || t.manages).map(({ title, slug, asked, agreed, manages }) => ({ title, slug, asked, agreed, manages }));
}
