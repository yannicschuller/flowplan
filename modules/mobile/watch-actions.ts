// POST /api/watch/actions (#1471, docs/specs/watch.md §5): what the Apple
// Watch does, as a batch the watch's offline queue sends when it is online
// again. Every action goes through what the web app, the widgets and the
// notification buttons already do (command(), modules/mobile/mobile-widget-actions.ts,
// modules/notifications/notification-actions.ts), with the person's own rights – never more.
//
// Idempotent per person and client id (watch_action_log): a retry – the
// watch's queue, the phone bridge relaying the same action – answers the
// stored result with `replayed: true` and changes nothing. The id is
// reserved before the action runs, so two copies racing each other act
// once; a failing action gives its id back, so it can be retried.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { all, id, one, run } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { registeredCommandRunner, type CommandRunner } from "@/modules/platform/command-runner";
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { escaped } from "@/modules/document-model/document-server";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { taskKey } from "@/modules/tasks/doc-tasks";
import { widgetAction } from "./mobile-widget-actions";
import { journalData, writerOf, widgetContext } from "./mobile-widgets";
import { requireRow } from "@/modules/record-access/require-row";
import { sanitizeFileName, verifiedMime } from "@/modules/files/upload-safety";
import { requireHabitPin, requireQuickTarget } from "./watch-pins";
import { watchAudioDir, watchAudioPath } from "./watch-audio";
import { questionText } from "./watch-snapshot";
import { isWidgetNumber } from "./widget-data";
import type { WatchCaller } from "./watch-tokens";
import { parsedJson, type JsonMembers, type JsonValue } from "@/modules/shared/json-value";
import type { Identity, Row } from "@/modules/shared/types";

// command() of modules/api/api.ts, which this module must not import.
const command: CommandRunner = (user, body) => registeredCommandRunner()(user, body);

export const MAX_WATCH_ACTIONS = 25;
export const ACTION_LOG_DAYS = 7;
// A reservation left behind by a request that never finished (its process
// ended) is taken over after this long.
const STALE_RESERVATION_MS = 2 * 60_000;
export const MAX_WATCH_AUDIO = 25 * 1024 * 1024;

const uuid = z.uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const clientId = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/);
const text = (max: number) => z.string().trim().min(1).max(max);

export const watchActionSchemas = {
  "task.done": z.object({ task: z.string().min(3).max(200), done: z.boolean().default(true) }),
  "task.postpone": z.object({ task: z.string().min(3).max(200), until: z.union([z.enum(["tomorrow", "nextWeek"]), day]) }),
  capture: z.object({
    text: z.string().trim().max(2000).default(""),
    target: z.enum(["inbox", "task"]).default("inbox"),
    targetId: uuid.optional(),
    workspaceId: uuid.optional(),
    audioId: uuid.optional(),
  }),
  "timer.start": z.object({ pageId: uuid, rowId: uuid, fieldId: z.string().min(1).max(500) }),
  "timer.stop": z.object({}),
  "focus.start": z.object({
    minutes: z.number().int().min(1).max(180).default(25),
    breakMinutes: z.number().int().min(0).max(60).default(5),
    pageId: uuid.optional(),
    rowId: uuid.optional(),
    fieldId: z.string().min(1).max(500).optional(),
  }),
  "focus.stop": z.object({}),
  "chat.reply": z.object({ conversation: uuid, text: text(2000), threadId: uuid.optional() }),
  "mention.reply": z.object({ notification: z.string().min(1).max(100), text: text(2000) }),
  "mention.read": z.object({ notification: z.string().min(1).max(100) }),
  "approval.answer": z.object({ id: uuid, approve: z.boolean(), confirmation: z.string().min(1).max(200).optional() }),
  "journal.answer": z.object({
    journalId: uuid.optional(),
    mood: z.number().int().min(1).max(5).optional(),
    text: z.string().trim().max(2000).optional(),
    questionId: z.string().max(10).optional(),
  }),
  "habit.tick": z.object({ pageId: uuid, fieldId: z.string().min(1).max(100), done: z.boolean().default(true) }),
  "quick.set": z
    .object({
      pinId: uuid,
      rowId: uuid,
      value: z.union([z.boolean(), z.number().finite(), z.string().max(500), z.null()]).optional(),
      delta: z.number().finite().min(-1e6).max(1e6).optional(),
    })
    .refine((b) => b.value !== undefined || b.delta !== undefined, { message: "value or delta" }),
} as const;
export type WatchActionType = keyof typeof watchActionSchemas;
const watchActionType = z.keyof(z.object(watchActionSchemas));
export const WATCH_ACTION_TYPES = watchActionType.options;

