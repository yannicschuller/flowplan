// Workflow rules and automations: run on the server after a record was
// created or changed, inside the same transaction. A workflow violation
// throws and so undoes the change; automations add their changes in one
// pass (their own changes do not trigger further automations, so rules
// cannot loop). Overdue rules are checked by a background tick.
import { assertContactWritable } from "@/modules/record-access/contact-writable";
import { assertDeviceCalendarWritable } from "@/modules/record-access/device-calendar-records";
import { and, eq, isNull, like } from "drizzle-orm";
import { batchFact } from "@/modules/platform/batch-facts";
import { inSavepoint, one, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { automationRunsTable } from "./db-schema/automation-runs";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole } from "@/modules/workspaces/permissions";
import { cellText } from "@/modules/shared/cell-text";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { doneRule, isDone, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { createsCycle, parentField } from "@/modules/database-model/subtasks";
import { groupKey, groupingField } from "@/modules/database-model/database-groups";
import type { Field, Identity, Page, Row, View } from "@/modules/shared/types";
import { latestSlot } from "./automation-schedule";
import { spawnNextRecord } from "@/modules/database-model/repeat-records";
import { beforeCompletion, forgetRecordCompletion, noteRecordCompletion } from "@/modules/database-model/completion-undo";
import { emitWebhook } from "@/modules/notifications/webhooks";
import { runRuleAutomations, runScheduledRule } from "./inline";
import { recordWorkflowEvents } from "./hooks";
import { runInlineWorkflows } from "./dispatch";
import { recordStatusChange } from "./status-log";
import { queueIssuePush } from "@/modules/database-model/issue-sync-queue";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { reportTaskFailure, runTaskActions } from "./automation-task";
import { isWorkflowText } from "./nodes/data";
import { registerSlaWorkflowHooks, slaRowChanged, slaRowCreated } from "@/modules/sla/sla-server";
import { emitWorkflowEvent } from "./events";
import { contactLinksChanged, contactRowCreated } from "@/modules/databases/record-contact-server";

type Cells = Row["cells"];

// Read the stored fields of an existing database.
async function storedFields(pageId: string): Promise<Field[]> {
  const [d] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  return JSON.parse(d.fields);
}
const rowsOf = (pageId: string) => orm.select({ id: rowsTable.id, cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.page_id, pageId));
// Whether a rule fired for a record and key before; true the first time.
async function firstRun(automationId: string, rowId: string, key: string, at: number) {
  return (await changes(orm.insert(automationRunsTable).values({ automation_id: automationId, row_id: rowId, key, at }).onConflictDoNothing())) > 0;
}
// The live databases whose settings name a trigger ("overdue", "schedule").
function databasesWith(trigger: string) {
  const d = databasesTable;
  return orm
    .select({ page_id: d.page_id })
    .from(d)
    .innerJoin(pagesTable, eq(pagesTable.id, d.page_id))
    .where(and(isNull(pagesTable.deleted_at), like(d.settings, `%"${trigger}"%`)));
}

const empty = (v: Cells[string]) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
const text = (v: Cells[string]) => (v === true || v === false ? String(v) : cellText(v));
const today = () => new Date().toISOString().slice(0, 10);

/* ---------- Workflow ---------- */

// `user` null: a guest (never an owner); "system": the Git connection.
export async function checkWorkflow(user: Identity | null | "system", page: Page, fields: Field[], settings: DatabaseSettings, before: Cells, after: Cells) {
  const flow = settings.workflow;
  if (!flow) return;
  const field = fields.find((f) => f.id === flow.field);
  if (!field) return;
  const from = text(before[field.id]),
    to = text(after[field.id]);
  if (from === to) return;
  const allowed = flow.transitions[from];
  if (allowed && to && !allowed.includes(to))
    throw new HttpError(400, `Von „${from || "–"}“ nach „${to}“ ist im Workflow nicht vorgesehen.`);
  const missing = (flow.required[to] || [])
    .map((fid) => fields.find((f) => f.id === fid))
    .filter((f): f is Field => !!f && empty(after[f.id]));
  if (missing.length) throw new HttpError(400, `„${to}“ braucht: ${missing.map((f) => f.name).join(", ")}.`);
  if (to && flow.ownersOnly.includes(to) && user !== "system" && (!user || (await pageRole(user, page)) !== "owner"))
    throw new HttpError(403, `„${to}“ dürfen nur Verantwortliche der Datenbank setzen.`);
}

/* ---------- Subtasks ---------- */

// A record cannot sit below itself, directly or further down.
async function checkParent(page: Page, rowId: string, fields: Field[], before: Cells, after: Cells) {
  const field = parentField(fields);
  if (!field) return;
  const parents = after[field.id];
  const next = Array.isArray(parents) ? parents[0] : undefined;
  if (!next || text(before[field.id]) === text(after[field.id])) return;
  const parentOf = async (id: string) => {
    const [r] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(and(eq(rowsTable.id, id), eq(rowsTable.page_id, page.id))).limit(1);
    if (!r) return null;
    const cells: Cells = JSON.parse(r.cells);
    const v = cells[field.id];
    return Array.isArray(v) && isWorkflowText(v[0]) ? v[0] : null;
  };
  if (next === rowId || await createsCycle(rowId, next, parentOf))
    throw new HttpError(400, "Ein Eintrag kann nicht unter sich selbst oder seinen Unteraufgaben stehen.");
}

/* ---------- WIP limits ---------- */

const groupValues = (value: Cells[string]): Cells[string][] => Array.isArray(value) ? value : [value];

// A board column with a locked limit takes no further records, however the
// record gets there (board, table, record view, automations of others).
async function checkWipLimits(page: Page, fields: Field[], before: Cells, after: Cells) {
  const raw = await batchFact(`views:${page.id}`, async () => (await orm.select({ views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1))[0]);
  const views: View[] = JSON.parse(raw?.views || "[]");
  for (const view of views) {
    if (view.type !== "board" || !view.wip) continue;
    const field = groupingField(fields, view);
    if (!field || text(before[field.id]) === text(after[field.id])) continue;
    const values = groupValues(after[field.id]);
    const old = new Set(groupValues(before[field.id]).map(groupKey));
    for (const value of values) {
      const key = groupKey(value);
      const limit = view.wip[key];
      if (!limit?.lock || old.has(key)) continue;
      const count = (await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.page_id, page.id))).filter((r) => {
        const cells: Cells = JSON.parse(r.cells);
        return groupValues(cells[field.id]).some((x) => groupKey(x) === key);
      }).length;
      if (count > limit.max) throw new HttpError(409, `„${text(value)}“ ist voll (höchstens ${limit.max}).`);
    }
  }
}

