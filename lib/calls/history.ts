// Who was in a call and when (calls package), for two views:
//
//   Attendance   after a scheduled meeting's call (#953): every person with
//                when they joined and left and for how long – guests by the
//                name they entered – on the meeting's page, for its
//                organiser and who may edit it (lib/scheduling/meetings.ts
//                isModerator). Not for calls of pages or conversations.
//   Call log     calls of channels and direct conversations: who called,
//                when, how long, who took part – and for this person
//                whether they took part, declined or missed it. Only who
//                was in the call or was rung sees an entry, and only while
//                they may still read the conversation. A ring nobody
//                answered or declined is a missed call: a notification
//                ("Verpasster Anruf", the inbox's badge) leads to the
//                conversation.
//
// Kept from every change of a call (lib/calls/store.ts announce →
// lib/calls/call-features.ts): a stay per person opens when they appear
// and closes when they are gone. Rings come from the ring hook, a decline
// from lib/calls/store.ts declineRing. Entries are kept CALL_HISTORY_DAYS.
import { z } from "zod";
import { all, id as newId, one, run } from "../db";
import type { Identity } from "../types";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "../notification-fields";
import { notificationOn } from "../notification-kinds";
import { callRow, registerCallRingHook, type CallRow } from "./store";

export const CALL_HISTORY_DAYS = 180;
const DAY = 86_400_000;
const TRACKED = new Set(["meeting", "channel", "direct"]);

type Present = { id: string; name: string; guest: boolean; room?: boolean; joinedAt: number };
// Who is in the call now: accounts and guests.
async function present(callId: string): Promise<Present[]> {
  const members = await all<{ user_id: string; name: string; joined_at: number }>(
    "SELECT m.user_id,u.name,m.joined_at FROM call_members m JOIN users u ON u.id=m.user_id WHERE m.call_id=?",
    callId,
  );
  const { extraParticipants } = await import("./extras");
  // Somebody's own display is no attendee of its own (#1518).
  const guests = (await extraParticipants(callId).catch(() => [])).filter((g) => g.kind !== "display");
  return [
    ...members.map((m) => ({ id: m.user_id, name: m.name, guest: false, joinedAt: Number(m.joined_at) })),
    ...guests.map((g) => ({ id: g.id, name: g.name, guest: true, room: g.kind === "room", joinedAt: Number(g.joinedAt) })),
  ];
}

// The call's entry, made when first needed (older entries go then).
async function ensureEntry(row: Pick<CallRow, "id" | "workspace_id" | "context_kind" | "context_id" | "started_by" | "started_at">, now: number) {
  if (await one("SELECT 1 x FROM call_history WHERE call_id=?", row.id)) return;
  await run("DELETE FROM call_history WHERE started_at<?", now - CALL_HISTORY_DAYS * DAY);
  await run(
    "INSERT INTO call_history(call_id,workspace_id,context_kind,context_id,started_by,started_at,ended_at) VALUES(?,?,?,?,?,?,NULL) ON CONFLICT(call_id) DO NOTHING",
    row.id,
    row.workspace_id,
    row.context_kind,
    row.context_id,
    row.started_by,
    row.started_at,
  );
}

// Stays opened for who came, closed for who went; at the end everything
// closes and the rings nobody answered become missed calls.
export async function noteCallChange(row: CallRow, ended: boolean, now = Date.now()) {
  if (!TRACKED.has(row.context_kind)) return;
  const people = ended ? [] : await present(row.id);
  if (!ended && !people.length) return;
  await ensureEntry(row, now);
  const open = await all<{ id: string; person_id: string }>("SELECT id,person_id FROM call_attendance WHERE call_id=? AND left_at IS NULL", row.id);
  const here = new Set(people.map((p) => p.id));
  const known = new Set(open.map((o) => o.person_id));
  for (const o of open) if (!here.has(o.person_id)) await run("UPDATE call_attendance SET left_at=? WHERE id=?", now, o.id);
  for (const p of people) {
    if (known.has(p.id)) continue;
    // Back again: from now (their stay before is closed); else from when they joined.
    const before = await one<{ left_at: number | null }>("SELECT MAX(left_at) left_at FROM call_attendance WHERE call_id=? AND person_id=?", row.id, p.id);
    // A guest's own time is when they knocked: from when they appear.
    const from = p.guest ? now : Math.min(now, Math.max(p.joinedAt || now, Number(before?.left_at) || 0, row.started_at));
    await run(
      "INSERT INTO call_attendance(id,call_id,person_id,guest,name,joined_at,left_at) VALUES(?,?,?,?,?,?,NULL)",
      newId(),
      row.id,
      p.id,
      // 2: a meeting room (#1475).
      p.room ? 2 : p.guest ? 1 : 0,
      p.name.slice(0, 200),
      from,
    );
  }
  if (ended) {
    await run("UPDATE call_history SET ended_at=? WHERE call_id=? AND ended_at IS NULL", now, row.id);
    await notifyMissed(row);
  }
}

