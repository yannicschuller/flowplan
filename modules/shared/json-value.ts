import { z } from "zod";
import { anyNumber } from "@/modules/shared/stored-object";

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue | undefined };
export const parsedJson: z.ZodType<JsonValue> = z.lazy(() => z.union([z.string(), anyNumber, z.boolean(), z.null(), z.array(parsedJson), z.record(z.string(), parsedJson.optional())]));