/* ---------- Hooks for every write path ---------- */

// After a record's properties changed: workflow first (throws), then
// automations. `user` is null for guests and the Git connection.
export async function rowChanged(user: Identity | null | "system", page: Page, rowId: string, before: Cells, after: Cells, fields?: Field[]) {
  const settings = await databaseSettings(page.id);
  const props = fields || (await storedFields(page.id));
  // Properties an LDAP directory keeps stay as it says (modules/contacts/contacts.ts).
  if (user !== "system") await assertContactWritable(page.id, rowId, before, after);
  // …and those a device calendar keeps (modules/calendar/device-calendars.ts).
  if (user !== "system") await assertDeviceCalendarWritable(page.id, rowId, before, after);
  await checkParent(page, rowId, props, before, after);
  await checkWipLimits(page, props, before, after);
  await checkWorkflow(user, page, props, settings, before, after);
  await recordStatusChange(page.id, rowId, props, settings, before, after, user && user !== "system" ? user.id : null);
  // Webhooks: "record done" when it just became done.
  const rule = doneRule(props, settings);
  const done = !!rule && isDone(rule, after) && !isDone(rule, before);
  if (done)
    await emitWebhook(page.workspace_id, "row.done", { pageId: page.id, rowId, cells: after }, user && user !== "system" ? user.name : null);
  // Workflows (#168): the event into the outbox, then the immediate parts.
  await recordWorkflowEvents({ page, rowId, actor: user === "system" ? null : user, event: "updated", before, after, done });
  const ran = await runRuleAutomations({ page, rowId, actor: user === "system" ? null : user, event: "updated", before });
  for (const t of ran.tasks) await runTaskActions(t);
  await runInlineWorkflows({ page, rowId, actor: user === "system" ? null : user, event: "updated", before, after, done });
  // A repeating record that became done gets its successor.
  const actor = user === "system" ? null : user;
  const had = done ? await beforeCompletion(rowId) : null;
  const next = await spawnNextRecord(actor, page.id, rowId, props, settings, before, after);
  if (next) await rowCreatedRules(actor, page, next);
  // What this completion did, for taking it back.
  if (done) await noteRecordCompletion(rowId, { field: rule.field.id, before: before[rule.field.id], after: after[rule.field.id] }, had, next);
  else if (rule && isDone(rule, before) && !isDone(rule, after)) await forgetRecordCompletion(rowId);
  // SLA tracking (#1264, modules/sla/sla-server.ts): after the rules, so a status
  // they set counts too.
  await slaRowChanged(page, rowId, before);
  // "Letzter Kontakt" / "Nächster Schritt" of the records it links (#1440).
  await contactLinksChanged(page.id, props, before, after);
  // The issue sync (modules/issues/issue-sync.ts) pushes the change.
  await queueIssuePush(page.id, rowId);
}
export async function rowCreated(user: Identity | null, page: Page, rowId: string, viaForm = false) {
  await recordWorkflowEvents({ page, rowId, actor: user, event: viaForm ? "form" : "created" });
  const ran = await runRuleAutomations({ page, rowId, actor: user, event: viaForm ? "form" : "created" });
  for (const t of ran.tasks) await runTaskActions(t);
  await runInlineWorkflows({ page, rowId, actor: user, event: viaForm ? "form" : "created" });
  // SLA tracking (#1264): the record's clock starts.
  await slaRowCreated(page, rowId);
  // "Letzter Kontakt" / "Nächster Schritt" of the records it links (#1440).
  await contactRowCreated(page.id, rowId);
  await queueIssuePush(page.id, rowId);
}