// ---- Rings ----

registerCallRingHook("history", async (ring) => {
  if (ring.context.kind !== "channel" && ring.context.kind !== "direct") return;
  const row = await callRow(ring.callId);
  if (!row) return;
  const now = Date.now();
  await ensureEntry(row, now);
  for (const person of ring.to)
    await run(
      "INSERT INTO call_history_rings(call_id,user_id,by_id,at,declined,notified) VALUES(?,?,?,?,0,0) ON CONFLICT(call_id,user_id) DO UPDATE SET by_id=excluded.by_id,at=excluded.at,declined=0",
      ring.callId,
      person,
      ring.by.id,
      now,
    );
});
// Declined (lib/calls/store.ts declineRing): no missed call.
export async function noteDeclined(callId: string, userId: string) {
  await run("UPDATE call_history_rings SET declined=1 WHERE call_id=? AND user_id=?", callId, userId);
}

async function notifyMissed(row: CallRow) {
  const missed = await all<{ user_id: string; by_id: string | null; by_name: string | null }>(
    `SELECT r.user_id,r.by_id,u.name by_name FROM call_history_rings r LEFT JOIN users u ON u.id=r.by_id
     WHERE r.call_id=? AND r.declined=0 AND r.notified=0 AND NOT EXISTS (SELECT 1 FROM call_attendance a WHERE a.call_id=r.call_id AND a.person_id=r.user_id)`,
    row.id,
  );
  for (const m of missed) {
    await run("UPDATE call_history_rings SET notified=1 WHERE call_id=? AND user_id=?", row.id, m.user_id);
    const reach = await one<{ inbox: number | string; push: number | string }>(
      `SELECT CASE WHEN ${notificationOn("inbox", "?", "'chat'")} THEN 1 ELSE 0 END inbox,CASE WHEN ${notificationOn("push", "?", "'chat'")} THEN 1 ELSE 0 END push`,
      m.user_id,
      m.user_id,
    );
    const inbox = !!Number(reach?.inbox);
    if (!inbox && !Number(reach?.push)) continue;
    const name = (m.by_name ?? "").slice(0, 200);
    // Like the chat's messages: pushed, and in the inbox when the person
    // wants chat there (the call log's badge shows it either way).
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,kind,link,push_only,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'chat',?,?,${NOTIFICATION_FIELD_VALUES})`,
      newId(),
      m.user_id,
      name ? `Verpasster Anruf von ${name}` : "Verpasster Anruf",
      `#chat/${row.context_id}`,
      inbox ? null : 1,
      ...notificationFields({ actorId: m.by_id, subtype: "call_missed", params: { actor: name } }),
    );
  }
}

// ---- The views ----

export type StayView = { name: string; guest: boolean; room?: boolean; joinedAt: number; leftAt: number | null; seconds: number };
// A person's stays in one call as one line: first join, last leave, the
// time they were in it (pure, tests).
export function summarise(stays: { person_id: string; name: string; guest: number; joined_at: number; left_at: number | null }[], now = Date.now()): StayView[] {
  const by = new Map<string, StayView>();
  for (const s of stays) {
    const end = s.left_at ?? now;
    const seconds = Math.max(0, Math.round((end - s.joined_at) / 1000));
    const had = by.get(s.person_id);
    if (!had) by.set(s.person_id, { name: s.name, guest: !!s.guest, ...(Number(s.guest) === 2 ? { room: true } : {}), joinedAt: Number(s.joined_at), leftAt: s.left_at === null ? null : Number(s.left_at), seconds });
    else {
      had.joinedAt = Math.min(had.joinedAt, Number(s.joined_at));
      had.leftAt = had.leftAt === null || s.left_at === null ? null : Math.max(had.leftAt, Number(s.left_at));
      had.seconds += seconds;
    }
  }
  return [...by.values()].sort((a, b) => a.joinedAt - b.joinedAt || a.name.localeCompare(b.name));
}
async function staysOf(callId: string) {
  return await all<{ person_id: string; name: string; guest: number; joined_at: number; left_at: number | null }>(
    "SELECT person_id,name,guest,joined_at,left_at FROM call_attendance WHERE call_id=? ORDER BY joined_at",
    callId,
  );
}

