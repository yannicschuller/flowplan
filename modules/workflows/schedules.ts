// Time triggers of workflows (docs/specs/workflows.md §8.13): a tick of the
// leader every minute for schedules (latestSlot(), as the database rules
// use it – missed slots are not made up one by one) and date triggers of
// records. Every hit becomes an event with a dedupe key and an
// automation_runs entry: a leader change may run a tick twice, an event
// still comes once. Retention runs here once a day as well.
import { and, desc, eq } from "drizzle-orm";
import { transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { workflowTriggersTable } from "@/modules/platform/db-schema/workflow-triggers";
import { workflowsTable } from "@/modules/platform/db-schema/workflows";
import { automationRunsTable } from "./db-schema/automation-runs";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import { latestSlot } from "./automation-schedule";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import type { Row } from "@/modules/shared/types";
import { doneRule, isDone, type ScheduleTrigger } from "@/modules/database-model/database-settings-schema";
import { Temporal } from "@/modules/shared/date-values";
import { emitWorkflowEvent } from "./events";
import type { WorkflowNode } from "./graph";
import { graphOf } from "./graph-store";
import { databaseFields, isWorkflowText } from "./nodes/data";
import { workflowRetention } from "./retention";
import { flushNotices } from "./notices";

type TriggerRow = { page_id: string; node_id: string; version_id: string; workspace_id: string; config: string; activated_at: number | null };

const localNow = (now: number, zone: string) => {
  try {
    return Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone);
  } catch {
    return Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO("UTC");
  }
};
// The day of a date cell in the workflow's time zone: a moment ("…T01:00Z")
// on the day it falls on there, as the views read it; a date as written.
function cellDay(value: string, zone: string) {
  if (value.length > 10 && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return localNow(ms, zone).toPlainDate().toString();
  }
  return value.slice(0, 10);
}
async function once(pageId: string, nodeId: string, rowId: string, key: string, now: number) {
  return !!(await changes(orm.insert(automationRunsTable).values({ automation_id: `wf:${pageId}:${nodeId}`, row_id: rowId, key, at: now }).onConflictDoNothing()));
}

// The active triggers of a kind with their workflow's activation.
function activeTriggers(kind: string): Promise<TriggerRow[]> {
  const t = workflowTriggersTable;
  const w = workflowsTable;
  return orm
    .select({ page_id: t.page_id, node_id: t.node_id, version_id: t.version_id, workspace_id: t.workspace_id, config: t.config, activated_at: w.activated_at })
    .from(t)
    .innerJoin(w, and(eq(w.page_id, t.page_id), eq(w.status, "active")))
    .where(eq(t.kind, kind));
}

async function firedBefore(automationId: string, rowId: string, key: string) {
  const runs = automationRunsTable;
  const [hit] = await orm
    .select({ one: runs.at })
    .from(runs)
    .where(and(eq(runs.automation_id, automationId), eq(runs.row_id, rowId), eq(runs.key, key)))
    .limit(1);
  return !!hit;
}

