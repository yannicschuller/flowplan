// Booking pages: everybody's own, nobody else's – not even for the owners of
// the workspace –, and those of a team for its managers and the owners.
// Members only. Pages go online with a mail server, so none does here, and
// no calendar is asked: nobody connected one.
import { EDITORS, EVERYONE, type Area, type Case } from "./matrix";
import { as, made, editor, extend, owner, version, viewer, workspace, type Who } from "./world";
import type { Identity } from "../../modules/shared/types";
import type { JsonMembers } from "../../modules/shared/json-value";
const { id, run } = await import("../../modules/platform/db");
const { database } = await import("../../modules/api/api");

await as(owner, { action: "workspace.modules", workspaceId: workspace, turnOn: ["scheduling", "appointments"] });
const FULL: readonly Who[] = ["owner", "editor", "viewer"];
const HOUR = 3600e3;

// A type, a link and an upcoming booking of the editor; the names tell
// nobody else anything. The owner of the workspace gets none of it.
const type = await made(editor, { action: "appointments.create", workspaceId: workspace, name: "Consultation" });
await run("UPDATE appt_pages SET enabled=1 WHERE user_id=?", editor.id);
// A database visitors can be entered in: with an e-mail property.
await extend(async (c) => {
  const visitors = await made(owner, { action: "page.create", workspaceId: workspace, spaceId: c.space, title: `${c.word} visitors`, kind: "database" });
  const fields = [{ id: "title", name: "Name", type: "text" }, { id: "email", name: "E-mail", type: "email" }];
  await as(owner, { action: "database.update", pageId: visitors, version: await version(visitors), fields, views: (await database(visitors)).views });
  return { visitors };
});
// Team pages. In the first the viewer manages and hosts, the editor
// only hosts; the second has the owner and the editor as hosts. The editor
// has not answered yet whether they join the third.
const team = async (title: string) => await made(owner, { action: "appointments.team", workspaceId: workspace, title });
const join = async (teamId: string, who: Identity, more: { hosts?: boolean; manages?: boolean }, agree = true) => {
  await as(owner, { action: "appointments.teamMember", teamId, userId: who.id, ...more });
  if (agree && more.hosts) await as(who, { action: "appointments.teamAnswer", teamId, agree: true });
};
const sales = await team("Sales");
await join(sales, viewer, { hosts: true, manages: true });
await join(sales, editor, { hosts: true });
const support = await team("Support");
await join(support, owner, { hosts: true });
await join(support, editor, { hosts: true });
const asked = await team("Asked");
await join(asked, editor, { hosts: true }, false);
const teamType = async (teamId: string) => await made(owner, { action: "appointments.create", workspaceId: workspace, teamId, name: "Talk" });
const salesType = await teamType(sales);
const supportType = await teamType(support);
await run("UPDATE appt_pages SET enabled=1 WHERE id=?", sales);
const link = await made(editor, { action: "appointments.link", typeId: type });
const salesLink = await made(owner, { action: "appointments.link", typeId: salesType });

let slot = 0;
async function booking(host: Identity, typeId: string, teamId: string | null = null, past = false) {
  const start = Math.ceil(Date.now() / HOUR) * HOUR + (past ? -48 : 24 * 30 + ++slot * 2) * HOUR;
  const meeting = await made(host, { action: "scheduling.create", workspaceId: workspace, title: "Talk", start: new Date(start).toISOString().slice(0, 16), timeZone: "UTC", duration: 30 });
  const bid = id();
  await run(
    "INSERT INTO appt_bookings(id,workspace_id,host_id,type_id,type_name,meeting_id,state,starts_at,ends_at,place,nonce,since,created_at,team_id) VALUES(?,?,?,?,'Talk',?,'confirmed',?,?,?,?,1,1,?)",
    bid, workspace, host.id, typeId, meeting, start, start + HOUR / 2, JSON.stringify({ kind: "text", value: "" }), id(), teamId,
  );
  await run("INSERT INTO appt_visitors(booking_id,name,email,time_zone,locale) VALUES(?,'SECRET visitor','visitor@example.test','UTC','en')", bid);
  return bid;
}
const upcoming = await booking(editor, type);
const over = await booking(editor, type, null, true);
const salesUpcoming = await booking(editor, salesType, sales);
const salesOver = await booking(editor, salesType, sales, true);
const supportUpcoming = await booking(editor, supportType, support);
// The booking's entry in the editor's calendar was deleted there.
const connection = id();
await run("INSERT INTO calendar_connections(id,user_id,provider,account,refresh_token,created_at) VALUES(?,?,'google','Account','-',1)", connection, editor.id);
await run("INSERT INTO appt_calendars(id,connection_id,calendar_id,name,created_at) VALUES(?,?,'main','Calendar',1)", id(), connection);
await run("INSERT INTO appt_events(id,booking_id,connection_id,calendar_id,ask,made,created_at) VALUES(?,?,?,'main','deleted',1,1)", id(), upcoming, connection);
await run("UPDATE appt_calendars SET busy=1 WHERE connection_id=?", connection);

