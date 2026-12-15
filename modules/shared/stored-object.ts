import { z } from "zod";

const anyObject = z.object({});
export const storedObject = z.custom<Record<string, z.JSONType | undefined>>((value) => anyObject.safeParse(value).success);
export const anyNumber = z.union([z.number(), z.nan(), z.literal([Infinity, -Infinity])]);
