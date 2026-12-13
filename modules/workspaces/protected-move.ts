// Pages going into another space along with something else – a record's
// sub-pages (modules/databases/record-pages.ts), a sub-space's pages into
// its parent (modules/workspaces/subspace-empty.ts): a protected one among
// them only for a session that has its space unlocked (as page.move, which
// checks every page), and only where a protection password keeps it shut.
// Otherwise whoever manages the target space could set a password of their
// own and read it. Cut verbatim out of ./protected-pages.ts, which
// re-exports the three, so that those callers need not load the password
// machinery of that module; their own import closure does not reach it.
import { and, eq, inArray, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { spaceProtectionTable } from "@/modules/platform/db-schema/space-protection";
import { protectedPages } from "./page-locks-indexes";
import { PROTECTED_LOCKED, PROTECTED_TOKEN, spaceUnlocked } from "./page-lock-check";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity } from "@/modules/shared/types";

type ProtectionRow = { space_id: string; hash: string; set_by: string | null; set_at: number };
export async function spaceProtection(spaceId: string | null | undefined) {
  if (!spaceId) return undefined;
  const [row]: (ProtectionRow | undefined)[] = await orm.select().from(spaceProtectionTable).where(eq(spaceProtectionTable.space_id, spaceId)).limit(1);
  return row;
}

// Pages going into another space: a protected one among them needs a
// protection password there, or it would stay shut for good.
export async function requireProtectionIn(pageIds: string[], spaceId: string) {
  for (let i = 0; i < pageIds.length; i += 500) {
    const part = pageIds.slice(i, i + 500);
    if ((await orm.select({ one: sql`1` }).from(pagesTable).where(and(inArray(pagesTable.id, part), protectedPages())).limit(1)).length) {
      if (!(await spaceProtection(spaceId)))
        throw new HttpError(409, "Geschützte Seiten lassen sich nur in einen Bereich mit Schutzpasswort verschieben.");
      return;
    }
  }
}
// Pages that go into another space along with something else – a record's
// sub-pages (modules/databases/record-pages.ts), a sub-space's pages into its parent
// (modules/workspaces/subspaces.ts): a protected one among them only for a session that
// has its space unlocked (as page.move, which checks every page), and only
// where a protection password keeps it shut. Otherwise whoever manages
// the target space could set a password of their own and read it.
export async function requireProtectedMovable(user: Identity, pageIds: string[], spaceId: string) {
  let marked = false;
  for (let i = 0; i < pageIds.length; i += 500) {
    const part = pageIds.slice(i, i + 500);
    const spaces = await orm.selectDistinct({ space_id: pagesTable.space_id }).from(pagesTable).where(and(inArray(pagesTable.id, part), protectedPages()));
    for (const page of spaces) {
      marked = true;
      if (page.space_id === null || !(await spaceUnlocked(user, page.space_id))) throw new HttpError(423, user.apiScope ? PROTECTED_TOKEN : PROTECTED_LOCKED);
    }
  }
  if (marked) await requireProtectionIn(pageIds, spaceId);
}