const EDITORS_OWN: readonly Who[] = ["editor"];
const MANAGE: readonly Who[] = ["owner", "viewer"];
// One's own thing, and the same of a team page the viewer manages.
const both = (body: (which: "own" | "team") => JsonMembers): Case[] => [
  { name: "somebody else's", as: EDITORS_OWN, body: () => body("own") },
  { name: "a team's", as: MANAGE, body: () => body("team") },
];

export const appointments: Area = {
  "appointments.page": { as: FULL, body: () => ({ workspaceId: workspace, title: "Book me", intro: "Welcome" }) },
  "appointments.create": [
    { as: FULL, body: () => ({ workspaceId: workspace, name: "Mine" }) },
    { name: "with visitors as records", as: EDITORS, body: (c) => ({ workspaceId: workspace, name: "Mine", contact: { pageId: c.visitors } }), refusal: { status: 400, why: "The same answer as for a database without an e-mail property or none at all." } },
    { name: "for a team", as: MANAGE, body: () => ({ workspaceId: workspace, teamId: sales, name: "Ours" }) },
  ],
  "appointments.update": both((which) => ({ typeId: which === "own" ? type : salesType, name: "Changed" })),
  "appointments.delete": both((which) => ({ typeId: which === "own" ? type : salesType })),
  "appointments.link": both((which) => ({ typeId: which === "own" ? type : salesType, note: "For Ada" })),
  "appointments.linkDelete": both((which) => ({ linkId: which === "own" ? link : salesLink })),

  "appointments.calendars": [
    { as: EVERYONE, body: () => ({ busy: [], target: null }) },
    { name: "somebody else's calendar", as: EDITORS_OWN, body: () => ({ busy: [{ connection, calendar: "main" }] }) },
  ],
  "appointments.calendarAnswer": { name: "somebody else's booking", as: EDITORS_OWN, body: () => ({ bookingId: upcoming, answer: "keep" }) },
  // Whoever it was with knows who came.
  "appointments.noShow": [
    { name: "somebody else's booking", as: EDITORS_OWN, body: () => ({ bookingId: over, noShow: true }) },
    { name: "a team's booking", as: EDITORS_OWN, body: () => ({ bookingId: salesOver, noShow: true }) },
  ],
  "appointments.cancel": [
    { name: "somebody else's booking", as: EDITORS_OWN, body: () => ({ bookingId: upcoming }) },
    // It is a meeting as well: whoever manages the page without editing the
    // workspace sees the booking, but does not run the meeting.
    { name: "a team's booking", as: EDITORS, body: () => ({ bookingId: salesUpcoming }) },
    { name: "of a team one is not in", as: EDITORS, body: () => ({ bookingId: supportUpcoming }) },
  ],
  // Handed to a member of the team, by who has it or manages the page.
  "appointments.host": [
    { name: "a booking of no team", as: [], body: () => ({ bookingId: upcoming, to: owner.id }) },
    { name: "a team's booking", as: FULL, body: () => ({ bookingId: salesUpcoming, to: viewer.id }) },
    { name: "of a team one is not in", as: EDITORS, body: () => ({ bookingId: supportUpcoming, to: owner.id }) },
  ],

  "appointments.team": [
    { name: "a new one", as: ["owner"], body: () => ({ workspaceId: workspace, title: "New" }) },
    { name: "changed", as: MANAGE, body: () => ({ teamId: sales, title: "Sales and more" }) },
    { name: "one without a manager", as: ["owner"], body: () => ({ teamId: support, title: "Help" }) },
  ],
  "appointments.teamDelete": { as: ["owner"], body: () => ({ teamId: sales }) },
  "appointments.teamMember": [
    { name: "who hosts", as: MANAGE, body: () => ({ teamId: sales, userId: owner.id, hosts: true }) },
    { name: "who manages", as: ["owner"], body: () => ({ teamId: sales, userId: editor.id, manages: true }) },
  ],
  // Only who was asked answers for themselves.
  "appointments.teamAnswer": { as: EDITORS_OWN, body: () => ({ teamId: asked, agree: true }) },
};
