import { storedObject } from "@/modules/shared/stored-object";
// The activity of a database record (#1091): who changed which property
// when (old → new), and when it was created, duplicated, moved, imported,
// deleted and restored – shown beside its comments ("Aktivität").
//
// Writing: the triggers of schema 201 (modules/platform/db.ts migrateRowActivity) note
// every write of a record's cells in row_activity_queue, whichever code
// path writes (row.update, bulk edits, My tasks, API/MCP, offline sync,
// undo, relations, workflows …); modules/platform/row-activity-context.ts stamps what
// an import, an automation or a restore wrote. drainRowActivity() turns
// the notes into entries before each commit, before reading and in the
// retention job: one per changed property, values bounded, rapid edits of
// one property by one person within COALESCE_MS one entry.
//
// Reading: only for people who may read the record (requireRow: page,
// journal PIN, private records), only properties they may read
// (modules/record-access/field-access.ts). Values are made readable here: option names with
// their colours, people's names, record titles, dates as values for the
// browser to format, text shortened.
//
// Kept as long as the versions (FLOWPLAN_SNAPSHOT_RETENTION_DAYS /
// instance setting, modules/documents/version-history.ts); a deleted record's entries go
// to the trash with it and come back with it. Not part of the workspace
// export (an import would name other people's accounts); instance backups
// have it like every table.
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { all, one, run, sql, inSavepoint } from "@/modules/platform/db";
import { dbContext, readerThread } from "@/modules/platform/db-driver/context";
import { HttpError } from "@/modules/platform/http-error";
import { requireRow } from "@/modules/record-access/require-row";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { pageRole } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { optionColor } from "@/modules/shared/option-colors";
import { cellText } from "@/modules/shared/cell-text";
import { contentLocale } from "@/modules/platform/content-locale";
import { formatDuration } from "@/modules/shared/durations";
import { isCellNumber } from "@/modules/database-model/empty-value";
import { formatFieldNumber } from "@/modules/database-model/field-format";
import { localeTag } from "@/modules/i18n/i18n";
import { isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import { fileUrls } from "@/modules/shared/file-cells";
import { personIds } from "@/modules/database-model/person-values";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import type { ActivityVia } from "@/modules/platform/row-activity-context";
import type { Field, Identity, Page } from "@/modules/shared/types";
import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";

// Rapid edits of one property by one person count as one change.
export const COALESCE_MS = 120_000;
// Most characters of a text kept per value, and of a stored value.
const TEXT_MAX = 300;
const VALUE_MAX = 4000;
const LIST_MAX = 50;
// Entries a deleted record takes to the trash.
const TRASH_MAX = 1000;
// Values Flowplan works out itself: no change of the person's.
const DERIVED = new Set(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time", "sla", "last_contact", "next_step"]);

// "reply_sent" / "reply_received": a reply to the requester went out by
// e-mail, or their answer came in (#1093, modules/capture/requester-mail.ts).
export type ActivityKind = "change" | "created" | "duplicated" | "moved" | "imported" | "deleted" | "restored" | "tickets" | "reply_sent" | "reply_received";
type Stored = { id: number; row_id: string; kind: ActivityKind; field_id: string; old_value: string | null; new_value: string | null; user_id: string | null; via: string | null; at: number };
type Note = { id: number; row_id: string; page_id: string; old_page: string | null; old_cells: string | null; new_cells: string | null; editor: string | null; via: string | null; at: number };

/* ---------- Writing ---------- */

// A value as stored: JSON, long texts and lists cut, at most VALUE_MAX.
export function boundValue(value: JsonValue | undefined): string | null {
  if (empty(value)) return null;
  const cut = (v: JsonValue | undefined) => {
    const long = z.string().min(TEXT_MAX + 1).safeParse(v);
    return long.success ? `${long.data.slice(0, TEXT_MAX)}…` : v;
  };
  const clipped = Array.isArray(value) ? value.slice(0, LIST_MAX).map(cut) : cut(value);
  const text = JSON.stringify(clipped);
  return text.length <= VALUE_MAX ? text : JSON.stringify(`${cellText(value).slice(0, TEXT_MAX)}…`);
}
const empty = (v: JsonValue | undefined) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
const same = (a: JsonValue | undefined, b: JsonValue | undefined) => (empty(a) && empty(b)) || JSON.stringify(a) === JSON.stringify(b);
const parse = (text: string | null) => {
  try {
    return text ? (storedObject.parse(JSON.parse(text))) : {};
  } catch {
    return {};
  }
};

async function insert(rowId: string, kind: ActivityKind, at: number, userId: string | null, via: string | null, field = "", from: string | null = null, to: string | null = null) {
  // Someone deleted meanwhile (or no account: share links, Git): nobody.
  await run(
    "INSERT INTO row_activity(row_id,kind,field_id,old_value,new_value,user_id,via,at) VALUES(?,?,?,?,?,(SELECT id FROM users WHERE id=?),?,?)",
    rowId,
    kind,
    field,
    from,
    to,
    userId ?? "",
    via,
    at,
  );
}

// An event of the record that is no change of its cells (#1093).
export async function noteRowEvent(rowId: string, kind: "reply_sent" | "reply_received", userId: string | null, at = Date.now()) {
  await insert(rowId, kind, at, userId, null);
}

// One changed property: merged into the same person's entry of the last
// COALESCE_MS (typing in a text cell), dropped when it is back where it
// started.
async function noteChange(rowId: string, fieldId: string, from: string | null, to: string | null, userId: string | null, via: string | null, at: number) {
  const last = await one<{ id: number; user_id: string | null; via: string | null; at: number; old_value: string | null }>(
    "SELECT id,user_id,via,at,old_value FROM row_activity WHERE row_id=? AND field_id=? AND kind='change' ORDER BY at DESC,id DESC LIMIT 1",
    rowId,
    fieldId,
  );
  if (last && (last.user_id ?? null) === (userId || null) && (last.via ?? null) === via && at >= Number(last.at) && at - Number(last.at) <= COALESCE_MS) {
    if (last.old_value === to) await run("DELETE FROM row_activity WHERE id=?", last.id);
    else await run("UPDATE row_activity SET new_value=?,at=? WHERE id=?", to, at, last.id);
    return;
  }
  await insert(rowId, "change", at, userId, via, fieldId, from, to);
}

const activityVia = z.discriminatedUnion("k", [
  z.object({ k: z.literal("automation"), workflow: z.string().optional(), name: z.string().optional() }),
  z.object({ k: z.literal("duplicate"), from: z.string() }),
  z.object({ k: z.literal("restore"), by: z.string().nullable(), at: z.number() }),
  z.object({ k: z.enum(["import", "tickets", "version"]) }),
]) satisfies z.ZodType<ActivityVia>;

async function apply(note: Note, fieldsOf: (pageId: string) => Promise<Map<string, Field>>) {
  const via = note.via ? activityVia.safeParse(parse(note.via)).data : undefined;
  // The automation's name is kept with the entry: it stays readable when
  // the workflow is renamed or deleted.
  let viaText = note.via;
  if (via?.k === "automation") {
    const name = via.name || (via.workflow ? (await one<{ title: string }>("SELECT title FROM pages WHERE id=?", via.workflow))?.title : undefined) || "";
    viaText = JSON.stringify({ k: "automation", name: name.slice(0, 200) });
  }
  const at = Number(note.at);
  if (note.old_cells === null && note.new_cells === null) {
    if (via?.k === "duplicate") return await insert(note.row_id, "duplicated", at, note.editor, null, "", JSON.stringify(via.from));
    if (via?.k === "restore") {
      await insert(note.row_id, "deleted", Math.min(Number(via.at) || at, at), via.by, null);
      return await insert(note.row_id, "restored", at, note.editor, null);
    }
    if (via?.k === "version") return await insert(note.row_id, "restored", at, note.editor, viaText);
    if (via?.k === "import") return await insert(note.row_id, "imported", at, note.editor, null);
    return await insert(note.row_id, "created", at, note.editor, !via || via.k === "automation" ? viaText : null);
  }
  if (note.old_page && note.old_page !== note.page_id)
    return await insert(note.row_id, "moved", at, note.editor, viaText, "", JSON.stringify(note.old_page), JSON.stringify(note.page_id));
  // An import or a takeover of numbers: one entry, not one per value.
  if (via?.k === "import" || via?.k === "tickets" || via?.k === "version") {
    const kind = via.k === "tickets" ? "tickets" : via.k === "import" ? "imported" : "restored";
    return await insert(note.row_id, kind, at, note.editor, via.k === "version" ? viaText : null);
  }
  const before = parse(note.old_cells),
    after = parse(note.new_cells);
  const fields = await fieldsOf(note.page_id);
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const f = fields.get(key);
    if (!f || DERIVED.has(f.type) || same(before[key], after[key])) continue;
    await noteChange(note.row_id, key, boundValue(before[key]), boundValue(after[key]), note.editor, !via || via.k === "automation" ? viaText : null, at);
  }
}

// The queue into entries, in the order of the writes. Inside a commit
// (modules/platform/db.ts) and before reading; PostgreSQL: rows another transaction
// drains are skipped.
export async function drainRowActivity(limit = 500) {
  const fields = new Map<string, Map<string, Field>>();
  const fieldsOf = async (pageId: string) => {
    let known = fields.get(pageId);
    if (!known) {
      const stored = (await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields;
      known = new Map((storedFieldsSchema.parse(JSON.parse(stored || "[]"))).map((f) => [f.id, f]));
      fields.set(pageId, known);
    }
    return known;
  };
  let done = 0;
  for (;;) {
    const notes = await all<Note>(`SELECT * FROM row_activity_queue ORDER BY id LIMIT ${limit}${sql.skipLocked()}`);
    if (!notes.length) return done;
    for (const note of notes) await apply(note, fieldsOf);
    await run(`DELETE FROM row_activity_queue WHERE id IN (${notes.map(() => "?").join(",")})`, ...notes.map((n) => n.id));
    done += notes.length;
    if (notes.length < limit) return done;
  }
}
// Before a commit: a failure is logged and leaves the notes for later,
// the command itself goes through. A worker thread (modules/platform/worker-pool.ts) only
// reads: there the notes stay for the main thread. On PostgreSQL the queue's
// FOR UPDATE is refused in its read-only transaction, which would also drop
// the connection as after a failover.
export async function drainRowActivitySafely() {
  if (readerThread()) return;
  try {
    await inSavepoint(() => drainRowActivity());
  } catch (error) {
    console.error("Record activity not recorded", error);
  }
}
// Before every commit of both drivers (modules/platform/db-driver/context.ts),
// registered here where this module loads: the platform must not import
// this higher layer. Not loaded, the notes wait in the queue until the next
// read of an activity or the retention job drains them.
dbContext.hooks.drainActivity = drainRowActivitySafely;

// Retention (modules/documents/version-history.ts startRetentionWorker): entries older
// than the versions are kept (days, 0 keeps everything), and those of
// records that are gone (a deleted record's are in the trash).
export async function pruneRowActivity(days: number) {
  await drainRowActivity();
  let removed = 0;
  if (days > 0) removed += Number((await run("DELETE FROM row_activity WHERE at<?", Date.now() - days * 86_400_000)).changes);
  removed += Number((await run("DELETE FROM row_activity WHERE NOT EXISTS(SELECT 1 FROM rows r WHERE r.id=row_activity.row_id)")).changes);
  return removed;
}

// A record going to the trash (modules/databases/row-trash.ts): its entries, taken out.
export type TrashedActivity = Omit<Stored, "id" | "row_id">[];
export async function takeRowActivity(rowId: string): Promise<TrashedActivity> {
  await drainRowActivity();
  const entries = await all<Stored>(
    `SELECT kind,field_id,old_value,new_value,user_id,via,at FROM row_activity WHERE row_id=? ORDER BY at DESC,id DESC LIMIT ${TRASH_MAX}`,
    rowId,
  );
  await run("DELETE FROM row_activity WHERE row_id=?", rowId);
  return entries.reverse().map((e) => ({ kind: e.kind, field_id: e.field_id, old_value: e.old_value, new_value: e.new_value, user_id: e.user_id, via: e.via, at: Number(e.at) }));
}
// … and back with it.
export async function returnRowActivity(rowId: string, entries: TrashedActivity | undefined) {
  for (const e of (entries || []).slice(-TRASH_MAX)) {
    const kind = z.string().safeParse(e?.kind);
    if (kind.success && Number.isFinite(Number(e.at)))
      await insert(rowId, e.kind, Number(e.at), e.user_id, e.via ?? null, String(e.field_id || ""), e.old_value ?? null, e.new_value ?? null);
  }
}

/* ---------- Reading ---------- */

export type ActivityValue =
  | { kind: "empty" }
  | { kind: "text"; text: string; cut?: boolean }
  | { kind: "date"; value: string }
  | { kind: "bool"; value: boolean }
  | { kind: "options"; values: { name: string; color?: string }[] }
  | { kind: "people"; values: { id: string; name: string }[] }
  | { kind: "records"; values: { title: string; pageId?: string; rowId?: string }[]; hidden: number }
  | { kind: "files"; count: number };
export type ActivityEntry = {
  id: string;
  kind: ActivityKind;
  at: string;
  actor: { id: string | null; name: string | null };
  // "Automation „…“", acting as its owner.
  automation?: string;
  // Restored from a version of the database.
  version?: boolean;
  field?: { id: string; name: string; type: string };
  from?: ActivityValue;
  to?: ActivityValue;
  // Duplicated from / moved from: the record or database, when readable.
  source?: { title: string; pageId: string; rowId?: string } | null;
};
export type ActivityPage = { entries: ActivityEntry[]; next: string | null };

const SHORT = 140;
const texts = (raw: JsonValue | undefined) => {
  const text = cellText(raw).replace(/\s+/g, " ").trim();
  return text.length > SHORT || text.endsWith("…") ? { kind: "text" as const, text: `${text.slice(0, SHORT).replace(/…$/, "")}…`, cut: true } : { kind: "text" as const, text };
};

type Reader = {
  user: Identity;
  names: Map<string, string | null>;
  pages: Map<string, { page: Page; hidden: Set<string>; title: string | null; titleField: string } | null>;
  sprints: Map<string, string>;
  fields: Field[];
  // Numbers as they are (assistants), not as the reader's language writes them.
  plain?: boolean;
};
async function nameOf(r: Reader, id: string) {
  if (!r.names.has(id)) r.names.set(id, (await one<{ name: string }>("SELECT name FROM users WHERE id=?", id))?.name ?? null);
  return r.names.get(id) ?? null;
}
// A database the reader may open, with the records hidden from them.
async function readablePage(r: Reader, pageId: string) {
  if (!r.pages.has(pageId)) {
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
    const [asked] = page ? await Promise.allSettled([pageRole(r.user, page)]) : [];
    const role = asked?.status === "fulfilled" ? asked.value : null;
    if (!page || !role) r.pages.set(pageId, null);
    else {
      const fields = storedFieldsSchema.parse(JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]"));
      r.pages.set(pageId, { page, hidden: page.kind === "database" ? await hiddenRowIds(r.user, page) : new Set(), title: page.title ?? null, titleField: fields[0]?.id || "title" });
    }
  }
  return r.pages.get(pageId) ?? null;
}
async function recordTitle(r: Reader, pageId: string, rowId: string) {
  const db = await readablePage(r, pageId);
  if (!db || db.hidden.has(rowId)) return null;
  const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", rowId, pageId);
  if (!row) return null;
  return cellText(parse(row.cells)[db.titleField]).slice(0, SHORT) || "";
}

async function display(r: Reader, f: Field, stored: string | null): Promise<ActivityValue> {
  if (stored === null) return { kind: "empty" };
  let raw: JsonValue;
  try {
    raw = JSON.parse(stored);
  } catch {
    return { kind: "empty" };
  }
  if (empty(raw)) return { kind: "empty" };
  switch (f.type) {
    case "checkbox":
      return { kind: "bool", value: raw === true };
    case "date": {
      const day = z.string().safeParse(raw);
      return day.success ? { kind: "date", value: day.data } : texts(raw);
    }
    case "select":
    case "multiselect":
      return { kind: "options", values: (Array.isArray(raw) ? raw : [raw]).map((v) => ({ name: cellText(v), color: optionColor(f, cellText(v)) })) };
    case "person": {
      const values = [];
      for (const id of personIds(raw)) values.push({ id, name: (await nameOf(r, id)) ?? "?" });
      return { kind: "people", values };
    }
    case "relation": {
      const values: { title: string; pageId?: string; rowId?: string }[] = [];
      let hidden = 0;
      for (const id of (Array.isArray(raw) ? raw : [raw]).filter((v): v is string => typeof v === "string")) {
        const title = f.relationPage ? await recordTitle(r, f.relationPage, id) : null;
        if (title === null) hidden++;
        else values.push({ title, pageId: f.relationPage, rowId: id });
      }
      return { kind: "records", values, hidden };
    }
    case "files":
      return { kind: "files", count: fileUrls(raw).length };
    case "sprint":
      return texts(r.sprints.get(String(raw)) ?? raw);
    case "checklist":
      if (Array.isArray(raw)) {
        const done = raw.filter((i) => storedObject.safeParse(i).data?.done === true).length;
        return { kind: "text", text: `${done}/${raw.length}` };
      }
      return texts(raw);
    case "number":
      return texts(isCellNumber(raw) && !r.plain ? formatFieldNumber(raw, f, f.decimals, localeTag(contentLocale())) : raw);
    case "time":
      return texts(isCellNumber(raw) && !r.plain ? formatDuration(raw) : raw);
    default:
      return texts(isFormattedText(f, r.fields) ? toPlain(cellText(raw)) : raw);
  }
}

// The order of modules/databases/record-feed.ts turned round: the newest first, within one
// time the creation last, otherwise the latest written first. The cursor
// says with ".c" that the page ended at a creation.
const CREATED = "(CASE WHEN kind='created' THEN 1 ELSE 0 END)";
type Cursor = { at: number; id: number; created: number };
const cursorOf = (e: Cursor) => `${e.at}.${e.id}${e.created ? ".c" : ""}`;
// The newest first, `limit` per page; `before` the cursor of the last page.
export async function rowActivity(user: Identity, pageId: string, rowId: string, options: { before?: string | null; limit?: number; plain?: boolean } = {}): Promise<ActivityPage> {
  const { page } = await requireRow(user, pageId, rowId);
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 50), 1), 200);
  let cursor: Cursor | null = null;
  if (options.before) {
    const m = /^(\d{1,16})\.(\d{1,16})(\.c)?$/.exec(options.before);
    if (!m) throw new HttpError(400, "Ungültiger Cursor.");
    cursor = { at: Number(m[1]), id: Number(m[2]), created: m[3] ? 1 : 0 };
  }
  await drainRowActivity();
  const fields = storedFieldsSchema.parse(JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]"));
  const byId = new Map(fields.map((f) => [f.id, f]));
  const hidden = await hiddenFieldsFor(user, page, fields);
  const sprintList = (await databaseSettings(page.id)).sprints || [];
  const reader: Reader = { user, names: new Map(), pages: new Map(), sprints: new Map(sprintList.map((s) => [s.id, s.name])), fields, plain: options.plain };
  const out: ActivityEntry[] = [];
  let next: string | null = null;
  // Entries of properties the reader may not see are skipped: read on
  // until the page is full (at most a few rounds).
  for (let round = 0; round < 20; round++) {
    const batch = await all<Stored>(
      cursor
        ? `SELECT * FROM row_activity WHERE row_id=? AND (at<? OR (at=? AND (${CREATED}>? OR (${CREATED}=? AND id<?)))) ORDER BY at DESC,${CREATED},id DESC LIMIT ?`
        : `SELECT * FROM row_activity WHERE row_id=? ORDER BY at DESC,${CREATED},id DESC LIMIT ?`,
      ...(cursor ? [rowId, cursor.at, cursor.at, cursor.created, cursor.created, cursor.id, limit + 1] : [rowId, limit + 1]),
    );
    let i = 0;
    for (; i < batch.length && out.length < limit; i++) {
      cursor = { at: Number(batch[i].at), id: Number(batch[i].id), created: batch[i].kind === "created" ? 1 : 0 };
      const entry = await present(reader, page, byId, hidden, batch[i]);
      if (entry) out.push(entry);
    }
    // More after this one: in this batch, or a full batch read to its end.
    const more = i < batch.length || batch.length > limit;
    if (!more) return { entries: out, next: null };
    if (out.length >= limit) return { entries: out, next: cursorOf(cursor!) };
  }
  next = cursor ? cursorOf(cursor) : null;
  return { entries: out, next };
}

