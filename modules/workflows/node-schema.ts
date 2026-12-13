import { z } from "zod";

export const nodeIdSchema = z.string().regex(/^n_[a-z0-9]{6,12}$/);

export const labelSchema = z.string().trim().min(1).max(60).regex(/^[^.|{}[\]]+$/);

const errorKeys = z.enum(["retry", "then"]).enum;
export const ERROR_ACTION_KEY = errorKeys.then;
export const errorActionSchema = z.enum(["fail", "port", "continue"]);
export const onErrorSchema = z.object({ [errorKeys.retry]: z.number().int().min(0).max(5).default(0), [ERROR_ACTION_KEY]: errorActionSchema.default("fail") });

export const workflowNodeSchema = z.object({
  id: nodeIdSchema,
  type: z.string().min(1).max(60),
  typeVersion: z.number().int().min(1).default(1),
  label: labelSchema,
  note: z.string().max(2000).default(""),
  position: z.object({ x: z.number().finite(), y: z.number().finite() }).default({ x: 0, y: 0 }),
  disabled: z.boolean().default(false),
  config: z.record(z.string(), z.unknown()).default({}),
  onError: onErrorSchema.optional(),
});

export type WorkflowNode = z.infer<typeof workflowNodeSchema>;

export const isConfigText = (value: WorkflowNode["config"][string]): value is string =>
  Object(value) !== value && z.util.getParsedType(value) === "string";
