// Workflow rules and automations: run on the server after a record was
// created or changed, inside the same transaction. A workflow violation
// throws and so undoes the change; automations add their changes in one
// pass (their own changes do not trigger further automations, so rules
// cannot loop). Overdue rules are checked by a background tick.
import { assertContactWritable } from "./contacts";
import { assertDeviceCalendarWritable } from "./device-calendar-records";
import { batchFact } from "./batch-facts";
import { all, id, inSavepoint, isLockFailure, one, run, transaction, nowText } from "./db";
import { HttpError } from "./auth";
import { pageRole } from "./permissions";
import { hiddenRowIds } from "./row-access";
import { cellText } from "./cell-text";
import { Temporal } from "./date-values";
import { computedCells } from "./database";
import { matchesFilterGroup } from "./database-filters";
import { databaseSettings } from "./database-settings";
import { doneRule, isDone, type Automation, type AutomationAction, type DatabaseSettings } from "./database-settings-schema";
import { createsCycle, parentField } from "./subtasks";
import { groupKey, groupingField } from "./database-groups";
import type { Field, Identity, Page, Row, View } from "./types";
import { latestSlot } from "./automation-schedule";
import { spawnNextRecord } from "./repeat-records";
import { beforeCompletion, forgetRecordCompletion, noteRecordCompletion } from "./completion-undo";
import { emitWebhook } from "./webhooks";
import { runInlineWorkflows, runRuleAutomations, runScheduledRule } from "./workflows/inline";
import { recordWorkflowEvents } from "./workflows/hooks";
import { queueIssuePush } from "./issue-sync-queue";
import { leaderDuty } from "./cluster/leader";
import { workersPaused } from "./instance-read-only";
import { reportTaskFailure, runTaskActions } from "./automation-task";
import { shareRequestDeciders } from "./share-requests";
import { runnerIdentity } from "./workflows/runner";
import { slaRowChanged, slaRowCreated } from "./sla-server";
import { contactLinksChanged, contactRowCreated } from "./record-contact-server";

type Cells = Record<string, unknown>;
type Event = "created" | "form" | "updated" | "overdue" | "sla" | "button";

const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
const text = (v: unknown) => (typeof v === "boolean" ? String(v) : cellText(v));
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
  const next = Array.isArray(after[field.id]) ? (after[field.id] as string[])[0] : undefined;
  if (!next || text(before[field.id]) === text(after[field.id])) return;
  const parentOf = async (id: string) => {
    const r = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", id, page.id);
    const v = r ? JSON.parse(r.cells)[field.id] : null;
    return Array.isArray(v) && typeof v[0] === "string" ? v[0] : null;
  };
  if (next === rowId || await createsCycle(rowId, next, parentOf))
    throw new HttpError(400, "Ein Eintrag kann nicht unter sich selbst oder seinen Unteraufgaben stehen.");
}

/* ---------- WIP limits ---------- */

// A board column with a locked limit takes no further records, however the
// record gets there (board, table, record view, automations of others).
async function checkWipLimits(page: Page, fields: Field[], before: Cells, after: Cells) {
  const raw = await batchFact(`views:${page.id}`, () => one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", page.id));
  const views = JSON.parse(raw?.views || "[]") as View[];
  for (const view of views) {
    if (view.type !== "board" || !view.wip) continue;
    const field = groupingField(fields, view);
    if (!field || text(before[field.id]) === text(after[field.id])) continue;
    const values = Array.isArray(after[field.id]) ? (after[field.id] as unknown[]) : [after[field.id]];
    const old = new Set((Array.isArray(before[field.id]) ? (before[field.id] as unknown[]) : [before[field.id]]).map(groupKey));
    for (const value of values) {
      const key = groupKey(value);
      const limit = view.wip[key];
      if (!limit?.lock || old.has(key)) continue;
      const count = (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", page.id)).filter((r) => {
        const v = JSON.parse(r.cells)[field.id];
        return (Array.isArray(v) ? v : [v]).some((x) => groupKey(x) === key);
      }).length;
      if (count > limit.max) throw new HttpError(409, `„${text(value)}“ ist voll (höchstens ${limit.max}).`);
    }
  }
}

/* ---------- Automations ---------- */

// Runs the automations of a database for one record. Each rule is a small
// workflow graph run by the workflow engine's immediate part
// (lib/workflows/inline.ts, docs/specs/workflows.md §2) – with the same
// results as always: the "set" values of all rules in one update, their
// own changes trigger no further rules, templates last.
export async function runAutomations(input: { page: Page; rowId: string; actor: Identity | null; event: Event; before?: Cells | null; only?: string; field?: string }) {
  return await runRuleAutomations(input);
}

/* ---------- Status history (burndown, velocity) ---------- */

