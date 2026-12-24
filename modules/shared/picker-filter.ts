// The conditions a relation's picker opens with (#1709, `Field.pickerFilter`
// in modules/shared/record-types.ts); what works with them is in
// modules/database-model/relation-default-filter.ts.
import type { z } from "zod";
import type { filterSchema } from "@/modules/shared/filter-schema";

// `type`: the property's type when the condition was set, by the server.
export type PickerCondition = z.infer<typeof filterSchema> & { kind: "condition"; type?: string };
export type PickerFilter = { kind: "group"; join: "and"; rules: PickerCondition[] };
