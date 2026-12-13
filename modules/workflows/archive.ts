// Workflow pages in content archives and instance moves (modules/import-export/archive.ts,
// docs/specs/workflows.md §3, §11.4): the draft and the activated
// versions, never runs or secrets. Imported workflows are paused (if they
// were active) so nothing starts unexpectedly on another instance; page and
// database ids inside the graphs follow the archive's new ids.
import * as Y from "yjs";
import { z } from "zod";
import { asc, eq } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { workflowsTable } from "@/modules/platform/db-schema/workflows";
import { workflowDraftsTable } from "./db-schema/workflow-drafts";
import { workflowVersionsTable } from "./db-schema/workflow-versions";
import { draftGraph } from "./draft";
import { parseGraph } from "./graph";
import { createWorkflowRecord, hashGraph } from "./workflow-record";

const workflowStatus = z.enum(["draft", "active", "paused", "auto_paused"]).default("draft");
export const workflowArchiveSchema = z.object({
  graph: z.unknown(),
  status: workflowStatus,
  versions: z
    .array(z.object({ number: z.number().int().min(1), graph: z.unknown(), note: z.string().max(500).default(""), activatedAt: z.number().int() }))
    .max(1000)
    .default([]),
});
export type WorkflowArchive = z.infer<typeof workflowArchiveSchema>;

export async function workflowArchive(pageId: string): Promise<WorkflowArchive & { graph: ReturnType<typeof draftGraph> }> {
  const [draft] = await orm.select({ state: workflowDraftsTable.state }).from(workflowDraftsTable).where(eq(workflowDraftsTable.page_id, pageId)).limit(1);
  const doc = new Y.Doc();
  if (draft) Y.applyUpdate(doc, draft.state);
  const graph = draftGraph(doc);
  doc.destroy();
  const [wf] = await orm.select({ status: workflowsTable.status }).from(workflowsTable).where(eq(workflowsTable.page_id, pageId)).limit(1);
  const v = workflowVersionsTable;
  const versions = await orm.select({ number: v.number, graph: v.graph, note: v.note, activated_at: v.activated_at }).from(v).where(eq(v.page_id, pageId)).orderBy(asc(v.number));
  const status = workflowStatus.safeParse(wf?.status ?? "draft");
  if (!status.success) throw new TypeError("Invalid stored workflow status");
  return { graph, status: status.data, versions: versions.map((v) => ({ number: v.number, graph: JSON.parse(v.graph), note: v.note, activatedAt: v.activated_at })) };
}

// The draft for exports (Markdown ZIP: .flowplan-workflow.json).
export async function workflowExportGraph(page: { id: string }) {
  return (await workflowArchive(page.id)).graph;
}

// Ids of pages copied along, inside a graph's JSON.
function remap(entry: WorkflowArchive | WorkflowArchive["versions"][number], pages: Map<string, string>) {
  const json = JSON.stringify(entry.graph).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m) => pages.get(m) ?? m);
  return parseGraph(JSON.parse(json));
}

export async function importWorkflow(pageId: string, workspaceId: string, archive: WorkflowArchive, userId: string, pages: Map<string, string> = new Map()) {
  let draft;
  try {
    draft = remap(archive, pages);
  } catch {
    draft = undefined;
  }
  await createWorkflowRecord(pageId, workspaceId, userId, draft);
  let last: string | null = null;
  for (const v of archive.versions) {
    let graph;
    try {
      graph = remap(v, pages);
    } catch {
      continue;
    }
    last = id();
    await orm.insert(workflowVersionsTable).values({
      id: last,
      page_id: pageId,
      number: v.number,
      graph: JSON.stringify(graph),
      graph_hash: hashGraph(graph),
      activated_by: null,
      activated_at: v.activatedAt,
      note: v.note,
    });
  }
  // Never active after an import: paused (with its versions) or a draft.
  if (last && archive.status !== "draft")
    await orm
      .update(workflowsTable)
      .set({ status: "paused", active_version_id: last, pause_reason: "Importiert.", paused_at: Date.now() })
      .where(eq(workflowsTable.page_id, pageId));
}
