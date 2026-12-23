// Who was in a call and when (calls package), for two views:
//
//   Attendance   after a scheduled meeting's call (#953): every person with
//                when they joined and left and for how long – guests by the
//                name they entered – on the meeting's page, for its
//                organiser and who may edit it (modules/calls/meetings.ts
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
// Kept from every change of a call (modules/calls/store.ts announce →
// modules/calls/call-features.ts): a stay per person opens when they appear
// and closes when they are gone. Rings come from the ring hook, a decline
// from modules/calls/store.ts declineRing. Entries are kept CALL_HISTORY_DAYS.
import { z } from "zod";
import { and, asc, desc, eq, exists, inArray, isNull, lt, ne, notExists, or, sql } from "drizzle-orm";
import { id as newId, one, run } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { callAttendanceTable } from "@/modules/platform/db-schema/call-attendance";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { chatMembersTable } from "@/modules/platform/db-schema/chat-members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { callHistoryTable } from "./db-schema/call-history";
import { callHistoryRingsTable } from "./db-schema/call-history-rings";
import type { Identity } from "@/modules/shared/types";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { notificationOn } from "@/modules/platform/notification-kinds";
import { callRow } from "./call-row";
// The live nudge of a new notification (flowplanNotificationHook) is registered there; notifyMissed inserts one.
import "@/modules/workspaces/workspace-live";
import { registerCallRingHook } from "./ring-hooks";
import type { CallRow } from "@/modules/calls/call-row-types";
import { registeredCallConversation } from "./call-context-registry";

export const CALL_HISTORY_DAYS = 180;
const DAY = 86_400_000;
const TRACKED = new Set(["meeting", "channel", "direct"]);

type Present = { id: string; name: string; guest: boolean; room?: boolean; joinedAt: number };
// Who is in the call now: accounts and guests.
async function present(callId: string): Promise<Present[]> {
  const members = await orm
    .select({ user_id: callMembersTable.user_id, name: usersTable.name, joined_at: callMembersTable.joined_at })
    .from(callMembersTable)
    .innerJoin(usersTable, eq(usersTable.id, callMembersTable.user_id))
    .where(eq(callMembersTable.call_id, callId));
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
  if ((await orm.select({ x: sql`1` }).from(callHistoryTable).where(eq(callHistoryTable.call_id, row.id)).limit(1))[0]) return;
  await orm.delete(callHistoryTable).where(lt(callHistoryTable.started_at, now - CALL_HISTORY_DAYS * DAY));
  await orm
    .insert(callHistoryTable)
    .values({
      call_id: row.id,
      workspace_id: row.workspace_id,
      context_kind: row.context_kind,
      context_id: row.context_id,
      started_by: row.started_by,
      started_at: row.started_at,
      ended_at: null,
    })
    .onConflictDoNothing({ target: callHistoryTable.call_id });
}

// Stays opened for who came, closed for who went; at the end everything
// closes and the rings nobody answered become missed calls.
export async function noteCallChange(row: CallRow, ended: boolean, now = Date.now()) {
  if (!TRACKED.has(row.context_kind)) return;
  const people = ended ? [] : await present(row.id);
  if (!ended && !people.length) return;
  await ensureEntry(row, now);
  const open = await orm
    .select({ id: callAttendanceTable.id, person_id: callAttendanceTable.person_id })
    .from(callAttendanceTable)
    .where(and(eq(callAttendanceTable.call_id, row.id), isNull(callAttendanceTable.left_at)));
  const here = new Set(people.map((p) => p.id));
  const known = new Set(open.map((o) => o.person_id));
  for (const o of open) if (!here.has(o.person_id)) await orm.update(callAttendanceTable).set({ left_at: now }).where(eq(callAttendanceTable.id, o.id));
  for (const p of people) {
    if (known.has(p.id)) continue;
    // Back again: from now (their stay before is closed); else from when they joined.
    const [before] = await orm
      .select({ left_at: sql<number | null>`max(${callAttendanceTable.left_at})` })
      .from(callAttendanceTable)
      .where(and(eq(callAttendanceTable.call_id, row.id), eq(callAttendanceTable.person_id, p.id)));
    // A guest's own time is when they knocked: from when they appear.
    const from = p.guest ? now : Math.min(now, Math.max(p.joinedAt || now, Number(before?.left_at) || 0, row.started_at));
    await orm.insert(callAttendanceTable).values({
      id: newId(),
      call_id: row.id,
      person_id: p.id,
      // 2: a meeting room (#1475).
      guest: p.room ? 2 : p.guest ? 1 : 0,
      name: p.name.slice(0, 200),
      joined_at: from,
      left_at: null,
    });
  }
  if (ended) {
    await orm
      .update(callHistoryTable)
      .set({ ended_at: now })
      .where(and(eq(callHistoryTable.call_id, row.id), isNull(callHistoryTable.ended_at)));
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
    await orm
      .insert(callHistoryRingsTable)
      .values({ call_id: ring.callId, user_id: person, by_id: ring.by.id, at: now, declined: 0, notified: 0 })
      .onConflictDoUpdate({
        target: [callHistoryRingsTable.call_id, callHistoryRingsTable.user_id],
        set: { by_id: sql`excluded.by_id`, at: sql`excluded.at`, declined: 0 },
      });
});
// Declined (modules/calls/store.ts declineRing): no missed call.
export async function noteDeclined(callId: string, userId: string) {
  await orm
    .update(callHistoryRingsTable)
    .set({ declined: 1 })
    .where(and(eq(callHistoryRingsTable.call_id, callId), eq(callHistoryRingsTable.user_id, userId)));
}

