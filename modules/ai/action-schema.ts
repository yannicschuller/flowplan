import { z } from "zod";

export const ACTION_LIMITS = {
  actions: 12,
  tasks: 30,
  markdown: 60_000,
  title: 200,
  instruction: 4000,
  // What the actions are made from (an answer, a text, a transcript).
  context: 120_000,
  databases: 25,
  fields: 40,
  members: 150,
  records: 30,
} as const;
const ref = z.string().trim().min(1).max(100);
export const cellsSchema = z.record(z.string().max(200), z.unknown());
export const actionSchema = z.discriminatedUnion("tool", [
  z.object({
    tool: z.literal("create_page"),
    spaceId: ref,
    parentId: ref.nullish(),
    title: z.string().trim().min(1).max(ACTION_LIMITS.title),
    markdown: z.string().max(ACTION_LIMITS.markdown).default(""),
  }),
  z.object({
    tool: z.literal("create_tasks"),
    pageId: ref,
    tasks: z
      .array(
        z.object({
          text: z.string().trim().min(1).max(500),
          assignee: z.string().trim().max(200).nullish(),
          due: z.string().trim().max(40).nullish(),
        }),
      )
      .min(1)
      .max(ACTION_LIMITS.tasks),
  }),
  z.object({ tool: z.literal("append_text"), pageId: ref, markdown: z.string().trim().min(1).max(ACTION_LIMITS.markdown) }),
  z.object({ tool: z.literal("create_record"), databaseId: ref, cells: cellsSchema }),
  z.object({ tool: z.literal("update_record"), databaseId: ref, recordId: ref, cells: cellsSchema }),
]);
export type AiAction = z.infer<typeof actionSchema>;