export const watchBatchSchema = z.object({
  today: day.optional(),
  zone: z.string().max(100).optional(),
  actions: z
    .array(z.object({ clientId, type: watchActionType }).catchall(parsedJson.optional()))
    .min(1)
    .max(MAX_WATCH_ACTIONS),
});

type Ctx = { caller: WatchCaller; today: string; zone: string };
type Result = JsonMembers;
const batchedTasks = z.object({ done: z.number(), reason: z.string().optional() });
const addedTask = z.object({ pageId: z.string(), rowId: z.string().nullish() });
const journalDay = z.object({ dayId: z.string() });

// ---- Tasks ----

type TaskRef = { source: "doc"; pageId: string; rowId: string | null; index: number; key: string } | { source: "row"; pageId: string; rowId: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseTaskId(value: string): TaskRef {
  const bad = () => new HttpError(400, ct("Ungültige Aufgabe.", "Invalid task."));
  const parts = value.split(":");
  if (parts[0] === "r" && parts.length === 3 && UUID.test(parts[1]) && UUID.test(parts[2])) return { source: "row", pageId: parts[1], rowId: parts[2] };
  if (parts[0] === "d" && parts.length === 5 && UUID.test(parts[1]) && (!parts[2] || UUID.test(parts[2])) && /^\d{1,4}$/.test(parts[3]) && /^[A-Za-z0-9_-]{22}$/.test(parts[4]))
    return { source: "doc", pageId: parts[1], rowId: parts[2] || null, index: Number(parts[3]), key: parts[4] };
  throw bad();
}

// The document task as it is now: at its position, else found again by its
// key (it may have moved); 409 when it is gone. The page (and a record's
// row) is checked first: a page the person may not read answers like a
// missing one, never with whether such a task exists.
async function currentDocTask(user: Identity, ref: Extract<TaskRef, { source: "doc" }>) {
  const { requireAccess } = await import("./mobile-widgets");
  const access = await requireAccess(user, ref.pageId);
  if (ref.rowId) {
    const { hiddenRowIds } = await import("@/modules/record-access/row-access");
    if (access.page.kind !== "database" || (await hiddenRowIds(user, access.page)).has(ref.rowId) || !(await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", ref.rowId, ref.pageId)))
      throw new HttpError(404, ct("Seite nicht gefunden.", "Page not found."));
  }
  const tasks = await all<{ idx: number; text: string; due: string | null; checked: number }>(
    "SELECT idx,text,due,checked FROM doc_tasks WHERE page_id=? AND row_id=? ORDER BY idx",
    ref.pageId,
    ref.rowId || "",
  );
  const task = tasks.find((t) => Number(t.idx) === ref.index && taskKey(t.text) === ref.key) ?? tasks.find((t) => taskKey(t.text) === ref.key);
  if (!task) throw new HttpError(409, ct("Die Aufgabe gibt es so nicht mehr. Bitte in K-Note öffnen.", "The task no longer exists as it was. Please open it in K-Note."));
  return { ...task, idx: Number(task.idx) };
}

async function taskDone(ctx: Ctx, b: z.infer<(typeof watchActionSchemas)["task.done"]>) {
  const ref = parseTaskId(b.task);
  if (ref.source === "row") {
    await widgetAction(ctx.caller.user, { action: "task.complete", source: "row", pageId: ref.pageId, rowId: ref.rowId, done: b.done });
    return { done: b.done };
  }
  const task = await currentDocTask(ctx.caller.user, ref);
  if (!!Number(task.checked) !== b.done)
    await command(writerOf(ctx.caller.user), { action: "task.update", pageId: ref.pageId, rowId: ref.rowId, index: task.idx, key: ref.key, checked: b.done, ...(b.done && { today: ctx.today }) });
  return { done: b.done };
}

export function postponeDay(until: string, today: string) {
  const base = Temporal.PlainDate.from(today);
  if (until === "tomorrow") return base.add({ days: 1 }).toString();
  // The next Monday (a Monday moves a whole week).
  if (until === "nextWeek") return base.add({ days: 8 - base.dayOfWeek }).toString();
  return until;
}

async function taskPostpone(ctx: Ctx, b: z.infer<(typeof watchActionSchemas)["task.postpone"]>) {
  const ref = parseTaskId(b.task);
  const due = postponeDay(b.until, ctx.today);
  const writer = writerOf(ctx.caller.user);
  if (ref.source === "doc") {
    const task = await currentDocTask(ctx.caller.user, ref);
    await command(writer, { action: "task.update", pageId: ref.pageId, rowId: ref.rowId, index: task.idx, key: ref.key, due });
    return { due };
  }
  // A record: its due date property, as "Fälligkeit …" in My tasks does it.
  const result = batchedTasks.parse(await command(writer, { action: "tasks.batch", items: [{ kind: "record", pageId: ref.pageId, rowId: ref.rowId }], op: { kind: "due", due, zone: ctx.zone } }));
  if (!result.done) throw new HttpError(409, result.reason || ct("Diese Aufgabe lässt sich nicht verschieben.", "This task cannot be postponed."));
  return { due };
}

// ---- Capture ----

// The files themselves: modules/mobile/watch-audio.ts (account deletion, merge and the
// sweep reach them there without this module and its imports).
export { removeWatchAudioOf, watchAudioDir, watchAudioPath } from "./watch-audio";

// Voice notes waiting for their capture, per person.
export const MAX_WAITING_AUDIO = 3;
export const MAX_WAITING_AUDIO_BYTES = 50 * 1024 * 1024;

// A voice note before its capture (POST /api/watch/audio): kept a day.
export async function storeWatchAudio(user: Identity, file: { name: string; type: string; bytes: Buffer }) {
  if (!allow(`watch-audio:${user.id}`, 20, 3_600_000))
    throw new HttpError(429, ct("Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.", "Too many requests in a short time. Please try again later."));
  if (!file.bytes.length) throw new HttpError(400, ct("Datei fehlt.", "File missing."));
  if (file.bytes.length > MAX_WATCH_AUDIO) throw new HttpError(413, ct("Die Sprachnotiz ist zu groß.", "The voice note is too large."));
  const mime = verifiedMime(file.type, file.bytes);
  if (!mime.startsWith("audio/")) throw new HttpError(400, ct("Bitte eine Sprachnotiz senden.", "Please send a voice memo."));
  // Voice notes not captured yet: a few per person, and they count
  // towards the person's storage like any upload.
  const waiting = await one<{ n: number; bytes: number | null }>("SELECT COUNT(*) n,SUM(size) bytes FROM watch_audio WHERE user_id=?", user.id);
  if (Number(waiting?.n || 0) >= MAX_WAITING_AUDIO || Number(waiting?.bytes || 0) + file.bytes.length > MAX_WAITING_AUDIO_BYTES)
    throw new HttpError(409, ct("Zu viele Sprachnotizen warten noch auf das Erfassen.", "Too many voice notes are still waiting to be captured."));
  const { enforceUserStorage } = await import("@/modules/admin/user-limits");
  await enforceUserStorage(user, file.bytes.length);
  const audioId = id();
  mkdirSync(watchAudioDir(), { recursive: true });
  writeFileSync(watchAudioPath(audioId), file.bytes);
  try {
    await run("INSERT INTO watch_audio(id,user_id,name,mime,size,created_at) VALUES(?,?,?,?,?,?)", audioId, user.id, sanitizeFileName(file.name || "sprachnotiz.m4a"), mime, file.bytes.length, Date.now());
  } catch (e) {
    rmSync(watchAudioPath(audioId), { force: true });
    throw e;
  }
  return { audioId };
}

async function firstWorkspace(user: Identity) {
  const { isGuest } = await import("@/modules/workspaces/permissions");
  for (const { workspace_id } of await all<{ workspace_id: string }>("SELECT workspace_id FROM members WHERE user_id=? AND role IN ('owner','editor') ORDER BY workspace_id", user.id))
    if (!(await isGuest(user, workspace_id))) return workspace_id;
  throw new HttpError(409, ct("Kein Arbeitsbereich, in dem du Aufgaben anlegen kannst.", "No workspace where you can add tasks."));
}

async function capture(ctx: Ctx, b: z.infer<(typeof watchActionSchemas)["capture"]>) {
  const user = ctx.caller.user;
  if (b.audioId) {
    const audio = await one<{ id: string; name: string; mime: string }>("SELECT id,name,mime FROM watch_audio WHERE id=? AND user_id=?", b.audioId, user.id);
    if (!audio) throw new HttpError(404, ct("Sprachnotiz nicht gefunden.", "Voice note not found."));
    const { inboxTarget } = await import("./mobile-capture");
    const targetId = b.targetId ?? (await inboxTarget(user))?.id;
    if (!targetId) throw new HttpError(409, ct("Kein Eingang festgelegt. Bitte wähle, wohin.", "No inbox set. Please choose where to save."));
    const bytes = readFileSync(watchAudioPath(audio.id));
    const result = await widgetAction(
      user,
      { action: "capture.upload", targetId, type: "voice", ...(!!b.text && { title: b.text.split("\n")[0].slice(0, 300) }), transcribe: !b.text },
      { name: audio.name, type: audio.mime, bytes },
    );
    await run("DELETE FROM watch_audio WHERE id=?", audio.id);
    rmSync(watchAudioPath(audio.id), { force: true });
    const { ok: _ok, action: _action, value: _value, ...rest } = result;
    return rest;
  }
  if (!b.text) throw new HttpError(400, ct("Nichts zum Speichern.", "Nothing to save."));
  const [first, ...more] = b.text.split("\n");
  if (b.target === "task") {
    const locale = contentLocale();
    const added = addedTask.parse(await command(writerOf(user), {
      action: "task.add",
      workspaceId: b.workspaceId ?? (await firstWorkspace(user)),
      text: b.text.replace(/\s+/g, " ").slice(0, 500),
      today: ctx.today,
      zone: ctx.zone,
      ...((locale === "de" || locale === "en" || locale === "fr") && { locale }),
    }));
    return { pageId: added.pageId, ...(!!added.rowId && { rowId: added.rowId }) };
  }
  const { saveCapture } = await import("./mobile-capture");
  const saved = await saveCapture(user, { targetId: b.targetId ?? "inbox", title: first.slice(0, 300), text: more.join("\n").trim() });
  return { pageId: saved.pageId, ...(!!saved.rowId && { rowId: saved.rowId }), ...(!!saved.url && { url: saved.url }) };
}

// ---- Chat, mentions, approvals ----

// The message id from the client id: a retry that slipped past the log
// (the phone bridge and the watch at once) still sends one message.
const messageIdFor = (userId: string, client: string) => {
  const hex = createHash("sha256").update(`watch-chat:${userId}:${client}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

async function chatReply(ctx: Ctx, b: z.infer<(typeof watchActionSchemas)["chat.reply"]>, client: string) {
  const user = ctx.caller.user;
  const { requireChannel } = await import("@/modules/chat/chat-access");
  const { access } = await requireChannel(user, b.conversation);
  // The server has no key of an end-to-end encrypted space: such a reply
  // goes from the phone.
  if (access.encrypted) throw new HttpError(409, ct("In verschlüsselten Bereichen bitte auf dem iPhone antworten.", "In encrypted spaces please reply on the iPhone."));
  const messageId = messageIdFor(user.id, client);
  await command(writerOf(user), { action: "chat.send", channelId: b.conversation, messageId, text: b.text, ...(!!b.threadId && { threadId: b.threadId }) });
  return { messageId };
}

async function mentionAction(ctx: Ctx, action: "reply" | "read", notification: string, replyText?: string) {
  const { notificationAction } = await import("@/modules/notifications/notification-actions");
  if (!(await one("SELECT 1 FROM notifications WHERE id=? AND user_id=? AND kind='mention'", notification, ctx.caller.user.id)))
    throw new HttpError(404, ct("Benachrichtigung nicht gefunden.", "Notification not found."));
  const result = await notificationAction(ctx.caller.user, { action, notificationId: notification, ...(!!replyText && { text: replyText }) });
  return { unread: result.unread };
}

async function approvalAnswer(ctx: Ctx, b: z.infer<(typeof watchActionSchemas)["approval.answer"]>) {
  const { decideApprovalOnDevice } = await import("@/modules/workflows/actions");
  const approval = await one<{ approvers: string; decision: string | null }>("SELECT approvers,decision FROM workflow_approvals WHERE id=?", b.id);
  const approvers: string[] = approval ? JSON.parse(approval.approvers) : [];
  if (!approvers.includes(ctx.caller.user.id))
    throw new HttpError(404, ct("Freigabe nicht gefunden.", "Approval not found."));
  const decided = await decideApprovalOnDevice(ctx.caller.user, ctx.caller.device, {
    approvalId: b.id,
    decision: b.approve ? "approved" : "rejected",
    confirmation: b.approve ? b.confirmation : undefined,
  });
  return { decision: decided.decision, ...("already" in decided && !!decided.already && { already: true }) };
}

// ---- Journal, habits, quick actions ----

async function journalAnswer(ctx: Ctx, b: z.infer<(typeof watchActionSchemas)["journal.answer"]>) {
  const user = ctx.caller.user;
  if (b.mood === undefined && !b.text) throw new HttpError(400, ct("Nichts zum Speichern.", "Nothing to save."));
  const journalId = b.journalId ?? (await journalData(widgetContext(user, ctx.today, ctx.zone), {})).journal?.id;
  if (!journalId) throw new HttpError(404, ct("Kein Journal gefunden.", "No journal found."));
  const { pageAccess } = await import("./mobile-widgets");
  const access = await pageAccess(user, journalId);
  if (!access || access.page.kind !== "journal") throw new HttpError(404, ct("Kein Journal gefunden.", "No journal found."));
  if (access.encrypted) throw new HttpError(409, ct("Für verschlüsselte Seiten nicht verfügbar.", "Not available for encrypted pages."));
  const writer = writerOf(user);
  const { dayId } = journalDay.parse(await command(writer, { action: "journal.roll", pageId: journalId, date: ctx.today, write: true }));
  if (b.mood !== undefined) {
    const { journalSettings } = await import("@/modules/journal/journal-extras");
    const mood = (await journalSettings(journalId)).trackers.find((t) => t.kind === "mood");
    if (!mood) throw new HttpError(400, ct("Dieses Journal erfasst keine Stimmung.", "This journal tracks no mood."));
    await widgetAction(user, { action: "journal.track", journalId, today: ctx.today, trackerId: mood.id, value: b.mood });
  }
  if (b.text) {
    const { appendHtmlToPage } = await import("@/modules/documents/append-html");
    const question = questionText(b.questionId, ctx.today);
    const paragraphs = b.text
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${escaped(p).replace(/\n/g, "<br>")}</p>`)
      .join("");
    await appendHtmlToPage(writer, { pageId: dayId, html: `<p><strong>${escaped(question)}</strong></p>${paragraphs}` });
  }
  return { dayId };
}

async function habitTick(ctx: Ctx, b: z.infer<(typeof watchActionSchemas)["habit.tick"]>) {
  await requireHabitPin(ctx.caller.user, b.pageId);
  const result = await widgetAction(ctx.caller.user, { action: "habit.check", pageId: b.pageId, fieldId: b.fieldId, done: b.done, today: ctx.today });
  return { rowId: result.rowId, done: result.done };
}

async function quickSet(ctx: Ctx, b: z.infer<(typeof watchActionSchemas)["quick.set"]>) {
  const user = ctx.caller.user;
  const { page, field } = await requireQuickTarget(user, b.pinId, b.rowId);
  const writer = writerOf(user);
  const { row } = await requireRow(writer, page.id, b.rowId, true);
  const stored = z.string().safeParse(row.cells);
  const cells: Row["cells"] = stored.success ? JSON.parse(stored.data) : row.cells;
  const invalid = () => new HttpError(400, ct("Dieser Wert passt nicht zur Eigenschaft.", "This value does not fit the property."));
  const chosen = z.string().safeParse(b.value).data;
  let value: typeof b.value;
  if (field.type === "checkbox") {
    if (b.value !== true && b.value !== false) throw invalid();
    value = b.value;
  } else if (field.type === "number") {
    const before = cells[field.id];
    const current = isWidgetNumber(before) ? before : 0;
    value = b.delta !== undefined ? current + b.delta : b.value;
    if (value !== null && (!isWidgetNumber(value) || !Number.isFinite(value) || Math.abs(value) > 1e15)) throw invalid();
  } else if (field.type === "select") {
    if (b.value !== null && (chosen === undefined || !(field.options || []).includes(chosen))) throw invalid();
    value = chosen ?? "";
  } else {
    if (b.value !== null && chosen === undefined) throw invalid();
    value = chosen ?? "";
  }
  if (b.delta !== undefined && field.type !== "number") throw invalid();
  await command(writer, { action: "row.update", pageId: page.id, rowId: row.id, version: Number(row.version), cells: { [field.id]: value } });
  return { value };
}

// ---- The batch ----

async function runOne(ctx: Ctx, type: WatchActionType, raw: JsonMembers, client: string): Promise<Result> {
  const user = ctx.caller.user;
  switch (type) {
    case "task.done":
      return await taskDone(ctx, watchActionSchemas[type].parse(raw));
    case "task.postpone":
      return await taskPostpone(ctx, watchActionSchemas[type].parse(raw));
    case "capture":
      return await capture(ctx, watchActionSchemas[type].parse(raw));
    case "timer.start": {
      const r = await widgetAction(user, { action: "timer.start", ...watchActionSchemas[type].parse(raw) });
      return { timer: r.timer, entryId: r.entryId };
    }
    case "timer.stop":
      watchActionSchemas[type].parse(raw);
      return { timer: (await widgetAction(user, { action: "timer.stop" })).timer };
    case "focus.start":
      return { focus: (await widgetAction(user, { action: "focus.start", ...watchActionSchemas[type].parse(raw) })).focus };
    case "focus.stop":
      watchActionSchemas[type].parse(raw);
      return { focus: (await widgetAction(user, { action: "focus.stop" })).focus };
    case "chat.reply":
      return await chatReply(ctx, watchActionSchemas[type].parse(raw), client);
    case "mention.reply": {
      const b = watchActionSchemas[type].parse(raw);
      return await mentionAction(ctx, "reply", b.notification, b.text);
    }
    case "mention.read":
      return await mentionAction(ctx, "read", watchActionSchemas[type].parse(raw).notification);
    case "approval.answer":
      return await approvalAnswer(ctx, watchActionSchemas[type].parse(raw));
    case "journal.answer":
      return await journalAnswer(ctx, watchActionSchemas[type].parse(raw));
    case "habit.tick":
      return await habitTick(ctx, watchActionSchemas[type].parse(raw));
    case "quick.set":
      return await quickSet(ctx, watchActionSchemas[type].parse(raw));
  }
}

const fingerprint = (type: string, raw: JsonMembers) => {
  const { clientId: _client, ...rest } = raw;
  const members = (value: JsonMembers): JsonMembers => Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, v === undefined ? v : sorted(v)]));
  const sorted = (value: JsonValue): JsonValue => (Array.isArray(value) ? value.map(sorted) : z.util.isObject(value) ? members(value) : value);
  return createHash("sha256").update(JSON.stringify([type, members(rest)])).digest("hex");
};

