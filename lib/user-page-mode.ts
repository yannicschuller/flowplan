// The person's "Seiten öffnen zum" (#938, lib/page-mode.ts), kept in
// users.page_mode (NULL: never chosen or the default – "edit").
import { one, run } from "./db";
import { DEFAULT_PAGE_MODE, pageModeOf, pageModeSchema } from "./page-mode";
import type { Identity } from "./types";

export async function userPageMode(userId: string) {
  return pageModeOf((await one<{ page_mode: string | null }>("SELECT page_mode FROM users WHERE id=?", userId))?.page_mode);
}
export async function setUserPageMode(user: Identity, input: unknown) {
  const pageMode = pageModeSchema.parse(input);
  await run("UPDATE users SET page_mode=? WHERE id=?", pageMode === DEFAULT_PAGE_MODE ? null : pageMode, user.id);
  return { pageMode };
}
