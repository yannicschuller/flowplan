import { z } from "zod";

export type CommandAnswer = object | boolean | null | undefined | void;
export const commandAnswerSchema = z.union([z.looseObject({}), z.array(z.unknown()), z.boolean(), z.null(), z.undefined()]);