// A follow-up record (repeating records): rules and workflows as for a new one.
async function rowCreatedRules(actor: Identity | null, page: Page, rowId: string) {
  await recordWorkflowEvents({ page, rowId, actor, event: "created" });
  const ran = await runRuleAutomations({ page, rowId, actor, event: "created" });
  for (const t of ran.tasks) await runTaskActions(t);
  await runInlineWorkflows({ page, rowId, actor, event: "created" });
  await slaRowCreated(page, rowId);
}

// SLA tracking (#1264, modules/sla/sla-server.ts) announces a threshold once per
// record, target and level (automation_runs, key "sla:<database>"), runs
// the rules with the trigger "SLA at risk/missed" and emits "record.sla".
registerSlaWorkflowHooks({
  claim: (pageId, rowId, key, at) => firstRun(`sla:${pageId}`, rowId, key, at),
  runRule: async (page, rowId, ruleId) => {
    const ran = await runRuleAutomations({ page, rowId, actor: null, event: "sla", only: ruleId });
    for (const t of ran.tasks) await runTaskActions(t);
  },
  emit: (input) => emitWorkflowEvent("record.sla", input),
});

/* ---------- Overdue ---------- */

// Fires overdue rules once per record and due date.
export async function processOverdueAutomations() {
  const databases = await databasesWith("overdue");
  let fired = 0;
  const day = today();
  for (const { page_id } of databases) {
    // raw: the whole page (SELECT *) goes to automations of other modules.
    const page = (await one<Page>("SELECT * FROM pages WHERE id=?", page_id))!;
    const settings = await databaseSettings(page_id);
    const fields = await storedFields(page_id);
    const rule = doneRule(fields, settings);
    for (const a of settings.automations || []) {
      if (!a.enabled || a.trigger.type !== "overdue") continue;
      const fieldId = a.trigger.field;
      for (const raw of await rowsOf(page_id)) {
        const cells: Cells = JSON.parse(raw.cells);
        const due = cells[fieldId];
        if (!isWorkflowText(due) || due.slice(0, 10) >= day || isDone(rule, cells)) continue;
        const key = due.slice(0, 10);
        if (!(await firstRun(a.id, raw.id, key, Date.now()))) continue;
        const ran = await runRuleAutomations({ page, rowId: raw.id, actor: null, event: "overdue", only: a.id });
        fired += ran.fired;
        for (const t of ran.tasks) await runTaskActions(t);
      }
    }
  }
  return fired;
}

