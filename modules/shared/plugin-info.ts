import { z } from "zod";
import { parsedJson } from "@/modules/shared/json-value";
import { dataSourceSchema } from "@/modules/shared/flowlet-manifest";

export const pluginInfo = z.object({
  id: z.string(), name: z.string(), version: z.string(),
  blocks: z.array(z.object({ type: z.string(), label: z.string(), icon: z.string(), description: z.string(), entry: z.string(), dataSources: z.array(z.string()).optional(), surfaces: z.array(z.string()).optional() })),
  kind: z.enum(["url", "bundle"]).optional(),
  hash: z.string().optional(),
  dataSources: z.record(z.string(), dataSourceSchema).optional(),
  consent: z.object({
    requested: z.array(z.string()),
    approved: z.array(z.string()).nullable(),
    wider: z.array(z.string()),
    network: z.array(z.string()),
  }).optional(),
  // Whether the reader may open it in the editor (modules/flowlets/flowlet-drafts.ts).
  canEdit: z.boolean().optional(),
  // Who published it in the Marketplace (null: uploaded here).
  publisher: z.string().nullish(),
  permissions: z.array(z.string()), size: z.object({ height: z.number(), maxHeight: z.number() }), settings: z.record(z.string(), parsedJson),
});
export type PluginInfo = z.infer<typeof pluginInfo>;
