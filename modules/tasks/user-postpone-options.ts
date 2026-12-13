// The person's postpone options of My tasks (#1031, modules/shared/postpone-options.ts),
// kept in users.postpone_options (NULL: the defaults).
import { one, run } from "@/modules/platform/db";
import { isDefaultPostponeOptions, postponeOptionsOf, postponeOptionsSchema } from "@/modules/shared/postpone-options";
import type { Identity } from "@/modules/shared/types";

export async function userPostponeOptions(userId: string) {
  return postponeOptionsOf((await one<{ postpone_options: string | null }>("SELECT postpone_options FROM users WHERE id=?", userId))?.postpone_options);
}
// The command `profile.postponeOptions`: the whole list (null: the defaults).
export async function setUserPostponeOptions(user: Identity, input: Parameters<typeof postponeOptionsSchema.parse>[0]) {
  const parsed = postponeOptionsSchema.parse(input);
  const options = postponeOptionsOf(parsed);
  await run("UPDATE users SET postpone_options=? WHERE id=?", parsed && !isDefaultPostponeOptions(options) ? JSON.stringify(options) : null, user.id);
  return { postponeOptions: options };
}