// When a record became done or open again, for sprint charts, and who did
// it (schema 96, "Nur meine" below a journal day, lib/journal-completed.ts):
// the acting person; for an automation the person who set the rule up;
// null for share links, the Git connection and rules nobody set up. An
// account that no longer exists counts as nobody.
export async function recordStatusChange(pageId: string, rowId: string, fields: Field[], settings: DatabaseSettings, before: Cells, after: Cells, userId: string | null = null) {
  const rule = doneRule(fields, settings);
  if (!rule) return;
  const was = isDone(rule, before),
    now = isDone(rule, after);
  if (was === now) return;
  const by = userId && (await one<{ id: string }>("SELECT id FROM users WHERE id=?", userId)) ? userId : null;
  await run("INSERT INTO row_status_log(id,page_id,row_id,done,at,user_id) VALUES(?,?,?,?,?,?)", id(), pageId, rowId, now ? 1 : 0, Date.now(), by);
}

/* ---------- Hooks for every write path ---------- */

// After a record's properties changed: workflow first (throws), then
// automations. `user` is null for guests and the Git connection.
export async function rowChanged(user: Identity | null | "system", page: Page, rowId: string, before: Cells, after: Cells, fields?: Field[]) {
  const settings = await databaseSettings(page.id);
  const props = fields || (JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))!.fields) as Field[]);
  // Properties an LDAP directory keeps stay as it says (lib/contacts.ts).
  if (user !== "system") await assertContactWritable(page.id, rowId, before, after);
  // …and those a device calendar keeps (lib/device-calendars.ts).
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
  await runAutomations({ page, rowId, actor: user === "system" ? null : user, event: "updated", before });
  await runInlineWorkflows({ page, rowId, actor: user === "system" ? null : user, event: "updated", before, after, done });
  // A repeating record that became done gets its successor.
  const actor = user === "system" ? null : user;
  const had = done ? await beforeCompletion(rowId) : null;
  const next = await spawnNextRecord(actor, page.id, rowId, props, settings, before, after);
  if (next) await rowCreatedRules(actor, page, next);
  // What this completion did, for taking it back.
  if (done) await noteRecordCompletion(rowId, { field: rule.field.id, before: before[rule.field.id], after: after[rule.field.id] }, had, next);
  else if (rule && isDone(rule, before) && !isDone(rule, after)) await forgetRecordCompletion(rowId);
  // SLA tracking (#1264, lib/sla-server.ts): after the rules, so a status
  // they set counts too.
  await slaRowChanged(page, rowId, before);
  // "Letzter Kontakt" / "Nächster Schritt" of the records it links (#1440).
  await contactLinksChanged(page.id, props, before, after);
  // The issue sync (lib/issue-sync.ts) pushes the change.
  await queueIssuePush(page.id, rowId);
}
// A button was pressed in a record (#2087, lib/record-button-server.ts): its
// rules and workflows, and what follows a change they made. A column with a
// locked limit takes no record by a button either.
export async function rowPressed(user: Identity, page: Page, rowId: string, before: Cells, fields: Field[], field: string) {
  await recordWorkflowEvents({ page, rowId, actor: user, event: "button", field });
  const ran = await runAutomations({ page, rowId, actor: user, event: "button", field });
  const started = await runInlineWorkflows({ page, rowId, actor: user, event: "button", field });
  const after = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))?.cells || "{}") as Cells;
  if (JSON.stringify(after) !== JSON.stringify(before)) {
    await checkWipLimits(page, fields, before, after);
    await slaRowChanged(page, rowId, before);
    await contactLinksChanged(page.id, fields, before, after);
    await queueIssuePush(page.id, rowId);
  }
  return { ran, started };
}
export async function rowCreated(user: Identity | null, page: Page, rowId: string, viaForm = false) {
  await recordWorkflowEvents({ page, rowId, actor: user, event: viaForm ? "form" : "created" });
  await runAutomations({ page, rowId, actor: user, event: viaForm ? "form" : "created" });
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
  await runAutomations({ page, rowId, actor, event: "created" });
  await runInlineWorkflows({ page, rowId, actor, event: "created" });
  await slaRowCreated(page, rowId);
}

/* ---------- Overdue ---------- */

// Each database in a transaction of its own: what fails in one costs
// neither the others nor what they did already. A record somebody held too
// long is no failure of the rule: this database is undone as a whole and
// comes again with the next round. Returns the sum.
async function perDatabase(trigger: "overdue" | "schedule", work: (page: Page, settings: DatabaseSettings) => Promise<number>) {
  const databases = await all<{ page_id: string }>(
    `SELECT d.page_id FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.deleted_at IS NULL AND d.settings LIKE '%"${trigger}"%'`,
  );
  let n = 0;
  for (const { page_id } of databases)
    try {
      n += await transaction(async () => {
        const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", page_id);
        return page ? await work(page, await databaseSettings(page_id)) : 0;
      });
    } catch (error) {
      console.error(`Automations (${trigger}) of ${page_id} failed`, error);
    }
  return n;
}
// Who hears that a rule failed in the background: whoever set it up, or,
// when they are gone or no longer see the database, those who manage it.
async function failureRecipients(rule: Automation, page: Page): Promise<string[]> {
  const creator = await runnerIdentity(rule.createdBy);
  if (creator && (await pageRole(creator, page))) return [creator.id];
  return (await shareRequestDeciders(page)).map((owner) => owner.id);
}

