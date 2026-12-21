// GET /api/watch/snapshot (#1471, docs/specs/watch.md §4): everything the
// Apple Watch shows in one compact answer – today's and overdue tasks of
// "My tasks", the events of today and tomorrow with their join links, the
// running timer, the focus session, unread conversations and mentions, open
// approvals, the journal's question of the day and mood, pinned habits and
// quick actions. Built from what the widgets already read
// (lib/mobile-widgets.ts and its kinds), with the same permission checks:
// only what the person may see on the web. End-to-end encrypted spaces do
// not show on the watch, as in My tasks and the widgets: the server holds no
// plaintext of them (no document tasks, no records), and their chat is left
// out.
import { createHash } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { all, one } from "./db";
import { ct } from "./content-locale";
import { journalSettings } from "./journal-extras";
import { focusState, journalData, recentTimers, runningTimer, spaceInfo, tasksData, widgetContext, writerOf, clip, type Context } from "./mobile-widgets";
import { habitEntries, quickEntries } from "./watch-pins";
import type { WatchCaller } from "./watch-tokens";
import type { Identity } from "./types";

export const SNAPSHOT_VERSION = 1;
const MAX_TASKS = 30;
const MAX_EVENTS = 20;
const MAX_CONVERSATIONS = 8;
const MESSAGES_PER_CONVERSATION = 5;

// The journal's question of the day: one of these, by the day, the same on
// every device of the person (and for everyone, which is fine: a prompt).
export const JOURNAL_QUESTIONS: (() => string)[] = [
  () => ct("Wofür bist du heute dankbar?", "What are you grateful for today?"),
  () => ct("Was hat dich heute gefreut?", "What made you happy today?"),
  () => ct("Was hast du heute gelernt?", "What did you learn today?"),
  () => ct("Was war heute schwierig?", "What was hard today?"),
  () => ct("Worauf bist du heute stolz?", "What are you proud of today?"),
  () => ct("Was möchtest du morgen anders machen?", "What would you like to do differently tomorrow?"),
  () => ct("Wer hat dir heute geholfen?", "Who helped you today?"),
  () => ct("Was hat dir heute Energie gegeben?", "What gave you energy today?"),
  () => ct("Was hat dich heute überrascht?", "What surprised you today?"),
  () => ct("Was war der beste Moment des Tages?", "What was the best moment of the day?"),
  () => ct("Was beschäftigt dich gerade?", "What is on your mind right now?"),
  () => ct("Wofür hast du dir heute Zeit genommen?", "What did you make time for today?"),
  () => ct("Was willst du dir von heute merken?", "What do you want to remember from today?"),
  () => ct("Wie geht es dir gerade wirklich?", "How are you really doing right now?"),
];
export function journalQuestion(today: string) {
  const days = Temporal.PlainDate.from(today).since(Temporal.PlainDate.from("2026-01-01"), { largestUnit: "days" }).days;
  const index = ((days % JOURNAL_QUESTIONS.length) + JOURNAL_QUESTIONS.length) % JOURNAL_QUESTIONS.length;
  return { id: `q${index + 1}`, text: JOURNAL_QUESTIONS[index]() };
}
export const questionText = (questionId: string | undefined, today: string) => {
  const match = questionId?.match(/^q(\d{1,2})$/);
  const entry = match ? JOURNAL_QUESTIONS[Number(match[1]) - 1] : undefined;
  return entry ? entry() : journalQuestion(today).text;
};

const dayAfter = (day: string) => Temporal.PlainDate.from(day).add({ days: 1 }).toString();

// Task ids the actions take back (lib/watch-actions.ts parseTaskId).
export const taskId = (t: { source: "doc" | "row"; pageId: string; rowId: string | null; index?: number; key?: string }) =>
  t.source === "row" ? `r:${t.pageId}:${t.rowId}` : `d:${t.pageId}:${t.rowId || ""}:${t.index ?? 0}:${t.key || ""}`;

async function encryptedPages(pageIds: string[]) {
  const out = new Set<string>();
  const spaces = new Map<string, boolean>();
  for (const pageId of new Set(pageIds)) {
    const page = await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", pageId);
    if (!page) continue;
    if (!spaces.has(page.space_id)) spaces.set(page.space_id, !!(await spaceInfo(page.space_id))?.encrypted);
    if (spaces.get(page.space_id)) out.add(pageId);
  }
  return out;
}

