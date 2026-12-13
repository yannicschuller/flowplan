import { z } from "zod";
import type { command } from "../../modules/api/api";

type CommandResult = Awaited<ReturnType<typeof command>>;
const creation = z.object({ id: z.string() });

function assertCreated(result: CommandResult): asserts result is z.infer<typeof creation> {
  creation.parse(result);
}

export function createdResult(result: CommandResult) {
  assertCreated(result);
  return result;
}