export async function processWorkflowSchedules(now = Date.now()) {
  let emitted = 0;
  const schedules = await activeTriggers("schedule");
  for (const t of schedules) {
    const graph = await graphOf({ id: "", version_id: t.version_id });
    const c: WorkflowNode["config"] = JSON.parse(t.config);
    const freq = c.freq || "daily";
    const trigger: ScheduleTrigger = {
      type: "schedule",
      freq: freq === "daily" || freq === "weekly" ? freq : "monthly",
      interval: Number(c.interval || 1),
      weekday: Number(c.weekday || 1),
      day: Number(c.day || 1),
      time: String(c.time || "09:00"),
      timeZone: String(c.timeZone || graph?.settings.timeZone || "UTC"),
    };
    // The rhythm ("every 2 weeks") counts from the last slot that fired, so
    // republishing or resuming keeps it; slots from before the activation
    // (while paused) are not made up.
    const activated = t.activated_at || now;
    const runs = automationRunsTable;
    const [last] = await orm
      .select({ key: runs.key })
      .from(runs)
      .where(and(eq(runs.automation_id, `wf:${t.page_id}:${t.node_id}`), eq(runs.row_id, "@schedule")))
      .orderBy(desc(runs.key))
      .limit(1);
    let since = activated;
    if (last && /^\d{4}-\d{2}-\d{2}T/.test(last.key)) {
      try {
        // The start of that day in the schedule's time zone.
        const start = Temporal.PlainDate.from(last.key.slice(0, 10)).toZonedDateTime(trigger.timeZone).epochMilliseconds;
        if (start <= now) since = start;
      } catch {
        // An unknown time zone: latestSlot() finds no slot either.
      }
    }
    const anchor = new Date(since).toISOString();
    const slot = latestSlot(trigger, anchor, now);
    if (!slot || slot.at < activated) continue;
    await transaction(async () => {
      if (!(await once(t.page_id, t.node_id, "@schedule", slot.key, now))) return;
      await emitWorkflowEvent("schedule", {
        workspaceId: t.workspace_id,
        payload: { workflow: t.page_id, node: t.node_id, slot: { date: slot.date, time: trigger.time, key: slot.key } },
        dedupeKey: `wf:${t.page_id}:${t.node_id}:${slot.key}`,
        checked: true,
      });
      emitted++;
    });
  }
  // Date triggers: "date reached" (with an offset and an optional time) or
  // "overdue and open", once per record, date and node.
  const dates = await activeTriggers("record.date");
  for (const t of dates) {
    const graph = await graphOf({ id: "", version_id: t.version_id });
    const c: { database: string; field: string; offsetDays?: number; time?: string; mode?: string } = JSON.parse(t.config);
    const [db] = await orm.select({ id: pagesTable.id, deleted_at: pagesTable.deleted_at }).from(pagesTable).where(eq(pagesTable.id, c.database)).limit(1);
    if (!db || db.deleted_at) continue;
    const zone = graph?.settings.timeZone || "UTC";
    const local = localNow(now, zone);
    const today = local.toPlainDate().toString();
    const clock = `${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")}`;
    const activatedDay = localNow(t.activated_at || now, zone).toPlainDate().toString();
    const fields = await databaseFields(db.id);
    const rule = doneRule(fields, await databaseSettings(db.id));
    for (const row of await orm.select({ id: rowsTable.id, cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.page_id, db.id))) {
      const cells: Row["cells"] = JSON.parse(row.cells);
      const value = cells[c.field];
      if (!isWorkflowText(value) || !/^\d{4}-\d{2}-\d{2}/.test(value)) continue;
      let due: string;
      try {
        // A day that does not exist ("2026-13-45", stored by an older API
        // call) is no date: this record waits, the others go on (#1635).
        due = Temporal.PlainDate.from(cellDay(value, zone), { overflow: "reject" }).toString();
      } catch {
        continue;
      }
      const keyOf = (day: string) => (c.mode === "overdue" ? day : `${day}${c.offsetDays ? `${c.offsetDays > 0 ? "+" : ""}${c.offsetDays}` : ""}`);
      let key: string | null = null;
      if (c.mode === "overdue") {
        if (due < today && !isDone(rule, cells)) key = keyOf(due);
      } else {
        const target = Temporal.PlainDate.from(due).add({ days: c.offsetDays || 0 }).toString();
        // Reached today (or since activation), at the time if one is set.
        if (target <= today && target >= activatedDay && (!c.time || target < today || clock >= c.time)) key = keyOf(due);
      }
      if (!key) continue;
      const k = key;
      // Fired before under the UTC day of the moment (before it was read in the zone): not again.
      const utcKey = keyOf(value.slice(0, 10));
      if (utcKey !== k && (await firedBefore(`wf:${t.page_id}:${t.node_id}`, row.id, utcKey))) continue;
      await transaction(async () => {
        if (!(await once(t.page_id, t.node_id, row.id, k, now))) return;
        await emitWorkflowEvent("record.date", {
          workspaceId: t.workspace_id,
          scopeId: db.id,
          pageId: db.id,
          rowId: row.id,
          payload: { workflow: t.page_id, node: t.node_id, date: due },
          dedupeKey: `wf:${t.page_id}:${t.node_id}:${row.id}:${k}`,
          checked: true,
        });
        emitted++;
      });
    }
  }
  return emitted;
}

const holder: typeof globalThis & { flowplanWorkflowSchedule?: ReturnType<typeof setInterval>; flowplanWorkflowRetentionDay?: string } = globalThis;
// Whether the schedules' round runs: not while the instance moves, nor
// while workflows are switched off for it (#386) – no schedule fires; once
// on again, only the latest slot missed fires (as after a restart).
export async function workflowSchedulesPaused() {
  return (await workersPaused()) || (await moduleOff("workflows"));
}
export function startWorkflowSchedules() {
  if (holder.flowplanWorkflowSchedule) return;
  const tick = () => leaderDuty("workflow-schedules", async () => {
    // Cluster mode: the leader only (modules/platform/cluster/leader.ts).
    if (await workflowSchedulesPaused()) return;
    // Each step on its own: an error in one leaves the others running (#1635).
    try {
      await processWorkflowSchedules();
    } catch (error) {
      console.error("Workflow schedules failed", error);
    }
    try {
      await flushNotices();
    } catch (error) {
      console.error("Workflow notices failed", error);
    }
    try {
      const day = new Date().toISOString().slice(0, 10);
      if (holder.flowplanWorkflowRetentionDay !== day) {
        holder.flowplanWorkflowRetentionDay = day;
        await workflowRetention();
      }
    } catch (error) {
      console.error("Workflow retention failed", error);
    }
  });
  holder.flowplanWorkflowSchedule = setInterval(tick, 60_000);
  holder.flowplanWorkflowSchedule.unref?.();
  setTimeout(tick, 15_000).unref?.();
}
