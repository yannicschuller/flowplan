import { z } from "zod";
import { anyNumber } from "@/modules/shared/stored-object";

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue | undefined };
const jsonTree: z.ZodType<JsonValue> = z.lazy(() => z.union([z.string(), anyNumber, z.boolean(), z.null(), z.array(jsonTree), z.record(z.string(), jsonTree.optional())]));
export const parsedJson = z.custom<JsonValue>((value) => jsonTree.safeParse(value).success);
