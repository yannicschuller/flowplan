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
  // Results (#1317, modules/meetings/results.ts): a new database from a reviewed
  // proposal (modules/ai/database.ts proposeDatabase) …
  z.object({
    tool: z.literal("create_database"),
    spaceId: ref,
    parentId: ref.nullish(),
    title: z.string().trim().min(1).max(ACTION_LIMITS.title),
    proposal: z.object({ fields: z.array(z.unknown()).min(1).max(40), rows: z.array(z.unknown()).max(10).default([]) }),
  }),
  // … and a follow-up meeting (modules/calls/meetings.ts createMeeting).
  z.object({
    tool: z.literal("schedule_meeting"),
    title: z.string().trim().min(1).max(ACTION_LIMITS.title),
    agenda: z.string().max(5000).default(""),
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
    timeZone: z.string().min(1).max(100),
    duration: z.number().int().min(5).max(24 * 60).default(30),
    members: z.array(ref).max(100).default([]),
  }),
]);
export type AiAction = z.infer<typeof actionSchema>;
