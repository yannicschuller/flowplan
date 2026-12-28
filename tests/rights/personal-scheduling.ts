// Scheduled meetings: seen by the organiser, the invited and whoever may
// edit the meeting's space (without one: the workspace); changed by the
// organiser and those editors. Guests of the workspace are not invited.
import { EDITORS, EVERYONE, type Area, type Case } from "./matrix";
import { as, made, editor, extend, owner, viewer, workspace, type Who } from "./world";
import type { JsonMembers } from "../../modules/shared/json-value";
const { id, one, run } = await import("../../modules/platform/db");
const { htmlState } = await import("../../modules/document-model/document-server");

await as(owner, { action: "workspace.modules", workspaceId: workspace, turnOn: ["scheduling", "calls", "guestlinks"] });
const FULL: readonly Who[] = ["owner", "editor", "viewer"];
const WHEN = { start: "2031-01-14T10:00", timeZone: "Europe/Berlin", duration: 30 };
const poll = ["2031-01-14T10:00", "2031-01-15T10:00"];
const plan = async (title: string, more: JsonMembers = {}) => await made(owner, { action: "scheduling.create", workspaceId: workspace, title, ...WHEN, ...more });
const guestOf = async (meeting: string) => {
  const gid = id();
  await run("INSERT INTO sched_guests(id,meeting_id,name,state,created_at,seen_at) VALUES(?,?,'Gast','waiting',?,?)", gid, meeting, Date.now(), Date.now());
  return gid;
};
const pageOf = async (meeting: string) => (await one<{ page_id: string }>("SELECT page_id FROM sched_meetings WHERE id=?", meeting))!.page_id;

// One in each space, with nobody else invited; its minutes hold a task.
await extend(async (c) => {
  const meeting = await plan(`${c.word} meeting`, { spaceId: c.space });
  const minutes = await pageOf(meeting);
  const html = `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>${c.word} task</p></li></ul>`;
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), minutes);
  return { meeting, minutes, visitor: await guestOf(meeting), vote: await plan(`${c.word} poll`, { spaceId: c.space, poll }) };
});
// In no space: the workspace's editors moderate; the viewer is invited.
const invited = await plan("Round", { members: [viewer.id] });
const votes = await plan("Round poll", { members: [viewer.id], poll });
const visitor = await guestOf(invited);
const slots = async (meeting: string) => (await one<{ id: string }>("SELECT id FROM sched_poll_slots WHERE meeting_id=? ORDER BY start_local", meeting))!.id;

// Whoever moderates, in a space and in the workspace: the viewer sees the
// second meeting but does not run it.
const moderated = (body: (meeting: string, guest: string) => JsonMembers): Case[] => [
  { name: "in a space", as: EDITORS, body: (c) => body(c.meeting, c.visitor) },
  { name: "with the viewer invited", as: EDITORS, body: () => body(invited, visitor) },
];

export const scheduling: Area = {
  "scheduling.create": [
    { as: FULL, body: () => ({ workspaceId: workspace, title: "Mine", ...WHEN, members: [editor.id] }) },
    { name: "in a space", as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space, title: "Ours", ...WHEN }) },
  ],
  "scheduling.update": moderated((meetingId) => ({ meetingId, title: "Moved", start: "2031-01-15T10:00" })),
  "scheduling.cancel": moderated((meetingId) => ({ meetingId })),
  "scheduling.guestLink": moderated((meetingId) => ({ meetingId, mode: "on" })),
  "scheduling.guest": [
    ...moderated((meetingId, guestId) => ({ meetingId, guestId, allow: true })),
    { name: "a guest of another meeting", as: [], body: (c) => ({ meetingId: invited, guestId: c.visitor, allow: true }) },
  ],
  "scheduling.decide": [
    { name: "in a space", as: EDITORS, body: async (c) => ({ meetingId: c.vote, slotId: await slots(c.vote) }) },
    { name: "with the viewer invited", as: EDITORS, body: async () => ({ meetingId: votes, slotId: await slots(votes) }) },
  ],
  // Only who was invited; whoever just sees the meeting answers nothing.
  "scheduling.respond": [
    { as: ["viewer"], body: () => ({ meetingId: invited, response: "accepted" }) },
    { name: "without an invitation", as: [], body: (c) => ({ meetingId: c.meeting, response: "accepted" }) },
  ],
  "scheduling.vote": [
    { as: ["viewer"], body: async () => ({ meetingId: votes, votes: { [await slots(votes)]: "yes" } }) },
    { name: "without an invitation", as: [], body: async (c) => ({ meetingId: c.vote, votes: { [await slots(c.vote)]: "yes" } }) },
  ],
  "scheduling.minutes": [
    { as: EDITORS, body: (c) => ({ meetingId: c.meeting }) },
    { name: "with the viewer invited", as: FULL, body: () => ({ meetingId: invited }) },
  ],
  "scheduling.actions": [
    { as: EDITORS, body: (c) => ({ meetingId: c.meeting, pageId: c.minutes, databaseId: c.db }) },
    { name: "a page that is not its minutes", as: [], body: (c) => ({ meetingId: invited, pageId: c.minutes, databaseId: c.db }) },
  ],
  "scheduling.freebusy": { as: EVERYONE, body: () => ({ off: true }) },
};
