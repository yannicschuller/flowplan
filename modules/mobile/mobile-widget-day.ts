// Widgets of #1158 for the person's day (modules/mobile/mobile-widgets.ts loads this
// file when one of them is asked for):
//
//   chat        "Chat" – the conversations with unread messages that
//               notify, newest first (modules/chat/chat.ts unreadConversations)
//   call        "Nächster Call" – the next appointment within 7 days with a
//               join link of a known video service, or the next Flowplan
//               meeting with a call (modules/calls/meetings.ts)
//   onthisday   "An diesem Tag" – journal days and pages of 1, 2, 5 … years
//               ago, readable ones only
//   progress    "Fortschritt" – today's tasks done of planned, and the
//               streak of complete days
//
// The same rules as every widget: only what the person may read in the web
// app; nothing of end-to-end encrypted spaces or pages behind a journal PIN
// or protection; at most about 2 KB per answer.
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { all } from "@/modules/platform/db";
import { ct } from "@/modules/platform/content-locale";
import { pageRole } from "@/modules/workspaces/permissions";
import { encryptedSpace } from "@/modules/auth/e2ee-server";
import { pageShielded } from "@/modules/workspaces/page-locks";
import { pageExcerpts } from "@/modules/search/page-excerpts";
import { moduleOffIn } from "@/modules/feature-modules/workspace-modules";
import { tasksInWorkspaces } from "@/modules/tasks/doc-tasks";
import { eventDetails } from "./mobile-widget-kinds";
import { calendarSourceList, chosenSources, shift, sourceEvents, url, zonedDay, type Context, type WidgetEvent } from "./widget-data";
import { clip, untitled } from "./widget-page-access";
import { myRecordTasks } from "./widget-record-tasks";
import { workspaceIds } from "@/modules/document-model/readable-pages";
import type { WidgetConfig } from "./mobile-widget-schema";
import type { Page } from "@/modules/shared/types";

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

// ---- chat: unread conversations ----

export const CHAT_PREVIEW = 120;

export async function chatData(ctx: Context, config: WidgetConfig<"chat">) {
  const { unreadConversations } = await import("@/modules/chat/chat");
  const list = await unreadConversations(ctx.user, ctx.now);
  const title = (c: (typeof list)[number]) => {
    if (c.kind === "direct") return clip(c.members.join(", ") || ct("Notizen an mich", "Notes to self"), 60);
    if (c.general) return ct("Allgemein", "General");
    if (c.nameEncrypted) return ct("Verschlüsselter Kanal", "Encrypted channel");
    return clip(c.name || "", 60);
  };
  return {
    title: ct("Chat", "Chat"),
    unread: list.reduce((n, c) => n + c.count, 0),
    items: list.slice(0, config.max).map((c) => ({
      id: c.id,
      title: title(c),
      kind: c.kind,
      sender: c.sender ? clip(c.sender, 60) : null,
      // End-to-end encrypted: no line, only that there is something.
      preview: c.text ? clip(c.text, CHAT_PREVIEW) : null,
      ...(c.encrypted && { encrypted: true }),
      at: c.at,
      unread: c.count,
      url: `/#chat/${c.id}`,
    })),
    url: "/#chat",
  };
}

// ---- call: the next call ----

const CALL_DAYS = 7;
type Call = { title: string; start: number; end: number; joinUrl: string | null; url: string; kind: "meeting" | "event" };

// The person's Flowplan meetings with a call (the "scheduling" and "calls"
// features on) that are not over, within the window: those they organise or
// are invited to and did not decline – not every meeting they moderate.
async function meetingCalls(ctx: Context, until: number): Promise<{ calls: Call[]; rows: Set<string> }> {
  const { fullMember, listMeetings, meetingLink } = await import("@/modules/calls/meetings");
  const calls: Call[] = [];
  const rows = new Set<string>();
  for (const wid of await workspaceIds(ctx.user)) {
    if (!(await fullMember(ctx.user, wid)) || (await moduleOffIn("scheduling", wid)) || (await moduleOffIn("calls", wid))) continue;
    for (const r of await all<{ row_id: string }>("SELECT row_id FROM sched_meetings WHERE workspace_id=? AND row_id IS NOT NULL", wid)) rows.add(r.row_id);
    const { meetings } = await listMeetings(ctx.user, { workspaceId: wid, from: ctx.now - DAY, to: until }, ctx.now);
    for (const m of meetings)
      if (m.status === "scheduled" && m.response !== null && m.response !== "declined" && (m.end > ctx.now || m.callRunning))
        calls.push({ title: clip(m.title || untitled()), start: m.start, end: m.end, joinUrl: meetingLink(m.id), url: `/#meeting/${m.id}`, kind: "meeting" });
  }
  return { calls, rows };
}

