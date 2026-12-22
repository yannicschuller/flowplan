// SLA tracking for tickets on the server (#1264, modules/sla/sla.ts): the clock of
// every record (row_sla, schema 209), moved on by the record's writes
// (modules/workflows/automations.ts rowCreated/rowChanged) and comments (comment.create,
// modules/comments/inline-comments.ts), the state in the database's SLA property, and
// the round that finds records crossing a threshold.
//
// The round runs every minute on the leader (cluster mode) or the only
// process. A threshold – a target at risk or missed – is announced once per
// record, target and level: the INSERT into automation_runs (its primary
// key) decides, so a round run twice, two processes or a write and the
// round at the same moment announce it once. Announcing means: a
// notification ("sla") to the record's people (its person properties) and
// the database's owners, the rules with the trigger "SLA at risk/missed"
// and the event "record.sla" for workflows.
import { z } from "zod";
import { batchFact } from "@/modules/platform/batch-facts";
import { all, id, one, run, transaction } from "@/modules/platform/db";
import { cellText } from "@/modules/shared/cell-text";
import { HttpError } from "@/modules/platform/http-error";
import { parseDatabaseSettings } from "@/modules/shared/database-settings-schema";
import { doneRule, isDone, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { pageRole } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { requireRow } from "@/modules/record-access/require-row";
import { personIds } from "@/modules/database-model/person-values";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { workingMs } from "@/modules/shared/sla-time";
import { slaCalendar, slaElapsed, slaField, slaOn, slaStatus, slaStatusField, slaTargets, type SlaClock, type SlaSettings, type SlaState, type SlaStatus, type SlaTarget } from "./sla";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

type Cells = Row["cells"];

// What announcing a threshold needs of workflows, which imports this module
// (rowCreated, rowChanged): modules/workflows/automations.ts registers it when it
// loads. `claim`: the first announcement of `key` for the record
// (automation_runs); `runRule`: one rule with the trigger "SLA at
// risk/missed"; `emit`: the workflow event "record.sla" (its id, null when nothing listens).
export type SlaWorkflowHooks = {
  claim: (pageId: string, rowId: string, key: string, at: number) => Promise<boolean>;
  runRule: (page: Page, rowId: string, ruleId: string) => Promise<void>;
  emit: (input: { workspaceId: string; scopeId: string; pageId: string; rowId: string; payload: { level: string; target: SlaTarget; left: number | null }; dedupeKey: string }) => Promise<string | null>;
};
const holder: typeof globalThis & { flowplanSlaWorkflowHooks?: SlaWorkflowHooks } = globalThis;
export function registerSlaWorkflowHooks(hooks: SlaWorkflowHooks): void {
  holder.flowplanSlaWorkflowHooks = hooks;
}
// Recognised by its code (a bundle may hold another copy of this class).
export const SLA_WORKFLOW_HOOKS_NOT_REGISTERED = "SLA_WORKFLOW_HOOKS_NOT_REGISTERED";
export class SlaWorkflowHooksNotRegisteredError extends Error {
  readonly code = SLA_WORKFLOW_HOOKS_NOT_REGISTERED;
  constructor() {
    super('The SLA workflow hooks are not registered: import "@/modules/workflows/automations" before records with SLA tracking change (modules/sla/sla-server.ts).');
    this.name = "SlaWorkflowHooksNotRegisteredError";
  }
}
function workflowHooks(): SlaWorkflowHooks {
  const hooks = holder.flowplanSlaWorkflowHooks;
  if (!hooks) throw new SlaWorkflowHooksNotRegisteredError();
  return hooks;
}

// The stored settings of a database (as modules/databases/database-settings-store.ts
// reads them; databases imports this module).
async function databaseSettings(pageId: string): Promise<DatabaseSettings> {
  const raw = await batchFact(`settings:${pageId}`, () => one<{ settings: string | null }>("SELECT settings FROM databases WHERE page_id=?", pageId));
  return parseDatabaseSettings(raw?.settings);
}
// A record's cells as stored (JSON text) or already read.
const storedCells = z.union([z.string().transform((text): Cells => JSON.parse(text)), z.record(z.string(), z.unknown())]);
const cellsOf = (value: Cells | string): Cells => storedCells.parse(value);
const storedFields = async (pageId: string): Promise<Field[]> => JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]");
type ClockRow = {
  row_id: string;
  page_id: string;
  started_at: number;
  first_status: string;
  responded_at: number | null;
  response_elapsed: number | null;
  resolved_at: number | null;
  resolution_elapsed: number | null;
  paused_since: number | null;
  paused_ms: number;
};
type Ctx = { page: Page; settings: DatabaseSettings; sla: SlaSettings; fields: Field[] };