export type AttendanceView = { callId: string; startedAt: number; endedAt: number | null; people: StayView[] };
// The attendance of a meeting's calls, newest first: its organiser and who
// may edit it only.
export async function meetingAttendance(user: Identity, meetingId: unknown, now = Date.now()): Promise<AttendanceView[]> {
  const { requireMeeting } = await import("../scheduling/meetings");
  const { m } = await requireMeeting(user, z.uuid().parse(meetingId), true);
  const calls = await all<{ call_id: string; started_at: number; ended_at: number | null }>(
    "SELECT call_id,started_at,ended_at FROM call_history WHERE context_kind='meeting' AND context_id=? ORDER BY started_at DESC LIMIT 20",
    m.id,
  );
  const out: AttendanceView[] = [];
  for (const c of calls) out.push({ callId: c.call_id, startedAt: Number(c.started_at), endedAt: c.ended_at === null ? null : Number(c.ended_at), people: summarise(await staysOf(c.call_id), now) });
  return out;
}

export type CallLogEntry = {
  callId: string;
  channelId: string;
  kind: "channel" | "direct";
  title: string;
  startedAt: number;
  endedAt: number | null;
  by: string | null;
  // This person: started it, took part, declined, missed it.
  mine: "outgoing" | "joined" | "declined" | "missed";
  people: { name: string; guest: boolean; room?: boolean; seconds: number }[];
};
export const callLogInput = z.object({ workspaceId: z.uuid(), channelId: z.uuid().optional() });
// The calls of conversations this person was in or was rung for, newest first.
export async function callLog(user: Identity, input: unknown, now = Date.now()): Promise<{ entries: CallLogEntry[]; missed: number }> {
  const b = callLogInput.parse(input);
  const rows = await all<{ call_id: string; context_kind: "channel" | "direct"; context_id: string; started_by: string | null; started_at: number; ended_at: number | null; by_name: string | null }>(
    `SELECT h.call_id,h.context_kind,h.context_id,h.started_by,h.started_at,h.ended_at,u.name by_name FROM call_history h LEFT JOIN users u ON u.id=h.started_by
     WHERE h.workspace_id=? AND h.context_kind IN ('channel','direct')${b.channelId ? " AND h.context_id=?" : ""}
       AND (h.started_by=? OR EXISTS (SELECT 1 FROM call_attendance a WHERE a.call_id=h.call_id AND a.person_id=?) OR EXISTS (SELECT 1 FROM call_history_rings r WHERE r.call_id=h.call_id AND r.user_id=?))
     ORDER BY h.started_at DESC LIMIT 100`,
    b.workspaceId,
    ...(b.channelId ? [b.channelId] : []),
    user.id,
    user.id,
    user.id,
  );
  const { readableChats } = await import("../chat");
  const readable = new Set(await readableChats(user, b.workspaceId, [...new Set(rows.map((r) => r.context_id))]));
  const titles = new Map<string, string>();
  const entries: CallLogEntry[] = [];
  let missed = 0;
  for (const r of rows) {
    if (!readable.has(r.context_id)) continue;
    if (!titles.has(r.context_id)) titles.set(r.context_id, await conversationTitle(r.context_id, user.id));
    const stays = await staysOf(r.call_id);
    const ring = await one<{ declined: number }>("SELECT declined FROM call_history_rings WHERE call_id=? AND user_id=?", r.call_id, user.id);
    const mine: CallLogEntry["mine"] =
      r.started_by === user.id ? "outgoing" : stays.some((s) => s.person_id === user.id) ? "joined" : ring?.declined ? "declined" : "missed";
    if (mine === "missed" && r.ended_at !== null) missed++;
    entries.push({
      callId: r.call_id,
      channelId: r.context_id,
      kind: r.context_kind,
      title: titles.get(r.context_id) ?? "",
      startedAt: Number(r.started_at),
      endedAt: r.ended_at === null ? null : Number(r.ended_at),
      by: r.by_name?.slice(0, 200) ?? null,
      mine,
      people: summarise(stays, now).map((p) => ({ name: p.name, guest: p.guest, ...(p.room ? { room: true } : {}), seconds: p.seconds })),
    });
  }
  return { entries, missed };
}
// A channel's name (none when encrypted), or the other people of a direct conversation.
export async function conversationTitle(channelId: string, self: string) {
  const c = await one<{ kind: string; name: string | null; name_cipher: string | null; general: number }>("SELECT kind,name,name_cipher,general FROM chat_channels WHERE id=?", channelId);
  if (!c) return "";
  if (c.kind !== "direct") return c.name_cipher ? "" : c.general ? "Allgemein" : `#${c.name ?? ""}`;
  const others = await all<{ name: string }>("SELECT u.name FROM chat_members m JOIN users u ON u.id=m.user_id WHERE m.channel_id=? AND m.user_id<>? ORDER BY u.name LIMIT 5", channelId, self);
  return others.map((o) => o.name).join(", ");
}