export async function callData(ctx: Context, config: WidgetConfig<"call">) {
  const until = ctx.now + CALL_DAYS * DAY;
  const { calls, rows } = await meetingCalls(ctx, until);
  // Timed appointments of the chosen calendars (none: all), not over yet,
  // with a join link of a known service – the meeting's own record once.
  const days = Array.from({ length: CALL_DAYS + 1 }, (_, i) => shift(ctx.today, i));
  const events: WidgetEvent[] = [];
  for (const s of await chosenSources(ctx.user, config.sources ?? [])) events.push(...(await sourceEvents(ctx.user, s, days, ctx.zone, s.label)));
  const seen = new Set<string>();
  const candidates = events
    .filter((e) => e.timed && e.endMs! > ctx.now && e.startMs! < until && !rows.has(e.rowId))
    .filter((e) => {
      const key = `${e.rowId}@${e.startMs}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.startMs! - b.startMs!);
  // Only as many as can still come before the second meeting.
  const sorted = [...calls].sort((a, b) => a.start - b.start);
  const bound = sorted[1]?.start ?? Infinity;
  const joinable: Call[] = [];
  for (const e of candidates) {
    if (e.startMs! > bound || joinable.length >= 2) break;
    const join = (await eventDetails(ctx.user, e.pageId, e.rowId, true)).joinUrl;
    if (join) joinable.push({ title: e.title, start: e.startMs!, end: e.endMs!, joinUrl: join, url: e.url, kind: "event" });
  }
  const [next, after] = [...sorted, ...joinable].sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
  return {
    title: ct("Nächster Call", "Next call"),
    next: next ? { title: next.title, start: iso(next.start), end: iso(next.end), joinUrl: next.joinUrl, url: next.url, kind: next.kind } : null,
    after: after ? { title: after.title, start: iso(after.start) } : null,
  };
}

// ---- onthisday: journal days and pages of earlier years ----

const ON_THIS_DAY_MAX = 6;
const EXCERPT = 120;

// A page the person may read with its text: not in the trash, no synced
// block or template draft, not in an end-to-end encrypted space and not
// behind a journal PIN or a protection – locked or not, as the search shows
// no snippet for them.
async function readable(ctx: Context, page: Page) {
  if (page.deleted_at || page.synced || page.template_draft || page.archived_at) return false;
  if (!(await pageRole(ctx.user, page))) return false;
  if (await encryptedSpace(page.space_id)) return false;
  return !(await pageShielded(page.id));
}

export async function onThisDayData(ctx: Context, config: WidgetConfig<"onthisday">) {
  const today = Temporal.PlainDate.from(ctx.today);
  const years = [...new Set(config.years)].sort((a, b) => a - b);
  const dates = new Map(years.map((y) => [today.subtract({ years: y }).toString(), y]));
  const marks = [...dates.keys()].map(() => "?").join(",");
  const found: { yearsAgo: number; kind: "journal" | "page"; page: Page }[] = [];
  const workspaces = `SELECT workspace_id FROM members WHERE user_id=?`;
  if (config.include !== "pages")
    // Days of the person's journals (or day pages they wrote), as My tasks counts them.
    for (const p of await all<Page>(
      `SELECT p.* FROM pages p JOIN pages j ON j.id=p.parent_id AND j.kind='journal'
       WHERE p.journal_date IN (${marks}) AND p.deleted_at IS NULL AND p.workspace_id IN (${workspaces}) AND (j.created_by=? OR p.created_by=?)
       ORDER BY p.journal_date DESC LIMIT 50`,
      ...dates.keys(),
      ctx.user.id,
      ctx.user.id,
      ctx.user.id,
    ))
      found.push({ yearsAgo: dates.get(p.journal_date!)!, kind: "journal", page: p });
  if (config.include !== "journal")
    // Documents the person created that day (the day of created_at, UTC).
    for (const p of await all<Page>(
      `SELECT * FROM pages WHERE created_by=? AND kind='document' AND journal_date IS NULL AND deleted_at IS NULL
         AND substr(created_at,1,10) IN (${marks}) AND workspace_id IN (${workspaces}) ORDER BY created_at DESC LIMIT 50`,
      ctx.user.id,
      ...dates.keys(),
      ctx.user.id,
    )) {
      const yearsAgo = dates.get(String(p.created_at).slice(0, 10));
      if (yearsAgo) found.push({ yearsAgo, kind: "page", page: p });
    }
  const shown: typeof found = [];
  for (const f of found.sort((a, b) => a.yearsAgo - b.yearsAgo || Number(a.kind === "page") - Number(b.kind === "page"))) {
    if (shown.length >= ON_THIS_DAY_MAX) break;
    if (await readable(ctx, f.page)) shown.push(f);
  }
  const excerpts = await pageExcerpts(
    ctx.user,
    shown.map((f) => f.page.id),
  );
  return {
    title: ct("An diesem Tag", "On this day"),
    date: ctx.today.slice(5),
    items: shown.map((f) => ({
      yearsAgo: f.yearsAgo,
      kind: f.kind,
      title: clip(f.page.title || (f.kind === "journal" ? f.page.journal_date! : untitled())),
      excerpt: clip(excerpts[f.page.id] || "", EXCERPT),
      url: url(f.page.id),
    })),
  };
}

// ---- progress: today's tasks and the streak ----

// The days looked back for the streak and the best run.
export const PROGRESS_DAYS = 90;

// Planned on a day: the person's tasks due that day (as My tasks lists
// them: tasks from documents and records they stand in a person property
// of, open or done) and the document tasks done that day whatever their
// date. A day is complete when something was planned and all of it is done.
// The streak counts complete days back from today – from yesterday while
// today is not complete yet, as the journal's streak does; `best` is the
// longest run within the last PROGRESS_DAYS days. A task done on a later
// day counts for its due day as well (the done state is today's).
export async function progressData(ctx: Context) {
  const from = shift(ctx.today, -(PROGRESS_DAYS - 1));
  const fromMs = Temporal.PlainDate.from(from).toZonedDateTime({ timeZone: ctx.zone }).epochMilliseconds;
  const inWindow = (day: string | null | undefined) => !!day && day >= from && day <= ctx.today;
  const planned = new Map<string, Map<string, boolean>>();
  const add = (day: string, key: string, done: boolean) => {
    if (!inWindow(day)) return;
    if (!planned.has(day)) planned.set(day, new Map());
    planned.get(day)!.set(key, done);
  };
  for (const t of await tasksInWorkspaces(ctx.user, await workspaceIds(ctx.user), true, { doneSince: fromMs })) {
    const key = `doc:${t.pageId}:${t.rowId ?? ""}:${t.index}`;
    const due = t.due ? t.due.slice(0, 10) : null;
    if (due) add(due, key, t.checked);
    const doneAt = "doneAt" in t ? z.number().safeParse(t.doneAt).data : undefined;
    if (t.checked && doneAt) add(zonedDay(doneAt, ctx.zone), key, true);
  }
  for (const r of await myRecordTasks(ctx.user, inWindow, { done: true, zone: ctx.zone })) if (r.due) add(r.due, `row:${r.pageId}:${r.rowId}`, r.done);
  const count = (day: string) => {
    const tasks = [...(planned.get(day)?.values() ?? [])];
    return { planned: tasks.length, done: tasks.filter(Boolean).length };
  };
  const complete = (day: string) => {
    const c = count(day);
    return c.planned > 0 && c.done === c.planned;
  };
  let streak = 0;
  for (let d = complete(ctx.today) ? ctx.today : shift(ctx.today, -1); d >= from && complete(d); d = shift(d, -1)) streak++;
  let best = 0,
    run = 0;
  for (let d = from; d <= ctx.today; d = shift(d, 1)) {
    run = complete(d) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  const now = count(ctx.today);
  return { title: ct("Fortschritt", "Progress"), done: now.done, planned: now.planned, streak, best: Math.max(best, streak), url: "/#tasks" };
}

// ---- Option lists ----

export async function dayOptions(user: Context["user"], kind: "chat" | "call" | "onthisday" | "progress") {
  const t = (de: string, en: string) => ct(de, en);
  switch (kind) {
    case "chat":
      return { kind, max: 10 };
    case "call":
      return { kind, calendars: await calendarSourceList(user), days: CALL_DAYS };
    case "onthisday":
      return {
        kind,
        years: [1, 2, 3, 5, 10],
        include: [
          { id: "both", name: t("Journal und Seiten", "Journal and pages") },
          { id: "journal", name: t("Nur Journal", "Journal only") },
          { id: "pages", name: t("Nur Seiten", "Pages only") },
        ],
        max: ON_THIS_DAY_MAX,
      };
    case "progress":
      return { kind, days: PROGRESS_DAYS };
  }
}
