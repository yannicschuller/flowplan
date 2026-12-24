// Following bookings outside the booking pages (#1657): workflows
// ("trigger.booking.…", modules/workflows/nodes/triggers.ts) and webhooks
// ("booking.…", modules/notifications/webhooks.ts) hear when a booking is made, moved or
// cancelled. Not when somebody else of the team takes it over: for the
// visitor nothing changes, and the next event names who has it then.
//
// Who may follow a booking with a workflow: on somebody's own page only that
// person, on a team's page whoever manages it. Asked when the
// event is handled, not only when the workflow or webhook was set up. What is
// queued in the booking's transaction (./events.ts) names the booking and its
// times, never the visitor: their details are read when they are needed.
import { all, inSavepoint, one } from "@/modules/platform/db";
import { fullMember } from "@/modules/calls/meetings";
import { appUrl } from "@/modules/platform/app-url";
import { formatDate, type HookConfig, type Notice } from "@/modules/notifications/notification-templates";
import type { Identity } from "@/modules/shared/types";
import { emitBookingWebhook } from "@/modules/notifications/webhook-emit";
import type { BookingEvent } from "@/modules/notifications/webhook-events";
import { emitWorkflowEvent } from "@/modules/workflows/events";
import { moduleOffIn } from "@/modules/feature-modules/workspace-modules";
import { readConfig } from "./config";
import { PHONE_QUESTION } from "./shared";
import type { BookingChange } from "./events";
import { mayManage } from "./own";
import { answersOf, bookingById, hostsOf, identityOf, meetingAddress, type Booking, type PageRow, type TypeRow } from "./store";

export const FOLLOWED = ["made", "moved", "cancelled"] as const;
export type Followed = (typeof FOLLOWED)[number];
// `before`: when it was, for a moved one.
export type BookingTimes = { start: number; end: number; before?: { start: number; end: number } };

export async function mayFollow(who: Pick<Identity, "id">, b: Pick<Booking, "id" | "host_id" | "team_id" | "workspace_id">): Promise<boolean> {
  if (b.team_id) return await mayManage(who as Identity, b.team_id);
  return (await hostsOf(b)).includes(who.id) && !!(await fullMember(who as Identity, b.workspace_id));
}

// In the interface, and so in the API and for a webhook, a member also sees
// the team bookings they have themselves.
export async function maySee(who: Pick<Identity, "id">, b: Parameters<typeof mayFollow>[1]): Promise<boolean> {
  return ((await hostsOf(b)).includes(who.id) && !!(await fullMember(who as Identity, b.workspace_id))) || (await mayFollow(who, b));
}

// Inside the booking's transaction: an error here must not undo the booking.
export async function bookingFollowed(change: BookingChange) {
  const kind = change.kind;
  if (kind === "handed") return;
  try {
    await inSavepoint(async () => {
      const b = await one<{ workspace_id: string; team_id: string | null }>("SELECT workspace_id,team_id FROM appt_bookings WHERE id=?", change.bookingId);
      if (!b) return;
      const times: BookingTimes = { start: change.start, end: change.end, ...(change.before ? { before: change.before } : {}) };
      await emitBookingWebhook(b.workspace_id, WEBHOOK[kind], async (userId) => await webhookData(userId, change.bookingId, times), webhookNotice(WEBHOOK[kind]));
      await emitWorkflowEvent(`booking.${kind}`, { workspaceId: b.workspace_id, scopeId: b.team_id ?? "", payload: { bookingId: change.bookingId, typeId: change.typeId, times } });
    });
  } catch (error) {
    console.error("Following a booking failed", error);
  }
}

// ---- Workflows ----

// Whether a trigger of `runner` is for this booking: `team` "" is the
// runner's own page, else a team's; `types` empty: every type.
export async function triggerFits(config: Record<string, unknown>, payload: Record<string, unknown>, runner: Pick<Identity, "id"> | null): Promise<boolean> {
  const types = Array.isArray(config.types) ? config.types : [];
  if (!runner || (types.length && !types.includes(payload.typeId))) return false;
  const b = await bookingById(String(payload.bookingId ?? ""));
  return !!b && (b.team_id ?? "") === String(config.team || "") && (await mayFollow(runner, b));
}

const iso = (ms: number) => new Date(ms).toISOString();
// The answers by question; a question asked twice gets a number.
export function answersByQuestion(answers: { id: string; label: string; value: string }[]): Record<string, string> {
  const out = new Map<string, string>();
  for (const a of answers) {
    if (a.id === PHONE_QUESTION) continue;
    let name = a.label;
    for (let n = 2; out.has(name); n++) name = `${a.label} (${n})`;
    out.set(name, a.value);
  }
  return Object.fromEntries(out);
}
// The trigger's output; null for whoever may not follow the booking, and
// once the visitor's details are gone (modules/appointments/rounds.ts).
export async function bookingOutput(who: Pick<Identity, "id"> | null, bookingId: unknown, times: BookingTimes | undefined, kind: Followed): Promise<Record<string, unknown> | null> {
  const b = who && typeof bookingId === "string" ? await bookingById(bookingId) : null;
  if (!who || !b || !(await mayFollow(who, b))) return null;
  const at = times ?? { start: b.starts_at, end: b.ends_at };
  const answers = answersOf(b.visitor);
  const hosts: string[] = [];
  for (const id of await hostsOf(b)) hosts.push((await identityOf(id))?.name ?? "");
  return {
    booking: {
      id: b.id,
      type: b.type_name,
      start: iso(at.start),
      end: iso(at.end),
      previousStart: at.before ? iso(at.before.start) : null,
      previousEnd: at.before ? iso(at.before.end) : null,
      page: b.team_id ? ((await one<{ title: string }>("SELECT title FROM appt_pages WHERE id=?", b.team_id))?.title ?? "") : "",
      hosts: hosts.filter(Boolean),
      url: b.meeting_id ? meetingAddress(b.meeting_id) : null,
    },
    visitor: { name: b.visitor.name, email: b.visitor.email, phone: answers.find((a) => a.id === PHONE_QUESTION)?.value ?? "", timeZone: b.visitor.time_zone },
    answers: answersByQuestion(answers),
    ...(kind === "made" ? {} : { reason: b.visitor.reason }),
  };
}
// Of a real event only the booking and its times are kept for later test runs
// (workflows.last_events); the visitor is read again, with the rights of
// whoever tests.
export const timesOfOutput = (output: unknown): { id: string; times: BookingTimes } | null => {
  const b = (output as { booking?: { id?: unknown; start?: string; end?: string; previousStart?: string | null; previousEnd?: string | null } } | null)?.booking;
  if (typeof b?.id !== "string" || !b.start || !b.end) return null;
  return { id: b.id, times: { start: Date.parse(b.start), end: Date.parse(b.end), ...(b.previousStart && b.previousEnd ? { before: { start: Date.parse(b.previousStart), end: Date.parse(b.previousEnd) } } : {}) } };
};
export const keptOutput = (output: unknown) => {
  const b = (output as { booking?: Record<string, unknown> } | null)?.booking;
  return b ? { booking: { id: b.id, start: b.start, end: b.end, previousStart: b.previousStart, previousEnd: b.previousEnd } } : null;
};