const num = (v: number | null | undefined) => (v === null || v === undefined ? null : Number(v));
export const clockOf = (r: ClockRow): SlaClock => ({
  startedAt: Number(r.started_at),
  respondedAt: num(r.responded_at),
  respondedElapsed: num(r.response_elapsed),
  resolvedAt: num(r.resolved_at),
  resolvedElapsed: num(r.resolution_elapsed),
  pausedSince: num(r.paused_since),
  pausedMs: Number(r.paused_ms) || 0,
});
const text = (v: Cells[string]) => (v === true || v === false ? String(v) : cellText(v));
// "2026-12-17 09:00:00" (UTC, as rows keep it) in ms.
const storedTime = (value: string | null | undefined) => {
  const ms = value ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

async function context(pageId: string): Promise<Ctx | null> {
  const page = await batchFact(`page:${pageId}`, () => one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", pageId));
  if (!page || page.kind !== "database") return null;
  const settings = await databaseSettings(pageId);
  const sla = slaOn(settings);
  if (!sla) return null;
  const fields = await storedFields(pageId);
  return { page, settings, sla, fields };
}
async function rowOf(ctx: Ctx, rowId: string) {
  const raw = await one<{ id: string; cells: string; created_at: string; created_by: string | null }>("SELECT id,cells,created_at,created_by FROM rows WHERE id=? AND page_id=?", rowId, ctx.page.id);
  if (!raw) return null;
  const cells: Cells = JSON.parse(raw.cells);
  return { ...raw, cells };
}
const loadClock = async (pageId: string, rowId: string) => await one<ClockRow>("SELECT * FROM row_sla WHERE row_id=? AND page_id=?", rowId, pageId);

// The clock of a record, started if it has none yet: at `startedAt` (its
// creation), with `cells` as the values it started with. Records created
// before SLA tracking was switched on get none.
async function ensureClock(ctx: Ctx, row: { id: string; created_at: string }, cells: Cells, startedAt: number) {
  const existing = await loadClock(ctx.page.id, row.id);
  if (existing) return existing;
  // Rows keep their creation to the second: the second SLA was switched on counts.
  const since = Math.floor((storedTime(ctx.sla.since) ?? 0) / 1000) * 1000;
  if (startedAt < since) return null;
  const status = slaStatusField(ctx.fields, ctx.settings);
  const first = status ? text(cells[status.id]) : "";
  const paused = !!first && ctx.sla.pause.includes(first) && !isDone(doneRule(ctx.fields, ctx.settings), cells);
  // A record moved here from another database starts again.
  await run("DELETE FROM row_sla WHERE row_id=?", row.id);
  await run(
    "INSERT INTO row_sla(row_id,page_id,started_at,first_status,paused_since,paused_ms) VALUES(?,?,?,?,?,0) ON CONFLICT(row_id) DO NOTHING",
    row.id,
    ctx.page.id,
    startedAt,
    first,
    paused ? startedAt : null,
  );
  return (await loadClock(ctx.page.id, row.id)) ?? null;
}
async function saveClock(rowId: string, c: SlaClock) {
  await run(
    "UPDATE row_sla SET responded_at=?,response_elapsed=?,resolved_at=?,resolution_elapsed=?,paused_since=?,paused_ms=? WHERE row_id=?",
    c.respondedAt,
    c.respondedElapsed,
    c.resolvedAt,
    c.resolvedElapsed,
    c.pausedSince,
    Math.round(c.pausedMs),
    rowId,
  );
}

// The value the SLA property shows: the state, or nothing (no clock, no
// target).
type CellState = { state: SlaState | null; status: SlaStatus | null };
function cellState(ctx: Ctx, clock: SlaClock | null, cells: Cells, now: number): CellState {
  if (!clock) return { state: null, status: null };
  const targets = slaTargets(ctx.sla, cells);
  if (!targets.response && !targets.resolution) return { state: null, status: null };
  const status = slaStatus(ctx.sla, clock, cells, now);
  return { state: status.state, status };
}
// Writes the state into the SLA property when it changed, or – `touch` –
// when what the record shows changed otherwise (the target counted down,
// whether it runs): the record's version moves, so open tabs load it again.
async function writeState(ctx: Ctx, rowId: string, cells: Cells, state: SlaState | null, touch = false) {
  const field = slaField(ctx.fields);
  if (!field) return false;
  const current = cells[field.id] ?? null;
  if (current === state && !touch) return false;
  const next = { ...cells };
  if (state) next[field.id] = state;
  else delete next[field.id];
  await run("UPDATE rows SET cells=?,version=version+1 WHERE id=?", JSON.stringify(next), rowId);
  return true;
}
const shownStatus = (s: SlaStatus | null) => (s ? `${s.state}:${s.active}:${s.running}` : "");

/* ---------- Events ---------- */

// A record was created: its clock starts now.
export async function slaRowCreated(page: Page, rowId: string, now = Date.now()) {
  const ctx = await context(page.id);
  if (!ctx) return;
  const row = await rowOf(ctx, rowId);
  if (!row) return;
  const clock = await ensureClock(ctx, row, row.cells, now);
  if (!clock) return;
  // Created done (an import, a form that sets the status): resolved at once.
  if (isDone(doneRule(ctx.fields, ctx.settings), row.cells)) await applyChange(ctx, row, clock, {}, row.cells, now);
  const { state } = cellState(ctx, clockOf((await loadClock(ctx.page.id, rowId))!), row.cells, now);
  await writeState(ctx, rowId, row.cells, state);
}

// A record changed (after the rules and workflows of the write ran): the
// status may count as the first response, start or end a pause; done
// resolves the record, open again lets the clock run on.
export async function slaRowChanged(page: Page, rowId: string, before: Cells, now = Date.now()) {
  const ctx = await context(page.id);
  if (!ctx) return;
  const row = await rowOf(ctx, rowId);
  if (!row) return;
  const raw = await ensureClock(ctx, row, before, storedTime(row.created_at) ?? now);
  if (!raw) return;
  const was = cellState(ctx, clockOf(raw), before, now).status;
  const clock = await applyChange(ctx, row, raw, before, row.cells, now);
  const { state, status } = cellState(ctx, clock, row.cells, now);
  await writeState(ctx, rowId, row.cells, state, shownStatus(was) !== shownStatus(status));
  await announce(ctx, rowId, row.cells, clock, status, now);
}

async function applyChange(ctx: Ctx, row: { id: string }, raw: ClockRow, before: Cells, after: Cells, now: number) {
  const cal = slaCalendar(ctx.sla);
  const c = clockOf(raw);
  const status = slaStatusField(ctx.fields, ctx.settings);
  const rule = doneRule(ctx.fields, ctx.settings);
  const from = status ? text(before[status.id]) : "",
    to = status ? text(after[status.id]) : "";
  const doneAfter = isDone(rule, after);
  const respond = () => {
    if (c.respondedAt !== null) return;
    c.respondedAt = now;
    c.respondedElapsed = slaElapsed(cal, c, now);
  };
  // The first change of the status away from the one it started with.
  if (status && from !== to && to !== raw.first_status) respond();
  if (doneAfter && c.resolvedAt === null) {
    respond();
    c.resolvedAt = now;
    c.resolvedElapsed = slaElapsed(cal, c, now);
    if (c.pausedSince !== null) {
      c.pausedMs += workingMs(cal, c.pausedSince, now);
      c.pausedSince = null;
    }
  } else if (!doneAfter && c.resolvedAt !== null) {
    // Open again: the time it was done does not count.
    c.pausedMs += workingMs(cal, c.resolvedAt, now);
    c.resolvedAt = null;
    c.resolvedElapsed = null;
  }
  const pausedNow = !doneAfter && !!to && ctx.sla.pause.includes(to);
  if (pausedNow && c.pausedSince === null && c.resolvedAt === null) c.pausedSince = now;
  else if (!pausedNow && c.pausedSince !== null) {
    c.pausedMs += workingMs(cal, c.pausedSince, now);
    c.pausedSince = null;
  }
  await saveClock(row.id, c);
  return c;
}

// A comment on a record: from a member of the workspace other than the
// record's creator (also a reply to the requester by e-mail), it is the
// first response.
export async function slaCommented(pageId: string, rowId: string | null, userId: string, now = Date.now()) {
  if (!rowId) return;
  const ctx = await context(pageId);
  if (!ctx) return;
  const row = await rowOf(ctx, rowId);
  if (!row || row.created_by === userId) return;
  if (!(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", ctx.page.workspace_id, userId))) return;
  if (await one("SELECT 1 FROM workspace_guests WHERE workspace_id=? AND user_id=?", ctx.page.workspace_id, userId)) return;
  const raw = await ensureClock(ctx, row, row.cells, storedTime(row.created_at) ?? now);
  if (!raw || raw.responded_at !== null) return;
  const c = clockOf(raw);
  const was = cellState(ctx, c, row.cells, now).status;
  c.respondedAt = now;
  c.respondedElapsed = slaElapsed(slaCalendar(ctx.sla), c, now);
  await saveClock(rowId, c);
  const { state, status } = cellState(ctx, c, row.cells, now);
  await writeState(ctx, rowId, row.cells, state, shownStatus(was) !== shownStatus(status));
  await announce(ctx, rowId, row.cells, c, status, now);
}

/* ---------- Thresholds ---------- */

const LEVEL_TEXT = { risk: "SLA gefährdet", missed: "SLA verpasst" } as const;
const TARGET_TEXT = { response: "Erste Antwort", resolution: "Lösung" } as const;
type Level = keyof typeof LEVEL_TEXT;

// A member as the permission checks take them (they read the groups themselves).
const person = (id: string): Identity => ({ id, name: "", email: "", created_at: "", disabled: 0, groups: [], isAdmin: false });

// Announces what the record crossed and was not announced yet.
async function announce(ctx: Ctx, rowId: string, cells: Cells, clock: SlaClock, status: SlaStatus | null, now: number) {
  if (!status) return 0;
  let fired = 0;
  for (const target of ["response", "resolution"] as const) {
    const s = status.targets[target];
    if (!s) continue;
    const levels: Level[] = s.missed ? ["missed"] : s.risk ? ["risk"] : [];
    for (const level of levels) {
      // Missed at once: "at risk" is no news any more.
      if (level === "missed") await once(ctx.page.id, rowId, clock, target, "risk", now);
      if (!(await once(ctx.page.id, rowId, clock, target, level, now))) continue;
      fired++;
      await notifyPeople(ctx, rowId, cells, target, level);
      await fireRules(ctx, rowId, target, level);
      await emitSlaEvent(ctx, rowId, clock, target, level, status);
    }
  }
  return fired;
}
async function once(pageId: string, rowId: string, clock: SlaClock, target: SlaTarget, level: Level, now: number) {
  return await workflowHooks().claim(pageId, rowId, `${clock.startedAt}:${target}:${level}`, now);
}

// The record's people (its person properties) and the database's owners,
// as far as they may see the record and its SLA property.
async function notifyPeople(ctx: Ctx, rowId: string, cells: Cells, target: SlaTarget, level: Level) {
  const people = new Set<string>();
  for (const f of ctx.fields) if (f.type === "person") for (const uid of personIds(cells[f.id])) people.add(uid);
  const members = await all<{ user_id: string }>(
    "SELECT m.user_id FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.disabled=0 ORDER BY m.user_id LIMIT 500",
    ctx.page.workspace_id,
  );
  for (const m of members) if ((await pageRole(person(m.user_id), ctx.page)) === "owner") people.add(m.user_id);
  const title = cellText(cells[ctx.fields[0]?.id || "title"]).trim().slice(0, 200) || "Ohne Titel";
  const field = slaField(ctx.fields);
  let sent = 0;
  for (const uid of people) {
    if (sent >= 50) break;
    const who = person(uid);
    if (!(await one("SELECT 1 FROM users u JOIN members m ON m.user_id=u.id AND m.workspace_id=? WHERE u.id=? AND u.disabled=0", ctx.page.workspace_id, uid))) continue;
    if (!(await pageRole(who, ctx.page)) || (await hiddenRowIds(who, ctx.page)).has(rowId)) continue;
    if (field && (await hiddenFieldsFor(who, ctx.page, ctx.fields)).has(field.id)) continue;
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,'sla',${NOTIFICATION_FIELD_VALUES})`,
      id(),
      uid,
      `${LEVEL_TEXT[level]}: „${title}“ – ${TARGET_TEXT[target]}`,
      ctx.page.id,
      rowId,
      ...notificationFields({ subtype: level === "risk" ? "sla_risk" : "sla_missed", severity: level === "missed" ? "warn" : null, params: { record: title, page: ctx.page.title || "", target } }),
    );
    sent++;
  }
}
// The database's rules with the trigger "SLA at risk/missed" that match.
async function fireRules(ctx: Ctx, rowId: string, target: SlaTarget, level: Level) {
  const rules = (ctx.settings.automations || []).filter(
    (a) => a.enabled && !a.workflow && a.trigger.type === "sla" && a.trigger.level === level && (a.trigger.target === "any" || a.trigger.target === target),
  );
  for (const a of rules) await workflowHooks().runRule(ctx.page, rowId, a.id);
}
async function emitSlaEvent(ctx: Ctx, rowId: string, clock: SlaClock, target: SlaTarget, level: Level, status: SlaStatus) {
  await workflowHooks().emit({
    workspaceId: ctx.page.workspace_id,
    scopeId: ctx.page.id,
    pageId: ctx.page.id,
    rowId,
    payload: { level, target, left: status.targets[target]?.left ?? null },
    dedupeKey: `sla:${rowId}:${clock.startedAt}:${target}:${level}`,
  });
}

// One round: every open record of every database with SLA tracking, its
// state brought up to date and its thresholds announced. Each record in a
// transaction of its own. Returns how many thresholds were announced.
export async function processSla(now = Date.now()) {
  const databases = await all<{ page_id: string }>(
    `SELECT d.page_id FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.deleted_at IS NULL AND d.settings LIKE '%"sla"%'`,
  );
  let fired = 0;
  for (const { page_id } of databases) {
    const ctx = await context(page_id);
    if (!ctx) continue;
    const clocks = await all<ClockRow & { cells: string }>(
      "SELECT s.*,r.cells FROM row_sla s JOIN rows r ON r.id=s.row_id AND r.page_id=s.page_id WHERE s.page_id=? AND s.resolved_at IS NULL",
      page_id,
    );
    for (const raw of clocks) {
      try {
        fired += await transaction(async () => {
          // Read again inside the transaction: a write may have moved it.
          const fresh = await loadClock(page_id, raw.row_id);
          const row = await rowOf(ctx, raw.row_id);
          if (!fresh || !row || fresh.resolved_at !== null) return 0;
          const clock = clockOf(fresh);
          const { state, status } = cellState(ctx, clock, row.cells, now);
          await writeState(ctx, row.id, row.cells, state);
          return await announce(ctx, row.id, row.cells, clock, status, now);
        });
      } catch (error) {
        console.error("SLA check failed", error);
      }
    }
  }
  return fired;
}

const runtime: typeof globalThis & { flowplanSlaTimer?: ReturnType<typeof setInterval> } = globalThis;
export function startSlaWorker(onFired: () => void) {
  if (runtime.flowplanSlaTimer) return;
  const tick = () =>
    leaderDuty("sla", async () => {
      // Cluster mode: the leader only (modules/platform/cluster/leader.ts).
      if (await workersPaused()) return;
      try {
        if (await processSla()) onFired();
      } catch (error) {
        console.error("SLA round failed", error);
      }
    });
  runtime.flowplanSlaTimer = setInterval(tick, 60_000);
  runtime.flowplanSlaTimer.unref();
  setTimeout(tick, 25_000).unref();
}

/* ---------- Reading ---------- */

// The state of records for whoever reads them (rows of pageData, the API):
// per record with a clock and a target, its status.
export async function slaInfo(pageId: string, settings: DatabaseSettings, rows: readonly { id: string; cells: Cells }[], now = Date.now()) {
  const out = new Map<string, SlaStatus>();
  const sla = slaOn(settings);
  if (!sla || !rows.length) return out;
  const clocks = new Map((await all<ClockRow>("SELECT * FROM row_sla WHERE page_id=?", pageId)).map((c) => [c.row_id, c]));
  for (const r of rows) {
    const c = clocks.get(r.id);
    if (!c) continue;
    const cells = cellsOf(r.cells);
    const targets = slaTargets(sla, cells);
    if (!targets.response && !targets.resolution) continue;
    out.set(r.id, slaStatus(sla, clockOf(c), cells, now));
  }
  return out;
}

// GET /api/pages/{id}/rows/{rowId}/sla: the record's SLA for whoever may
// read the record (and its SLA property).
export async function rowSla(user: Identity, pageId: string, rowId: string, now = Date.now()) {
  const { page, row } = await requireRow(user, pageId, rowId);
  const settings = await databaseSettings(page.id);
  const sla = slaOn(settings);
  if (!sla) return { enabled: false as const };
  const fields = await storedFields(page.id);
  const field = slaField(fields);
  if (field && (await hiddenFieldsFor(user, page, fields)).has(field.id)) throw new HttpError(403, "Keine Berechtigung.");
  const cells = cellsOf(row.cells);
  const raw = await loadClock(page.id, rowId);
  if (!raw) return { enabled: true as const, tracked: false as const };
  const clock = clockOf(raw);
  const targets = slaTargets(sla, cells);
  const status = targets.response || targets.resolution ? slaStatus(sla, clock, cells, now) : null;
  const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
  return {
    enabled: true as const,
    tracked: true as const,
    state: status?.state ?? null,
    active: status?.active ?? null,
    left: status?.left ?? null,
    running: status?.running ?? false,
    due: iso(status?.due ?? null),
    startedAt: iso(clock.startedAt),
    respondedAt: iso(clock.respondedAt),
    resolvedAt: iso(clock.resolvedAt),
    pausedSince: iso(clock.pausedSince),
    targets: status?.targets ?? {},
  };
}
