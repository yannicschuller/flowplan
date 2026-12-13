import { z } from "zod";
import { ACTION_LIMITS } from "./actions";
import { proposalSchema } from "./database-fields";

const uuid = z.uuid();

export function makePlanStepSchema(ref: z.ZodString, limits: { targets: number; tags: number; edits: number }) {
  const idOrRef = z.union([uuid, ref]);
  const title = z.string().trim().min(1).max(ACTION_LIMITS.title);
  const cells = z.record(z.string().max(200), z.unknown());
  const snapshot = z.object({
    handle: z.string().regex(/^B\d{1,6}$/),
    index: z.number().int().min(0).max(1_000_000),
    blockId: z.string().max(100).nullable(),
    text: z.string().max(ACTION_LIMITS.markdown),
    type: z.string().max(40),
  });
  return z.discriminatedUnion("tool", [
    z.object({ tool: z.literal("create_page"), ref: ref.optional(), spaceId: uuid, parentId: idOrRef.nullish(), title, markdown: z.string().max(ACTION_LIMITS.markdown).default("") }),
    z.object({ tool: z.literal("create_database"), ref: ref.optional(), spaceId: uuid, parentId: idOrRef.nullish(), title, proposal: proposalSchema }),
    z.object({
      tool: z.literal("create_tasks"),
      pageId: idOrRef,
      tasks: z
        .array(z.object({ text: z.string().trim().min(1).max(500), assignee: z.string().trim().max(200).nullish(), due: z.string().trim().max(40).nullish() }))
        .min(1)
        .max(ACTION_LIMITS.tasks),
    }),
    z.object({ tool: z.literal("append_text"), pageId: idOrRef, markdown: z.string().trim().min(1).max(ACTION_LIMITS.markdown) }),
    z.object({ tool: z.literal("create_record"), ref: ref.optional(), databaseId: idOrRef, cells }),
    z.object({ tool: z.literal("update_record"), databaseId: uuid, recordId: uuid, cells }),
    z.object({
      tool: z.literal("insert_link"),
      pageId: idOrRef,
      targetPageId: idOrRef,
      targetRowId: idOrRef.nullish(),
      heading: z.string().trim().max(200).nullish(),
    }),
    z.object({ tool: z.literal("set_relation"), databaseId: uuid, recordId: idOrRef, field: z.string().trim().min(1).max(200), targets: z.array(idOrRef).min(1).max(limits.targets) }),
    z.object({ tool: z.literal("rename_page"), pageId: uuid, title }),
    z.object({ tool: z.literal("move_page"), pageId: uuid, spaceId: uuid.nullish(), parentId: idOrRef.nullish() }),
    z.object({
      tool: z.literal("set_properties"),
      pageId: idOrRef,
      addTags: z.array(z.string().trim().min(1).max(100)).max(limits.tags).default([]),
      removeTags: z.array(z.string().trim().min(1).max(100)).max(limits.tags).default([]),
      values: z.record(z.string().max(200), z.unknown()).default({}),
    }),
    z.object({
      tool: z.literal("edit_text"),
      pageId: uuid,
      edits: z
        .array(z.object({ op: z.enum(["replace", "insert_after", "insert_before", "delete"]), handle: z.string().regex(/^B\d{1,6}$/), content: z.string().max(ACTION_LIMITS.markdown).default("") }))
        .min(1)
        .max(limits.edits),
      snapshots: z.array(snapshot).max(limits.edits),
    }),
  ]);
}

export type PlanStep = z.infer<ReturnType<typeof makePlanStepSchema>>;