// ---- Webhooks ----

const WEBHOOK = { made: "booking.created", moved: "booking.moved", cancelled: "booking.cancelled" } as const satisfies Record<Followed, BookingEvent>;
// A booking as its hosts see it in Flowplan, everything the visitor gave,
// and as who else manages the team page does: only the name (as in
// ./team.ts). Also what the API's tools answer (modules/mcp/mcp-appointments.ts).
export async function bookingFor(userId: string, b: Booking): Promise<Record<string, unknown> | null> {
  if (!(await maySee({ id: userId }, b))) return null;
  const ids = await hostsOf(b);
  const hosts = [];
  for (const id of ids) hosts.push({ id, name: (await identityOf(id))?.name ?? "" });
  const team = b.team_id ? await one<{ id: string; title: string }>("SELECT id,title FROM appt_pages WHERE id=?", b.team_id) : undefined;
  const answers = answersOf(b.visitor);
  return {
    bookingId: b.id,
    typeId: b.type_id,
    type: b.type_name,
    state: b.state,
    start: iso(b.starts_at),
    end: iso(b.ends_at),
    meetingId: b.meeting_id,
    team: team ? { id: team.id, name: team.title } : null,
    hosts,
    visitor: ids.includes(userId)
      ? { name: b.visitor.name, email: b.visitor.email, timeZone: b.visitor.time_zone, phone: answers.find((a) => a.id === PHONE_QUESTION)?.value ?? "", answers: answersByQuestion(answers), reason: b.visitor.reason }
      : { name: b.visitor.name },
  };
}
async function webhookData(userId: string, bookingId: string, times: BookingTimes) {
  const b = await bookingById(bookingId);
  const data = b && (await bookingFor(userId, b));
  return data ? { ...data, start: iso(times.start), end: iso(times.end), ...(times.before ? { previousStart: iso(times.before.start), previousEnd: iso(times.before.end) } : {}) } : null;
}
// In a chat many read it: the type, the name and when, nothing else.
const webhookNotice = (event: BookingEvent) => (data: Record<string, unknown>, config: HookConfig): Notice => ({
  event,
  title: `${data.type}: ${(data.visitor as { name: string }).name}`,
  page: (data.team as { name: string } | null)?.name ?? "",
  url: typeof data.meetingId === "string" ? meetingAddress(data.meetingId) : appUrl(),
  actor: "",
  at: new Date().toISOString(),
  changes: [],
  text: formatDate(String(data.start), config.timeZone),
});

// ---- What the workflow editor offers ----

export type FollowablePage = { id: string; name: string; types: { id: string; name: string; questions: string[] }[] };
// The person's own page ("") and the team pages they manage, with their
// types; nothing while the block is off.
export async function followablePages(user: Pick<Identity, "id">, workspaceId: string): Promise<FollowablePage[]> {
  if ((await moduleOffIn("appointments", workspaceId)) || !(await fullMember(user as Identity, workspaceId))) return [];
  const out: FollowablePage[] = [];
  for (const p of await all<PageRow>("SELECT * FROM appt_pages WHERE workspace_id=? AND (user_id=? OR user_id IS NULL) ORDER BY CASE WHEN user_id IS NULL THEN 1 ELSE 0 END,title,id", workspaceId, user.id)) {
    if (!p.user_id && !(await mayManage(user as Identity, p.id))) continue;
    const types = await all<TypeRow>("SELECT * FROM appt_types WHERE page_id=? ORDER BY position,created_at,id", p.id);
    out.push({ id: p.user_id ? "" : p.id, name: p.user_id ? "" : p.title, types: types.map((t) => ({ id: t.id, name: t.name, questions: readConfig(t.config).questions.map((q) => q.label) })) });
  }
  return out;
}
// What is wrong with a trigger's settings for the person it will run as.
export async function triggerProblem(config: Record<string, unknown>, runner: Pick<Identity, "id">, workspaceId: string): Promise<"unknown_booking_page" | "unknown_booking_type" | null> {
  const page = (await followablePages(runner, workspaceId)).find((p) => p.id === String(config.team || ""));
  const types = (config.types as string[] | undefined) ?? [];
  if (!page) return config.team || types.length ? "unknown_booking_page" : null;
  return types.every((id) => page.types.some((t) => t.id === id)) ? null : "unknown_booking_type";
}
