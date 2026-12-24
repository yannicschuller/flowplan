// Registers the steps modules/workspaces reads from features above it
// (modules/workspaces/space-content-registry.ts). Loaded by the data steps
// (./data-steps.ts, which every entry point loads before the database is
// opened) and by the job worker thread (./workers/job-worker.ts).
import { registerSpaceContentSteps } from "@/modules/workspaces/space-content-registry";
import { createNotebook } from "@/modules/notebooks/notebook";
import { createWorkflowRecord } from "@/modules/workflows/workflow-record";
import { duplicatePages } from "@/modules/documents/page-tree";
import { applyMovePlan, moveForeignMeta } from "@/modules/documents/meta-scope-server";

registerSpaceContentSteps({
  setUpPage: {
    notebook: (pageId) => createNotebook(pageId),
    workflow: (pageId, workspaceId, userId) => createWorkflowRecord(pageId, workspaceId, userId),
  },
  duplicatePages,
  mapForeignMeta: async (user, pageIds, target) => {
    const foreign = await moveForeignMeta(pageIds, target);
    await applyMovePlan(user, pageIds, foreign, { default: "auto" }, target);
  },
  endAppointments: async ({ workspaceId, userId }) => {
    const { endAppointments } = await import("@/modules/appointments/lifecycle");
    await endAppointments(userId ? { userId, workspaceId } : { workspaceId });
  },
});