const statusOf = (cause: unknown) => (cause instanceof HttpError ? cause.status : cause instanceof z.ZodError || cause instanceof SyntaxError ? 400 : 500);
const messageOf = (cause: unknown, status: number) =>
  status === 500 || !(cause instanceof Error) ? ct("Fehler", "Error") : cause instanceof z.ZodError ? ct("Ungültige Anfrage.", "Invalid request.") : localizedMessage(cause.message, contentLocale());

// Reserves the client id; the stored result when it was done before.
async function reserve(userId: string, client: string, print: string, now: number): Promise<{ replay?: Result; conflict?: number }> {
  const inserted = Number((await run("INSERT INTO watch_action_log(user_id,client_id,fingerprint,result,created_at) VALUES(?,?,?,'',?) ON CONFLICT DO NOTHING", userId, client, print, now)).changes);
  if (inserted) return {};
  const row = await one<{ fingerprint: string; result: string; created_at: number }>("SELECT fingerprint,result,created_at FROM watch_action_log WHERE user_id=? AND client_id=?", userId, client);
  if (!row) return await reserve(userId, client, print, now);
  if (row.fingerprint !== print) return { conflict: 422 };
  if (row.result) {
    const replay: Result = JSON.parse(row.result);
    return { replay };
  }
  if (now - Number(row.created_at) < STALE_RESERVATION_MS) return { conflict: 409 };
  await run("UPDATE watch_action_log SET created_at=? WHERE user_id=? AND client_id=?", now, userId, client);
  return {};
}