// Fires overdue rules once per record and due date. A record a rule fails
// on is not tried again (its key stays, only the rule's work is undone);
// the first failure of a rule in a round is told, not each record's.
export async function processOverdueAutomations() {
  const day = today();
  return await perDatabase("overdue", async (page, settings) => {
    const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))!.fields) as Field[];
    const rule = doneRule(fields, settings);
    let fired = 0;
    for (const a of settings.automations || []) {
      if (!a.enabled || a.trigger.type !== "overdue") continue;
      const fieldId = a.trigger.field;
      let failure: { error: unknown } | null = null;
      for (const raw of await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", page.id)) {
        const cells = JSON.parse(raw.cells) as Cells;
        const due = cells[fieldId];
        if (typeof due !== "string" || due.slice(0, 10) >= day || isDone(rule, cells)) continue;
        const key = due.slice(0, 10);
        const fresh = await run(
          "INSERT INTO automation_runs(automation_id,row_id,key,at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
          a.id,
          raw.id,
          key,
          Date.now(),
        );
        if (!fresh.changes) continue;
        try {
          fired += await inSavepoint(async () => await runAutomations({ page, rowId: raw.id, actor: null, event: "overdue", only: a.id }));
        } catch (error) {
          if (isLockFailure(error)) throw error;
          failure ??= { error };
        }
      }
      if (failure) await reportTaskFailure(page, await failureRecipients(a, page), failure.error);
    }
    return fired;
  });
}

/* ---------- Scheduled rules ---------- */

// Creates the records of scheduled rules whose time has come, once per
// rule and scheduled time (automation_runs). A rule acts for the person who
// set it up and only while they may still edit the database. A failure
// costs only this date, its creator sees why in the inbox.
export async function processScheduledAutomations(now = Date.now()) {
  return await perDatabase("schedule", async (page, settings) => {
    let created = 0;
    for (const a of settings.automations || []) {
      if (!a.enabled || a.trigger.type !== "schedule" || !a.createdBy || !a.since) continue;
      const slot = latestSlot(a.trigger, a.since, now);
      if (!slot) continue;
      const member = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", a.createdBy);
      const who = member ? ({ ...member, groups: [], isAdmin: false } as Identity) : null;
      const role = who && await pageRole(who, page);
      if (!who || !role || role === "viewer" || page.locked) continue;
      const fresh = await run(
        "INSERT INTO automation_runs(automation_id,row_id,key,at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
        a.id,
        "@schedule",
        slot.key,
        now,
      );
      if (!fresh.changes) continue;
      // The rule's graph, run for its creator (lib/workflows/inline.ts).
      const before = created;
      try {
        created += await inSavepoint(async () => {
          const made = await runScheduledRule(a, page, who, slot, { n: before, ids: [] });
          for (const rid of made) {
            await runAutomations({ page, rowId: rid, actor: who, event: "created" });
            await slaRowCreated(page, rid);
          }
          return made.length;
        });
      } catch (error) {
        if (isLockFailure(error)) throw error;
        await reportTaskFailure(page, [who.id], error);
      }
      // "Aufgabe erstellen" into a task database (lib/automation-task.ts).
      if (a.actions.some((x) => x.type === "task")) {
        const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))!.fields) as Field[];
        try {
          created += await inSavepoint(async () => await runTaskActions({ rule: a, page, fields, rowId: null, actor: who, day: slot.date, zone: a.trigger.type === "schedule" ? a.trigger.timeZone : undefined }));
        } catch (error) {
          if (isLockFailure(error)) throw error;
          await reportTaskFailure(page, [who.id], error);
        }
      }
    }
    return created;
  });
}

const runtime = globalThis as typeof globalThis & { flowplanAutomationTimer?: ReturnType<typeof setInterval> };
export function startAutomationWorker(onFired: () => void) {
  if (runtime.flowplanAutomationTimer) return;
  const tick = () => leaderDuty("automations", async () => {
    // Cluster mode: the leader only (lib/cluster/leader.ts).
    if (await workersPaused()) return;
    for (const round of [processOverdueAutomations, () => processScheduledAutomations()])
      try {
        if (await round()) onFired();
      } catch (error) {
        console.error("Automations failed", error);
      }
  });
  runtime.flowplanAutomationTimer = setInterval(tick, 5 * 60_000);
  runtime.flowplanAutomationTimer.unref();
  setTimeout(tick, 20_000).unref();
}
