import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { all, audit, run } from "@/modules/platform/db";
import { pageRole, requireMember } from "@/modules/workspaces/permissions";
import { ct } from "@/modules/platform/content-locale";
import type { Identity } from "@/modules/shared/types";
import { requireAi } from "./run";
import { actionCatalog, editable, executeAction, type AiAction, type ActionResult } from "./actions";
import { RESULT_TYPES, type ResultType, type ResultSettings, type ResultTarget } from "./results-core";
import { allowedTypes, day, prepareWithMeetings, proposeWithMeetings, proposeResultsInput, resolveSource, resultHash, resultSourceSchema, RESULT_LIMITS, targetSchema, validTarget, type ResultSourceInput } from "./results-proposal";
export { proposeResultsInput, resultHash, resultSourceSchema, resultsSystem, RESULT_LIMITS, type ResultSourceInput, type ResultsProposal } from "./results-proposal";

export async function resultSettings(workspaceId: string): Promise<ResultSettings> {
  const { meetingSettings } = await import("@/modules/meetings/meetings");
  return (await meetingSettings(workspaceId)).results;
}

export async function proposeResults(user: Identity, raw: Parameters<typeof proposeResultsInput.parse>[0], signal?: AbortSignal) {
  return proposeWithMeetings(await import("@/modules/meetings/meetings"), user, raw, signal);
}

export async function prepareResults(user: Identity, workspaceId: string, source: ResultSourceInput) {
  return prepareWithMeetings(await import("@/modules/meetings/meetings"), user, workspaceId, source);
}

// ---- Run ----

const itemInput = z.object({
  id: z.string().regex(/^[0-9a-f]{32}$/),
  type: z.enum(RESULT_TYPES),
  text: z.string().trim().min(1).max(RESULT_LIMITS.text),
  assignee: z.uuid().nullish(),
  due: day.nullish(),
  reason: z.string().trim().max(1000).nullish(),
  databaseId: z.uuid().optional(),
  cells: z.record(z.string().max(200), z.unknown()).optional(),
  markdown: z.string().max(RESULT_LIMITS.markdown).optional(),
  proposal: z.object({ fields: z.array(z.unknown()).min(1).max(40), rows: z.array(z.unknown()).max(10).default([]) }).optional(),
  start: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    .nullish(),
  duration: z.number().int().min(5).max(24 * 60).optional(),
  attendees: z.array(z.uuid()).max(100).optional(),
  agenda: z.string().max(5000).optional(),
  fromSummary: z.boolean().optional(),
});
export const runResultsInput = z.object({
  workspaceId: z.uuid(),
  source: resultSourceSchema,
  items: z.array(itemInput).min(1).max(RESULT_LIMITS.items),
  targets: z.object({ tasks: targetSchema.default(null), decisions: targetSchema.default(null) }),
  // Where pages and new databases go.
  spaceId: z.uuid().nullish(),
  remember: z.object({ tasks: z.boolean().optional(), decisions: z.boolean().optional() }).default({}),
  timeZone: z.string().min(1).max(100).default("UTC"),
  today: day.optional(),
});
export type ResultRunItem = { id: string; type: ResultType; ok: boolean; error?: string; pageId?: string; rowId?: string; title?: string; undo?: ActionResult["undo"] };

const failure = (error: Parameters<typeof z.util.getParsedType>[0]) =>
  error instanceof HttpError ? error.message : error instanceof z.ZodError ? "Ungültige Eingabe." : "Die Aktion ist nicht möglich.";