export async function watchActions(caller: WatchCaller, input: JsonValue, now = Date.now()) {
  const user = caller.user;
  if (!allow(`watch-actions:${user.id}`, 30, 60_000))
    throw new HttpError(429, ct("Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.", "Too many requests in a short time. Please try again later."));
  const batch = watchBatchSchema.parse(input);
  const base = widgetContext(user, batch.today, batch.zone, now);
  const ctx: Ctx = { caller, today: base.today, zone: base.zone };
  const results: Result[] = [];
  for (const action of batch.actions) {
    const { clientId: client, type } = action;
    const print = fingerprint(type, action);
    const head = { clientId: client, type };
    const reserved = await reserve(user.id, client, print, now);
    if (reserved.replay) {
      results.push({ ...head, ok: true, replayed: true, ...reserved.replay });
      continue;
    }
    if (reserved.conflict) {
      results.push({
        ...head,
        ok: false,
        status: reserved.conflict,
        error:
          reserved.conflict === 422
            ? ct("Diese Kennung gehört zu einer anderen Aktion.", "This id belongs to another action.")
            : ct("Diese Aktion läuft gerade schon.", "This action is already running."),
      });
      continue;
    }
    try {
      const { clientId: _c, type: _t, ...params } = action;
      const result = await runOne(ctx, type, params, client);
      await run("UPDATE watch_action_log SET result=? WHERE user_id=? AND client_id=?", JSON.stringify(result ?? {}), user.id, client);
      results.push({ ...head, ok: true, ...result });
    } catch (e) {
      await run("DELETE FROM watch_action_log WHERE user_id=? AND client_id=? AND result=''", user.id, client);
      const status = statusOf(e);
      if (status === 500) console.error(e);
      // A read-only instance refuses the whole batch (the queue keeps it).
      if (status === 423) throw e;
      results.push({ ...head, ok: false, status, error: messageOf(e, status) });
    }
  }
  return { results };
}

