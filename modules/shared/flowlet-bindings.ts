// What a Flowlet block's bindings are (#1318, docs/specs/flowlets.md): the
// block of a document and the start page's Flowlet widget (#1496) store
// them alike. Only zod, so the start page's layout checks them without
// loading modules/flowlets.
import { z } from "zod";

export const manifestKey = z.string().regex(/^[a-zA-Z][\w-]{0,39}$/, "Schlüssel bestehen aus Buchstaben, Ziffern, _ und -.");

// Per data source: the database (optionally one of its views) and, per
// declared property, the database's property it reads and writes.
export const bindingSchema = z.object({
  database: z.uuid(),
  view: z.string().max(100).optional(),
  properties: z.record(manifestKey, z.string().min(1).max(100)),
});
export type Binding = z.infer<typeof bindingSchema>;
export const bindingsSchema = z.record(manifestKey, bindingSchema).refine((value) => Object.keys(value).length <= 5);
export type Bindings = z.infer<typeof bindingsSchema>;
