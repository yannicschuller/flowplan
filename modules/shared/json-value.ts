import { z } from "zod";
import { anyNumber } from "@/modules/shared/stored-object";

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue | undefined };
const jsonShape: z.ZodType<JsonValue> = z.lazy(() => z.union([z.string(), anyNumber, z.boolean(), z.null(), z.array(jsonShape), z.record(z.string(), jsonShape.optional())]));
export const parsedJson = z.custom<JsonValue>((value) => jsonShape.safeParse(value).success);
