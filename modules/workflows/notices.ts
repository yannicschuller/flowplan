// Messages of the kind "workflow_ops" (docs/specs/workflows.md §6.4, §8.6,
// §8.8): failed runs to the person a workflow runs as (the first failure
// after a success at once, then at most once an hour as a summary), pauses
// to the people responsible, cascade and rate limits hourly, an exhausted
// AI budget once a day. Throttled per workflow and kind in
// workflow_notices, so a cluster sends each message once; in the language
// of each recipient (modules/platform/user-locale.ts).
import { and, desc, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { workflowRunsTable } from "@/modules/platform/db-schema/workflow-runs";
import { workflowsTable } from "@/modules/platform/db-schema/workflows";
import { workflowNoticesTable } from "./db-schema/workflow-notices";
import { pageRole } from "@/modules/workspaces/permissions";
import { securityEvent } from "@/modules/platform/security-recorder";
import type { Page } from "@/modules/shared/types";
import { opsNotify } from "./ops-notify";

export { opsNotify } from "./ops-notify";

const HOUR = 3_600_000;

// Once per `everyMs` per workflow and kind; otherwise counted as pending.
async function throttled(pageId: string, kind: string, everyMs: number, detail: string, now = Date.now()): Promise<{ send: boolean; pending: number }> {
  const n = workflowNoticesTable;
  await orm
    .insert(n)
    .values({ page_id: pageId, kind, sent_at: 0, pending: 0, detail: "" })
    .onConflictDoNothing({ target: [n.page_id, n.kind] });
  const due = await changes(
    orm
      .update(n)
      .set({ sent_at: now, pending: 0, detail: detail.slice(0, 500) })
      .where(and(eq(n.page_id, pageId), eq(n.kind, kind), lte(n.sent_at, now - everyMs))),
  );
  if (due) {
    return { send: true, pending: 0 };
  }
  await orm
    .update(n)
    .set({ pending: sql`${n.pending}+1`, detail: detail.slice(0, 500) })
    .where(and(eq(n.page_id, pageId), eq(n.kind, kind)));
  return { send: false, pending: 0 };
}
const workflowInfo = async (pageId: string) => {
  const w = workflowsTable;
  const p = pagesTable;
  const [info] = await orm
    .select({ title: p.title, runner_id: w.runner_id, created_by: p.created_by, workspace_id: p.workspace_id })
    .from(w)
    .innerJoin(p, eq(p.id, w.page_id))
    .where(eq(w.page_id, pageId))
    .limit(1);
  return info;
};

// A live run failed (§8.6).
export async function noteRunFailed(pageId: string, message: string, firstAfterSuccess: boolean, now = Date.now()) {
  const wf = await workflowInfo(pageId);
  if (!wf?.runner_id) return;
  const title = wf.title || "Workflow";
  if (firstAfterSuccess) {
    const n = workflowNoticesTable;
    await orm
      .insert(n)
      .values({ page_id: pageId, kind: "failed", sent_at: now, pending: 0, detail: message.slice(0, 500) })
      .onConflictDoUpdate({ target: [n.page_id, n.kind], set: { sent_at: sql`excluded.sent_at`, pending: 0, detail: sql`excluded.detail` } });
    await opsNotify([wf.runner_id], pageId, (tr) => tr(`Workflow „${title}“: Ein Lauf ist fehlgeschlagen – ${message}`, `Workflow “${title}”: a run failed – ${message}`));
    return;
  }
  const t = await throttled(pageId, "failed", HOUR, message, now);
  if (t.send) await opsNotify([wf.runner_id], pageId, (tr) => tr(`Workflow „${title}“: Ein Lauf ist fehlgeschlagen – ${message}`, `Workflow “${title}”: a run failed – ${message}`));
}

// Pending summaries whose hour is over (the leader's tick).
export async function flushNotices(now = Date.now()) {
  const t = workflowNoticesTable;
  const due = await orm
    .select({ page_id: t.page_id, kind: t.kind, pending: t.pending, detail: t.detail })
    .from(t)
    .where(and(gt(t.pending, 0), lte(t.sent_at, now - HOUR)))
    .limit(200);
  for (const n of due) {
    const taken = await changes(
      orm
        .update(t)
        .set({ sent_at: now, pending: 0 })
        .where(and(eq(t.page_id, n.page_id), eq(t.kind, n.kind), eq(t.pending, n.pending))),
    );
    if (!taken) continue;
    const wf = await workflowInfo(n.page_id);
    if (!wf?.runner_id) continue;
    const title = wf.title || "Workflow";
    const count = n.pending;
    if (n.kind === "failed")
      await opsNotify([wf.runner_id], n.page_id, (tr) => tr(`Workflow „${title}“: ${count} Läufe fehlgeschlagen, zuletzt: ${n.detail}`, `Workflow “${title}”: ${count} runs failed, last: ${n.detail}`));
    else if (n.kind === "cascade" || n.kind === "throttled")
      await opsNotify([wf.runner_id], n.page_id, (tr) => limitText(tr, n.kind, title, count));
  }
}

const limitText = (tr: (de: string, en: string) => string, kind: string, title: string, count: number) =>
  kind === "cascade"
    ? tr(`Workflow „${title}“: Kaskade gestoppt (Tiefe überschritten), ${count}× in der letzten Stunde.`, `Workflow “${title}”: cascade stopped (depth exceeded), ${count}× in the last hour.`)
    : tr(`Workflow „${title}“: Ereignisse verworfen (Läufe je Minute überschritten), ${count}× in der letzten Stunde.`, `Workflow “${title}”: events dropped (runs per minute exceeded), ${count}× in the last hour.`);

// Cascade stopped or events dropped (§8.8): a message at most hourly, and
// a security event while it keeps happening.
export async function noteLimit(pageId: string, kind: "cascade" | "throttled", now = Date.now()) {
  const t = await throttled(pageId, kind, HOUR, "", now);
  if (!t.send) return;
  const wf = await workflowInfo(pageId);
  if (!wf) return;
  await opsNotify([wf.runner_id], pageId, (tr) => limitText(tr, kind, wf.title || "Workflow", 1));
  securityEvent("workflow.limit", { actorId: wf.runner_id, detail: `${kind} ${pageId}` });
}

// The AI budget of the day is used up: one message a day.
export async function noteAiBudget(pageId: string, now = Date.now()) {
  const t = await throttled(pageId, "ai_budget", 20 * HOUR, "", now);
  if (!t.send) return;
  const wf = await workflowInfo(pageId);
  if (!wf) return;
  const title = wf.title || "Workflow";
  await opsNotify([wf.runner_id], pageId, (tr) => tr(`Workflow „${title}“: Das KI-Budget für heute ist aufgebraucht.`, `Workflow “${title}”: today’s AI budget is used up.`));
}

// The people responsible for a workflow page: who it runs as, who created
// it, the workspace's owners – and, when `editors`, everyone who may edit it.
async function responsible(pageId: string, editors: boolean) {
  const wf = await workflowInfo(pageId);
  if (!wf) return [];
  const people = [wf.runner_id, wf.created_by];
  if (wf.workspace_id === null) return people;
  const members = await orm.select({ user_id: membersTable.user_id, role: membersTable.role }).from(membersTable).where(eq(membersTable.workspace_id, wf.workspace_id)).limit(500);
  for (const m of members) if (m.role === "owner") people.push(m.user_id);
  if (editors) {
    // raw: a whole-row read of the page (Page), as other modules read it
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
    if (!page) return people;
    const ids = members.filter((m) => m.role !== "viewer").map((m) => m.user_id);
    const u = usersTable;
    const users = await orm
      .select({ id: u.id, name: u.name, email: u.email, created_at: u.created_at })
      .from(u)
      .where(and(inArray(u.id, ids), eq(u.disabled, 0)));
    const byId = new Map(users.map((user) => [user.id, user]));
    for (const id of ids) {
      const user = byId.get(id);
      if (!user) continue;
      const role = await pageRole({ ...user, created_at: user.created_at ?? "", disabled: 0, groups: [], isAdmin: false }, page);
      if (role === "editor" || role === "owner") people.push(id);
    }
  }
  return people;
}

// A workflow paused by itself (§8.6, §8.10): its responsible people hear it.
export async function notePause(pageId: string, status: "paused" | "auto_paused", reason: string) {
  const wf = await workflowInfo(pageId);
  if (!wf) return;
  const title = wf.title || "Workflow";
  const people = await responsible(pageId, status === "paused");
  await opsNotify(people, pageId, (tr) =>
    status === "auto_paused"
      ? tr(`Workflow „${title}“ wurde automatisch pausiert: ${reason}`, `Workflow “${title}” was paused automatically: ${reason}`)
      : tr(`Workflow „${title}“ wurde pausiert: ${reason} Jemand mit Bearbeitungsrechten kann ihn neu aktivieren.`, `Workflow “${title}” was paused: ${reason} Someone with edit rights can activate it again.`),
  );
  if (status === "auto_paused") securityEvent("workflow.auto_paused", { actorId: wf.runner_id, detail: `${pageId}: ${reason}`.slice(0, 300) });
}

// The 50 % rule (§8.6): of the last 20 live runs within an hour, more than
// half failed (limit failures do not count) – judged once at least 10 ran.
export async function checkFailureRate(pageId: string, now = Date.now()) {
  const r = workflowRunsTable;
  const runs = await orm
    .select({ status: r.status })
    .from(r)
    .where(
      and(
        eq(r.page_id, pageId),
        eq(r.mode, "live"),
        gt(r.finished_at, now - HOUR),
        inArray(r.status, ["succeeded", "failed"]),
        or(isNull(r.error_kind), ne(r.error_kind, "limit")),
      ),
    )
    .orderBy(desc(r.finished_at))
    .limit(20);
  if (runs.length < 10) return false;
  return runs.filter((r) => r.status === "failed").length * 2 > runs.length;
}
