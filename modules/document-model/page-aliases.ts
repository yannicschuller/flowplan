// Server side of aliases (modules/shared/aliases.ts): the checks of the API and the
// command "page.aliases".
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { requirePage } from "@/modules/workspaces/permissions";
import { aliasList, fold, MAX_ALIAS_LENGTH, MAX_ALIASES, storedAliases } from "@/modules/shared/aliases";
import type { Identity } from "@/modules/shared/types";

// What the API accepts: a list of at most 10 names of at most 100
// characters (counted after trimming and removing duplicates).
const aliasInput = z.array(z.string().max(1000)).max(100);
export function parseAliases(input: Parameters<typeof aliasInput.parse>[0]): string[] {
  const list = aliasInput.parse(input);
  if (list.some((alias) => alias.trim().length > MAX_ALIAS_LENGTH))
    throw new HttpError(400, "Ein Alias hat höchstens 100 Zeichen.");
  if (new Set(list.map((alias) => fold(alias.replace(/\s+/g, " ").trim())).filter(Boolean)).size > MAX_ALIASES)
    throw new HttpError(400, "Höchstens 10 Aliasse.");
  return aliasList(list);
}

// Command "page.aliases": { pageId, aliases }. Needs editor rights.
const pageAliasesInput = z.object({ pageId: z.string().uuid(), aliases: z.unknown() });
export async function setPageAliases(user: Identity, input: Parameters<typeof pageAliasesInput.parse>[0]) {
  const b = pageAliasesInput.parse(input);
  const page = await requirePage(user, b.pageId, true);
  const aliases = parseAliases(b.aliases);
  await orm.update(pagesTable).set({ aliases: storedAliases(aliases) }).where(eq(pagesTable.id, page.id));
  return { ok: true, aliases };
}
