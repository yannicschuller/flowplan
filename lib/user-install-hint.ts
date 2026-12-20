// The person's "App installieren" hint (#1374, lib/install-hint.ts), kept in
// users.install_hint: how often it was closed (NULL = never).
import { one, run } from "./db";
import { installHintCount, installHintStepSchema, nextInstallHintCount } from "./install-hint";
import type { Identity } from "./types";

export async function userInstallHint(userId: string) {
  return installHintCount((await one<{ install_hint: number | null }>("SELECT install_hint FROM users WHERE id=?", userId))?.install_hint);
}
export async function setUserInstallHint(user: Identity, input: unknown) {
  const step = installHintStepSchema.parse(input);
  const installHint = nextInstallHintCount(await userInstallHint(user.id), step);
  await run("UPDATE users SET install_hint=? WHERE id=?", installHint || null, user.id);
  return { installHint };
}