async function present(r: Reader, page: Page, fields: Map<string, Field>, hidden: Set<string>, e: Stored): Promise<ActivityEntry | null> {
  let automation: string | undefined, version: boolean | undefined;
  if (e.via) {
    try {
      const via = z.object({ k: z.string().optional(), name: z.string().optional() }).parse(JSON.parse(e.via));
      if (via.k === "automation") automation = via.name || "";
      if (via.k === "version") version = true;
    } catch {}
  }
  const base: ActivityEntry = {
    id: String(e.id),
    kind: e.kind,
    at: new Date(Number(e.at)).toISOString(),
    actor: { id: e.user_id, name: e.user_id ? await nameOf(r, e.user_id) : null },
    ...(automation !== undefined && { automation }),
    ...(!!version && { version }),
  };
  if (e.kind === "change") {
    const f = fields.get(e.field_id);
    // A property removed since, or one this person may not read.
    if (!f || hidden.has(f.id)) return null;
    return { ...base, field: { id: f.id, name: f.name, type: f.type }, from: await display(r, f, e.old_value), to: await display(r, f, e.new_value) };
  }
  if (e.kind === "duplicated") {
    const from = e.old_value === null ? "" : String(JSON.parse(e.old_value));
    const title = from ? await recordTitle(r, page.id, from) : null;
    return { ...base, source: title === null ? null : { title, pageId: page.id, rowId: from } };
  }
  if (e.kind === "moved") {
    const from = e.old_value === null ? "" : String(JSON.parse(e.old_value));
    const db = from ? await readablePage(r, from) : null;
    return { ...base, source: db ? { title: db.title || "", pageId: from } : null };
  }
  return base;
}
