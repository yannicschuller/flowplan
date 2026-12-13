import { z } from "zod";
import type { command } from "../../modules/api/api";

type CommandResult = Awaited<ReturnType<typeof command>>;
const issuedToken = z.object({ token: z.string() });

function assertToken(result: CommandResult): asserts result is z.infer<typeof issuedToken> {
  if (!issuedToken.safeParse(result).success) throw new TypeError("Expected a command result with a string token");
}

export function tokenResult(result: CommandResult) {
  assertToken(result);
  return result;
}