async function notifyMissed(row: CallRow) {
  const missed = await orm
    .select({ user_id: callHistoryRingsTable.user_id, by_id: callHistoryRingsTable.by_id, by_name: usersTable.name })
    .from(callHistoryRingsTable)
    .leftJoin(usersTable, eq(usersTable.id, callHistoryRingsTable.by_id))
    .where(
      and(
        eq(callHistoryRingsTable.call_id, row.id),
        eq(callHistoryRingsTable.declined, 0),
        eq(callHistoryRingsTable.notified, 0),
        notExists(
          orm
            .select({ x: sql`1` })
            .from(callAttendanceTable)
            .where(and(eq(callAttendanceTable.call_id, callHistoryRingsTable.call_id), eq(callAttendanceTable.person_id, callHistoryRingsTable.user_id))),
        ),
      ),
    );
  for (const m of missed) {
    await orm
      .update(callHistoryRingsTable)
      .set({ notified: 1 })
      .where(and(eq(callHistoryRingsTable.call_id, row.id), eq(callHistoryRingsTable.user_id, m.user_id)));
    // Raw: notificationOn() builds SQL text with ? placeholders.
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
    // Raw: the notification fields are column and placeholder lists (notification-fields.ts).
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
  return await orm
    .select({
      person_id: callAttendanceTable.person_id,
      name: callAttendanceTable.name,
      guest: callAttendanceTable.guest,
      joined_at: callAttendanceTable.joined_at,
      left_at: callAttendanceTable.left_at,
    })
    .from(callAttendanceTable)
    .where(eq(callAttendanceTable.call_id, callId))
    .orderBy(asc(callAttendanceTable.joined_at));
}

export type AttendanceView = { callId: string; startedAt: number; endedAt: number | null; people: StayView[] };
// The attendance of a meeting's calls, newest first: its organiser and who
// may edit it only.
export async function meetingAttendance(user: Identity, meetingId: string | null, now = Date.now()): Promise<AttendanceView[]> {
  const { requireMeeting } = await import("./meeting-read");
  const { m } = await requireMeeting(user, z.uuid().parse(meetingId), true);
  const calls = await orm
    .select({ call_id: callHistoryTable.call_id, started_at: callHistoryTable.started_at, ended_at: callHistoryTable.ended_at })
    .from(callHistoryTable)
    .where(and(eq(callHistoryTable.context_kind, "meeting"), eq(callHistoryTable.context_id, m.id)))
    .orderBy(desc(callHistoryTable.started_at))
    .limit(20);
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
export async function callLog(user: Identity, input: { workspaceId: string | null; channelId?: string | null }, now = Date.now()): Promise<{ entries: CallLogEntry[]; missed: number }> {
  const b = callLogInput.parse(input);
  const h = callHistoryTable;
  const rows = await orm
    .select({
      call_id: h.call_id,
      context_kind: sql<"channel" | "direct">`${h.context_kind}`,
      context_id: h.context_id,
      started_by: h.started_by,
      started_at: h.started_at,
      ended_at: h.ended_at,
      by_name: usersTable.name,
    })
    .from(h)
    .leftJoin(usersTable, eq(usersTable.id, h.started_by))
    .where(
      and(
        eq(h.workspace_id, b.workspaceId),
        inArray(h.context_kind, ["channel", "direct"]),
        b.channelId ? eq(h.context_id, b.channelId) : undefined,
        or(
          eq(h.started_by, user.id),
          exists(orm.select({ x: sql`1` }).from(callAttendanceTable).where(and(eq(callAttendanceTable.call_id, h.call_id), eq(callAttendanceTable.person_id, user.id)))),
          exists(orm.select({ x: sql`1` }).from(callHistoryRingsTable).where(and(eq(callHistoryRingsTable.call_id, h.call_id), eq(callHistoryRingsTable.user_id, user.id)))),
        ),
      ),
    )
    .orderBy(desc(h.started_at))
    .limit(100);
  const readable = new Set(await registeredCallConversation().readable(user, b.workspaceId, [...new Set(rows.map((r) => r.context_id))]));
  const titles = new Map<string, string>();
  const entries: CallLogEntry[] = [];
  let missed = 0;
  for (const r of rows) {
    if (!readable.has(r.context_id)) continue;
    if (!titles.has(r.context_id)) titles.set(r.context_id, await conversationTitle(r.context_id, user.id));
    const stays = await staysOf(r.call_id);
    const [ring] = await orm
      .select({ declined: callHistoryRingsTable.declined })
      .from(callHistoryRingsTable)
      .where(and(eq(callHistoryRingsTable.call_id, r.call_id), eq(callHistoryRingsTable.user_id, user.id)))
      .limit(1);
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
  const [c] = await orm
    .select({ kind: chatChannelsTable.kind, name: chatChannelsTable.name, name_cipher: chatChannelsTable.name_cipher, general: chatChannelsTable.general })
    .from(chatChannelsTable)
    .where(eq(chatChannelsTable.id, channelId))
    .limit(1);
  if (!c) return "";
  if (c.kind !== "direct") return c.name_cipher ? "" : c.general ? "Allgemein" : `#${c.name ?? ""}`;
  const others = await orm
    .select({ name: usersTable.name })
    .from(chatMembersTable)
    .innerJoin(usersTable, eq(usersTable.id, chatMembersTable.user_id))
    .where(and(eq(chatMembersTable.channel_id, channelId), ne(chatMembersTable.user_id, self)))
    .orderBy(asc(usersTable.name))
    .limit(5);
  return others.map((o) => o.name).join(", ");
}