export async function runResults(user: Identity, raw: Parameters<typeof runResultsInput.parse>[0]): Promise<{ results: ResultRunItem[]; told: number }> {
  const input = runResultsInput.parse(raw);
  await requireMember(user, input.workspaceId);
  await requireAi(user, "actions", { workspaceId: input.workspaceId });
  const settings = await resultSettings(input.workspaceId);
  const resolved = await resolveSource(await import("@/modules/meetings/meetings"), user, input.workspaceId, input.source, settings, input.today || new Date().toISOString().slice(0, 10));
  const types = new Set(await allowedTypes(input.workspaceId, settings));
  const catalog = await actionCatalog(user, { workspaceId: input.workspaceId, pageId: resolved.rowId ? null : resolved.page.id });
  const targets = {
    tasks: validTarget(input.targets.tasks, { catalog, resolved, group: "tasks" }),
    decisions: validTarget(input.targets.decisions, { catalog, resolved, group: "decisions" }),
  };
  const added = new Set(
    (await all<{ hash: string }>(`SELECT hash FROM ai_results WHERE source=? AND hash IN (${input.items.map(() => "?").join(",")})`, resolved.key, ...input.items.map((i) => i.id))).map((r) => r.hash),
  );
  const results: ResultRunItem[] = [];
  const done = (item: z.infer<typeof itemInput>, result: Partial<ResultRunItem> & { ok: boolean }) => results.push({ id: item.id, type: item.type, ...result });
  const items = input.items.filter((item) => {
    if (!types.has(item.type)) {
      done(item, { ok: false, error: "Diese Art von Ergebnis ist ausgeschaltet." });
      return false;
    }
    if (added.has(item.id)) {
      done(item, { ok: false, error: "Schon aus dieser Quelle hinzugefügt." });
      return false;
    }
    return true;
  });
  // Space and parent of new pages: the chosen space, below the source page
  // when it is there and may be changed.
  const spaceId = input.spaceId && catalog.spaces.some((s) => s.id === input.spaceId) ? input.spaceId : null;
  const parentId = spaceId === resolved.page.space_id && !resolved.rowId && editable(await pageRole(user, resolved.page)) ? resolved.page.id : null;
  const exec = async (list: z.infer<typeof itemInput>[], action: AiAction) => {
    try {
      const result = await executeAction(user, input.workspaceId, action);
      for (const item of list) done(item, { ok: result.ok, pageId: result.pageId, rowId: result.rowId, title: result.title, undo: list.length === 1 ? result.undo : undefined });
      return result.ok;
    } catch (error) {
      if (!(error instanceof HttpError) && !(error instanceof z.ZodError)) console.error("Ergebnis fehlgeschlagen:", error instanceof Error ? error.message : String(error));
      for (const item of list) done(item, { ok: false, error: failure(error) });
      return false;
    }
  };
  const asRecord = async (item: z.infer<typeof itemInput>, target: Extract<ResultTarget, { kind: "database" }>) => {
    const f = target.fields;
    const cells: Record<string, string> = {};
    if (f.title) cells[f.title] = item.text;
    if (item.type === "task") {
      if (f.assignee && item.assignee) cells[f.assignee] = item.assignee;
      if (f.due && item.due) cells[f.due] = item.due;
    } else {
      if (f.reason && item.reason) cells[f.reason] = item.reason;
      if (f.date) cells[f.date] = resolved.date;
    }
    return await exec([item], { tool: "create_record", databaseId: target.databaseId, cells });
  };
  // What the meeting's summary has: its items by id, with their words there.
  const seededIds = new Map(resolved.seeded.map((i) => [resultHash(i.type, i.text), i.text] as const));
  const decisionsMarkdown = (list: z.infer<typeof itemInput>[]) =>
    `### ${ct("Entscheidungen", "Decisions")}\n\n${list.map((d) => `- ${d.text.replace(/\n/g, " ")}${d.reason ? ` (${d.reason.replace(/\n/g, " ")})` : ""}`).join("\n")}`;
  let told = 0;
  const tdb = (t: ResultTarget | null) => (t?.kind === "database" ? t : null);
  const missing = (item: z.infer<typeof itemInput>) => done(item, { ok: false, error: "Kein Ziel gewählt." });

  // Tasks
  const tasks = items.filter((i) => i.type === "task");
  if (tasks.length) {
    const target = targets.tasks;
    if (!target) tasks.forEach(missing);
    else if (target.kind === "summary") {
      // They are in the summary already: accepting tells their people.
      const summary = tasks.filter((t) => seededIds.has(t.id));
      for (const item of summary) done(item, { ok: true, pageId: resolved.page.id });
      if (resolved.meetingId && resolved.pendingAssignees && summary.some((t) => t.assignee)) {
        const { confirmMeetingAssignees } = await import("@/modules/meetings/meetings");
        told = (await confirmMeetingAssignees(user, resolved.meetingId, { notify: true })).told;
      }
      // Others (not in the summary) as a list on the page, if it may be changed.
      const others = tasks.filter((t) => !seededIds.has(t.id));
      if (others.length && !catalog.currentPage) others.forEach(missing);
      else if (others.length)
        await exec(others, { tool: "create_tasks", pageId: catalog.currentPage!.id, tasks: others.map((t) => ({ text: t.text, assignee: t.assignee ?? null, due: t.due ?? null })) });
    } else if (target.kind === "page") {
      await exec(tasks, { tool: "create_tasks", pageId: target.pageId, tasks: tasks.map((t) => ({ text: t.text, assignee: t.assignee ?? null, due: t.due ?? null })) });
    } else {
      // The summary's own words (the person may have changed them here).
      const moved: string[] = [];
      for (const item of tasks) if ((await asRecord(item, target)) && seededIds.has(item.id)) moved.push(seededIds.get(item.id)!);
      if (moved.length && resolved.meetingId) {
        const { moveSummaryTasks } = await import("@/modules/meetings/meetings");
        const db = catalog.databases.find((d) => d.id === target.databaseId)!;
        await moveSummaryTasks(user, resolved.meetingId, moved, moved.length === 1 ? ct(`1 Aufgabe steht jetzt in „${db.title}“.`, `1 task is now in “${db.title}”.`) : ct(`${moved.length} Aufgaben stehen jetzt in „${db.title}“.`, `${moved.length} tasks are now in “${db.title}”.`));
      }
    }
  }
  // Decisions
  const decisions = items.filter((i) => i.type === "decision");
  if (decisions.length) {
    const target = targets.decisions;
    if (!target) decisions.forEach(missing);
    else if (target.kind === "summary") {
      for (const item of decisions.filter((d) => seededIds.has(d.id))) done(item, { ok: true, pageId: resolved.page.id });
      const others = decisions.filter((d) => !seededIds.has(d.id));
      if (others.length && !catalog.currentPage) others.forEach(missing);
      else if (others.length) await exec(others, { tool: "append_text", pageId: catalog.currentPage!.id, markdown: decisionsMarkdown(others) });
    } else if (target.kind === "page") {
      await exec(decisions, { tool: "append_text", pageId: target.pageId, markdown: decisionsMarkdown(decisions) });
    } else for (const item of decisions) await asRecord(item, tdb(target)!);
  }
  // Records, follow-ups, pages, databases: one action each.
  for (const item of items) {
    if (item.type === "record") {
      if (!item.databaseId || !item.cells) done(item, { ok: false, error: "Ungültige Eingabe." });
      else await exec([item], { tool: "create_record", databaseId: item.databaseId, cells: item.cells });
    } else if (item.type === "followup") {
      if (!item.start) done(item, { ok: false, error: "Kein Termin genannt." });
      else
        await exec([item], {
          tool: "schedule_meeting",
          title: item.text.slice(0, 200),
          agenda: item.agenda || "",
          start: item.start,
          timeZone: input.timeZone,
          duration: item.duration || 30,
          members: item.attendees || [],
        });
    } else if (item.type === "page" || item.type === "database") {
      if (!spaceId) done(item, { ok: false, error: "Kein Bereich gewählt." });
      else if (item.type === "page") await exec([item], { tool: "create_page", spaceId, parentId, title: item.text.slice(0, 200), markdown: item.markdown || "" });
      else if (!item.proposal) done(item, { ok: false, error: "Ungültige Eingabe." });
      else await exec([item], { tool: "create_database", spaceId, parentId, title: item.text.slice(0, 100), proposal: item.proposal });
    }
  }
  // What was added is not offered again from this source.
  const now = Date.now();
  for (const r of results.filter((r) => r.ok))
    await run("INSERT INTO ai_results(source,hash,workspace_id,item_type,created_by,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(source,hash) DO NOTHING", resolved.key, r.id, input.workspaceId, r.type, user.id, now);
  // "Für diese Quelle merken": where tasks and decisions go next time.
  for (const group of ["tasks", "decisions"] as const)
    if (input.remember[group] && targets[group])
      await run(
        "INSERT INTO ai_result_mappings(workspace_id,scope,kind,target,updated_by,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(workspace_id,scope,kind) DO UPDATE SET target=excluded.target,updated_by=excluded.updated_by,updated_at=excluded.updated_at",
        input.workspaceId,
        resolved.scope,
        group,
        JSON.stringify(targets[group]),
        user.id,
        now,
      );
  await run("DELETE FROM ai_result_sets WHERE source=? AND user_id=?", resolved.key, user.id);
  await audit(user.id, "ai.results", resolved.page.id, `${resolved.kind}:${results.filter((r) => r.ok).length}/${results.length}`);
  // In the order sent.
  const order = new Map(input.items.map((item, i) => [item.id, i]));
  return { results: results.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)), told };
}
