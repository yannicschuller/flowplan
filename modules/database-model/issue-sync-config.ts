// The mapping of a database to the issues of a repository: which
// properties match which parts of an issue, the direction and the comments
// (modules/issues/issue-sync.ts syncs by it; restoring a version of the
// database puts its status mapping back, modules/databases/database-version-settings.ts).
import { z } from "zod";

const fieldId = z.string().max(100);
export const issueSyncConfigSchema = z.object({
  direction: z.enum(["both", "pull", "push"]).default("both"),
  title: fieldId,
  // A text property or "@document" (the record's page), "" for none.
  body: fieldId.default(""),
  status: z
    .object({
      field: fieldId,
      map: z
        .array(z.object({ value: z.string().max(200), state: z.enum(["open", "closed"]), label: z.string().max(100).default("") }))
        .max(50),
    })
    .nullable()
    .default(null),
  labels: fieldId.default(""),
  assignee: fieldId.default(""),
  milestone: fieldId.default(""),
  number: fieldId.default(""),
  url: fieldId.default(""),
  // A select with the repositories (#1839): where a record belongs. Needed
  // once there is more than one.
  repository: fieldId.default(""),
  comments: z.object({ pull: z.boolean().default(false), push: z.boolean().default(false) }).default({ pull: false, push: false }),
  // Also take over issues that existed before the mapping was saved.
  importExisting: z.boolean().default(false),
});
export type IssueSyncConfig = z.infer<typeof issueSyncConfigSchema>;
