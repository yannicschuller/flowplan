// Persisted workflow graphs (docs/specs/workflows.md §5, §8): the graph of
// an activated version, loaded once and cached (versions are immutable),
// and a test run's draft graph, kept with its trigger step (the version id
// `test:<run id>`) and in the same cache, filled by createRun when the run
// starts. Execution (./engine.ts) and the readers of runs ask here.
import { and, eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { workflowRunsTable } from "@/modules/platform/db-schema/workflow-runs";
import { workflowStepsTable } from "./db-schema/workflow-steps";
import { workflowVersionsTable } from "./db-schema/workflow-versions";
import { parseGraph, type WorkflowGraph } from "./graph";
import type { RunRow } from "@/modules/workflows/workflow-rows";
import type { NodeRun } from "./nodes/types";

const steps_ = workflowStepsTable;
const runs_ = workflowRunsTable;
// The input of a run's trigger step (a test run keeps its draft graph and options there).
async function triggerInput(runId: string) {
  const [row] = await orm
    .select({ input: steps_.input })
    .from(steps_)
    .innerJoin(runs_, eq(runs_.id, steps_.run_id))
    .where(and(eq(steps_.run_id, runId), eq(steps_.node_id, runs_.trigger_node_id)))
    .limit(1);
  return row?.input ?? undefined;
}

/* ---------- Graphs of versions (immutable, so cached) ---------- */

const graphs = new Map<string, WorkflowGraph>();
// A test run's draft graph, kept by createRun under its `test:<run id>` version id.
export function rememberGraph(versionId: string, graph: WorkflowGraph) {
  graphs.set(versionId, graph);
}
// The options of a test run (kept with its trigger step, like its graph).
export async function testOptions(runRow: Pick<RunRow, "id" | "version_id">): Promise<NonNullable<NodeRun["options"]>> {
  if (!runRow.version_id.startsWith("test:")) return {};
  const raw = await triggerInput(runRow.id);
  try {
    const input: Pick<NodeRun, "options"> = JSON.parse(raw || "{}");
    return input.options || {};
  } catch {
    return {};
  }
}
export async function graphOf(run: Pick<RunRow, "id" | "version_id">): Promise<WorkflowGraph | null> {
  const cached = graphs.get(run.version_id);
  if (cached) return cached;
  let raw: string | undefined;
  // Test runs run the draft as it was: kept with the run's trigger step.
  if (run.version_id.startsWith("test:"))
    raw = await triggerInput(run.version_id.slice(5));
  else raw = (await orm.select({ graph: workflowVersionsTable.graph }).from(workflowVersionsTable).where(eq(workflowVersionsTable.id, run.version_id)).limit(1))[0]?.graph;
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  const graph = parseGraph(parsed.graph ?? parsed);
  if (graphs.size > 500) graphs.clear();
  graphs.set(run.version_id, graph);
  return graph;
}