async function tasksPart(ctx: Context) {
  const data = await tasksData(ctx, { source: "mine", filter: "open", max: 500, details: false });
  const items = data.items as (import("./mobile-widgets").WidgetTask)[];
  const group = (due: string | null) => (!due ? "none" : due.slice(0, 10) < ctx.today ? "overdue" : due.slice(0, 10) === ctx.today ? "today" : "upcoming");
  return {
    overdue: data.overdue,
    dueToday: items.filter((t) => t.due?.slice(0, 10) === ctx.today).length,
    open: data.total,
    items: items.slice(0, MAX_TASKS).map((t) => ({
      id: taskId(t),
      title: t.text,
      due: t.due,
      group: group(t.due),
      page: t.page,
      canEdit: t.canEdit,
      url: t.url,
    })),
  };
}

async function agendaPart(ctx: Context) {
  const { eventData } = await import("./mobile-widget-kinds");
  const tomorrow = dayAfter(ctx.today);
  const data = await eventData(ctx, { within: "48h", showJoin: true, max: MAX_EVENTS * 2 });
  return data.items
    .map((e) => {
      const starts = e.start.slice(0, 10);
      const day = starts <= ctx.today ? "today" : starts === tomorrow ? "tomorrow" : null;
      return day
        ? {
            id: e.id,
            title: e.title,
            start: e.start,
            end: e.end,
            allDay: e.allDay,
            day,
            ...("location" in e && e.location ? { location: e.location } : {}),
            ...("joinUrl" in e && e.joinUrl ? { joinUrl: e.joinUrl } : {}),
            calendar: e.calendarName,
            url: e.url,
          }
        : null;
    })
    .filter((e) => !!e)
    .slice(0, MAX_EVENTS);
}

async function chatPart(user: Identity, now: number) {
  const chat = await import("./chat");
  const { plainExcerpt } = await import("./issue-preview");
  const list = (await chat.unreadConversations(user, now)).filter((c) => !c.encrypted);
  const conversations = [];
  for (const c of list.slice(0, MAX_CONVERSATIONS)) {
    let messages: { id: string; author: string; text: string; at: number; mine: boolean }[] = [];
    let canReply = false;
    try {
      // Whether the person may write here (the identity itself only reads).
      const { channel, access } = await chat.requireChannel(writerOf(user), c.id);
      if (access.encrypted) continue;
      canReply = access.post && !channel.archived_at;
      const page = await chat.channelMessages(user, { channelId: c.id, limit: MESSAGES_PER_CONVERSATION });
      messages = page.messages
        .filter((m) => !m.deleted && !m.cipher && (m.text || m.webhook))
        .map((m) => ({
          id: m.id,
          author: clip(m.author?.name || m.importedAuthor || m.webhook?.name || "", 60),
          text: plainExcerpt(m.text || "", 300),
          at: m.createdAt,
          mine: m.author?.id === user.id,
        }));
    } catch {
      continue;
    }
    const title = c.kind === "direct" ? clip(c.members.join(", ") || ct("Notizen an mich", "Notes to self"), 60) : c.general ? ct("Allgemein", "General") : c.nameEncrypted ? ct("Verschlüsselter Kanal", "Encrypted channel") : clip(c.name || "", 60);
    conversations.push({ id: c.id, title, kind: c.kind, unread: c.count, at: c.at, canReply, messages });
  }
  return { unread: list.reduce((n, c) => n + c.count, 0), conversations };
}

async function mentionsPart(ctx: Context) {
  const { inboxData } = await import("./mobile-widget-kinds");
  const data = await inboxData(ctx, { filter: "mentions", max: 10 });
  const items = [];
  for (const item of data.items) {
    const n = await one<{ thread_id: string | null; kind: string | null; link: string | null; page_id: string | null }>("SELECT thread_id,kind,link,page_id FROM notifications WHERE id=? AND user_id=?", item.id, ctx.user.id);
    const secret = n?.page_id ? (await encryptedPages([n.page_id])).has(n.page_id) : false;
    const canReply = !!n && !secret && (!!n.thread_id || !!n.link?.startsWith("#chat/"));
    items.push({ id: item.id, title: item.title, ...(item.text ? { text: item.text } : {}), at: item.at, canReply, url: item.link });
  }
  return { unread: data.unread, items };
}

