// The settings of a "Checkliste" view (#1050, lib/checklist-view.ts), kept
// in the view (lib/database-schema.ts view.checklist). Client-safe (zod only).
import { z } from "zod";

// At most this many small properties next to a record's title.
export const CHECKLIST_META_MAX = 3;
export const checklistSchema = z.object({
  // The properties shown small below the title (quantity, due date, assignee …).
  meta: z.array(z.string().max(100)).max(CHECKLIST_META_MAX).optional(),
  // Where the done records go: at the end of each group, or of the view.
  completed: z.enum(["group", "end"]).optional(),
});
export type ChecklistConfig = z.infer<typeof checklistSchema>;
export const defaultChecklist: Required<ChecklistConfig> = { meta: [], completed: "group" };
