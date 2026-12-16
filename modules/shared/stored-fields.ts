import { z } from "zod";
import { accessRuleNames } from "./field-access-rules";
import { fieldDefaultSchema } from "./field-default-schema";
import { PAGE_TAG_COLORS } from "./page-properties";
import { LINK_DISPLAYS, type Field } from "./record-types";
import { rollupAggregates } from "./rollup-aggregates";

const storedText = <T extends string>() => z.custom<T>((value) => z.string().safeParse(value).success);
const access = z.union([z.enum(accessRuleNames), z.object({ groups: z.array(z.string()) })]);
const text = z.string().optional();
const flag = z.boolean().optional();
const strings = z.array(z.string()).optional();

const fields = z.array(z.looseObject({
  id: z.string(), name: z.string(),
  type: storedText<Field["type"]>(),
  options: strings, optionColors: z.record(z.string(), z.enum(PAGE_TAG_COLORS)).optional(),
  formula: text, relationPage: text, relationField: text, rollupField: text,
  aggregate: z.enum(rollupAggregates).optional(), rollupDisplay: storedText<NonNullable<Field["rollupDisplay"]>>().optional(),
  rollupMax: z.number().optional(), format: text, timeFormat: storedText<NonNullable<Field["timeFormat"]>>().optional(),
  noTime: flag, multiPerson: flag, decimals: z.number().optional(), unit: text, prefix: text,
  parent: flag, parentField: text, doneField: text, doneValues: strings, estimateField: text,
  ai: z.looseObject({ prompt: z.string(), auto: flag, autoBy: text }).optional(),
  access: z.looseObject({ read: access.optional(), write: access.optional() }).optional(),
  tagOptions: flag, defaultValue: fieldDefaultSchema.optional(), required: flag, linkDisplay: z.enum(LINK_DISPLAYS).optional(),
})) satisfies z.ZodType<Field[]>;

// Writers update the parsed fields in place. Keep extension properties, including nested ones.
export const storedFieldsSchema = z.custom<Field[]>((value) => fields.safeParse(value).success);
