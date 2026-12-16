// "Rückgängig" after task.delete: the removed node as the client sends it
// back (modules/tasks/doc-tasks.ts restoreDocTask, modules/api/my-task-move.ts).
// Apart from doc-tasks.ts so modules/tasks/doc-task-remove.ts can name the
// node's type without importing the file that imports it.
import { z } from "zod";

const RESTORE_MAX = 200_000;
export const removedTaskSchema = z.object({
  path: z.array(z.number().int().min(0).max(100_000)).min(1).max(64),
  node: z.record(z.string(), z.unknown()).refine((node) => JSON.stringify(node).length <= RESTORE_MAX, { message: "too large" }),
  placeholder: z.boolean().optional(),
});