/* ---------- Scheduled rules ---------- */

// Creates the records of scheduled rules whose time has come, once per
// rule and scheduled time (automation_runs). A rule acts for the person who
// set it up and only while they may still edit the database.
export async function processScheduledAutomations(now = Date.now()) {
  const databases = await databasesWith("schedule");
  let created = 0;
  for (const { page_id } of databases) {
    // raw: the whole page (SELECT *) goes to automations of other modules.
    const page = (await one<Page>("SELECT * FROM pages WHERE id=?", page_id))!;
    const settings = await databaseSettings(page_id);
    for (const a of settings.automations || []) {
      if (!a.enabled || a.trigger.type !== "schedule" || !a.createdBy || !a.since) continue;
      const slot = latestSlot(a.trigger, a.since, now);
      if (!slot) continue;
      // raw: the whole account (SELECT *) acts as the Identity of the rule.
      const member = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", a.createdBy);
      const who: Identity | null = member ? { ...member, groups: [], isAdmin: false } : null;
      const role = who && await pageRole(who, page);
      if (!who || !role || role === "viewer" || page.locked) continue;
      if (!(await firstRun(a.id, "@schedule", slot.key, now))) continue;
      // The rule's graph, run for its creator (modules/workflows/inline.ts).
      const counter: Parameters<typeof runScheduledRule>[4] = { n: created, ids: [] };
      for (const rid of await runScheduledRule(a, page, who, slot, counter)) {
        const ran = await runRuleAutomations({ page, rowId: rid, actor: who, event: "created" });
        for (const t of ran.tasks) await runTaskActions(t);
        await slaRowCreated(page, rid);
        created++;
      }
      // "Aufgabe erstellen" into a task database (modules/workflows/automation-task.ts):
      // a failure costs only this date, its creator sees why in the inbox.
      if (a.actions.some((x) => x.type === "task")) {
        const fields = await storedFields(page_id);
        try {
          created += await inSavepoint(async () => await runTaskActions({ rule: a, page, fields, rowId: null, actor: who, day: slot.date, zone: a.trigger.type === "schedule" ? a.trigger.timeZone : undefined }));
        } catch (error) {
          await reportTaskFailure(page, who.id, error);
        }
      }
    }
  }
  return created;
}

const runtime: typeof globalThis & { flowplanAutomationTimer?: ReturnType<typeof setInterval> } = globalThis;
export function startAutomationWorker(onFired: () => void) {
  if (runtime.flowplanAutomationTimer) return;
  const tick = () => leaderDuty("automations", async () => {
    // Cluster mode: the leader only (modules/platform/cluster/leader.ts).
    if (await workersPaused()) return;
    try {
      if (await transactionalOverdue()) onFired();
      if (await transaction(async () => await processScheduledAutomations())) onFired();
    } catch (error) {
      console.error("Automations failed", error);
    }
  });
  runtime.flowplanAutomationTimer = setInterval(tick, 5 * 60_000);
  runtime.flowplanAutomationTimer.unref();
  setTimeout(tick, 20_000).unref();
}
const transactionalOverdue = async () => await transaction(async () => await processOverdueAutomations());
