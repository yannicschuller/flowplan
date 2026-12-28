import { parseDatabaseSettings } from "@/modules/shared/database-settings-schema";
// The stored settings of a database (modules/database-model/database-settings-schema.ts):
// reading them, writing them back and stamping their automation rules. Changing
// them (validation, permissions) stays with ./database-settings.ts, which
// re-exports these for its other callers; the readers import them from here so
// that asking for a database's settings does not load the validation machinery
// (./database-operations.ts, via validateCellPatch).
import { batchFact } from "@/modules/platform/batch-facts";
import { one, run } from "@/modules/platform/db";
import type { Automation, DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import type { Identity } from "@/modules/shared/types";

export async function databaseSettings(pageId: string): Promise<DatabaseSettings> {
  const raw = await batchFact(`settings:${pageId}`, () => one<{ settings: string }>("SELECT settings FROM databases WHERE page_id=?", pageId));
  return parseDatabaseSettings(raw?.settings);
}
const essence = (x: Automation) => JSON.stringify({ ...x, enabled: undefined, createdBy: undefined, since: undefined });
export const sameRule = (a: Automation, b: Automation) => essence(a) === essence(b);
// Who a rule acts for and since when: kept while the rule stays the same
// (switching it on or off included), otherwise the person saving it takes
// it over, so nobody can make a rule act with someone else's rights.
export function stampAutomation(user: Identity, a: Automation, before: Automation | undefined) {
  if (before?.createdBy && before.since && sameRule(before, a)) {
    a.createdBy = before.createdBy;
    a.since = before.since;
  } else {
    a.createdBy = user.id;
    a.since = new Date().toISOString();
  }
}
export async function storeSettings(pageId: string, settings: DatabaseSettings) {
  await run("UPDATE databases SET settings=?,version=version+1 WHERE page_id=?", JSON.stringify(settings), pageId);
}
// What clients see: whether Git is connected, never the token or secret
// (those come from /api/git-config for people who may edit).
export function clientSettings(settings: DatabaseSettings) {
  const { git, ...rest } = settings;
  return git ? { ...rest, git: { token: "", secret: "", createdAt: git.createdAt } } : rest;
}