async function approvalsPart(user: Identity) {
  const { listApprovals } = await import("./workflows/actions");
  const { approvals } = await listApprovals(user, { mine: true });
  return approvals.slice(0, 10).map((a) => ({
    id: a.id,
    workflow: clip(a.title || "", 60),
    message: clip(a.message || "", 300),
    createdAt: a.createdAt,
    expiresAt: a.expiresAt,
    confirm: true,
  }));
}

async function journalPart(ctx: Context) {
  const { journal } = await journalData(ctx, {});
  if (!journal || journal.locked) return null;
  const encrypted = journal.encrypted === true;
  const trackers = encrypted ? [] : (await journalSettings(String(journal.id))).trackers;
  const mood = trackers.find((t) => t.kind === "mood");
  const values = (journal.trackers as { id: string; value: unknown }[] | undefined) || [];
  const value = mood ? values.find((t) => t.id === mood.id)?.value : null;
  return {
    id: journal.id,
    name: journal.name,
    ...(encrypted ? { encrypted: true } : {}),
    written: journal.written,
    streak: journal.streak,
    canWrite: !!journal.canWrite && !encrypted,
    mood: typeof value === "number" ? value : null,
    moodTracker: mood?.id ?? null,
    question: journalQuestion(ctx.today),
  };
}

// The parts are read one after another (SQLite has one connection); a part
// that fails leaves its default instead of failing the whole snapshot.
async function part<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (process.env.NODE_ENV !== "test") console.error("watch snapshot part failed", e);
    return fallback;
  }
}

export async function watchSnapshot(caller: WatchCaller, query: { today?: string | null; zone?: string | null }, now = Date.now()) {
  const today = query.today && /^\d{4}-\d{2}-\d{2}$/.test(query.today) ? query.today : undefined;
  const ctx = widgetContext(caller.user, today, query.zone || undefined, now);
  const user = caller.user;
  const body = {
    version: SNAPSHOT_VERSION,
    today: ctx.today,
    zone: ctx.zone,
    profile: { name: user.name, watchId: caller.watchId },
    tasks: await part(() => tasksPart(ctx), { overdue: 0, dueToday: 0, open: 0, items: [] as never[] }),
    agenda: await part(() => agendaPart(ctx), [] as never[]),
    timer: await part(() => runningTimer(user), null),
    recentTimers: await part(() => recentTimers(user, 5), [] as never[]),
    focus: await part(() => focusState(user, now), null),
    chat: await part(() => chatPart(user, now), { unread: 0, conversations: [] as never[] }),
    mentions: await part(() => mentionsPart(ctx), { unread: 0, items: [] as never[] }),
    approvals: await part(() => approvalsPart(user), [] as never[]),
    journal: await part(() => journalPart(ctx), null),
    habits: await part(() => habitEntries(user, ctx.today), [] as never[]),
    quick: await part(() => quickEntries(user), [] as never[]),
  };
  // The tag leaves out the moment and the focus clock's own ticking: the
  // same content gives the same tag.
  const etag = `"w${SNAPSHOT_VERSION}-${createHash("sha256").update(JSON.stringify(body)).digest("base64url").slice(0, 22)}"`;
  return { etag, body: { ...body, at: now } };
}

// Watches of the person, for the stale cleanup of the action log.
export async function sweepWatch(now = Date.now()) {
  const { run } = await import("./db");
  await run("DELETE FROM watch_action_log WHERE created_at<=?", now - 7 * 86_400_000);
  const old = await all<{ id: string }>("SELECT id FROM watch_audio WHERE created_at<=?", now - 86_400_000);
  const { watchAudioDir, watchAudioPath } = await import("./watch-actions");
  const { rmSync } = await import("node:fs");
  for (const a of old) {
    rmSync(watchAudioPath(a.id), { force: true });
    await run("DELETE FROM watch_audio WHERE id=?", a.id);
  }
  // Files without a row (a failed insert, an account removed meanwhile),
  // once they are older than a day.
  const { existsSync, readdirSync, statSync } = await import("node:fs");
  const dir = watchAudioDir();
  let orphans = 0;
  if (existsSync(dir))
    for (const name of readdirSync(dir)) {
      const path = watchAudioPath(name);
      try {
        if (statSync(path).mtimeMs > now - 86_400_000 || (await one("SELECT 1 FROM watch_audio WHERE id=?", name))) continue;
      } catch {
        continue;
      }
      rmSync(path, { force: true });
      orphans++;
    }
  return old.length + orphans;
}
