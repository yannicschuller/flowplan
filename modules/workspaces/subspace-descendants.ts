// Every sub-space below a space, trash included, and a set of spaces with
// every sub-space below them (what is closed to the AI for a space is
// closed in its sub-spaces too). Cut out of ./subspaces.ts so the AI
// access check (modules/ai/access-read.ts) reaches them without loading
// the sub-space machinery; subspaces imports both back and re-exports
// them for their other callers.
import { isNotNull } from "drizzle-orm";
import { all, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { SUBSPACE_DEPTH } from "./subspace-tree";
import type { Space } from "@/modules/shared/types";

const json = (list: string[]) => JSON.stringify(list);
// Every sub-space below `spaceId`, trash included, children first.
export async function storedDescendants(spaceId: string): Promise<Space[]> {
  const out: Space[] = [];
  const seen = new Set([spaceId]);
  for (let level = [spaceId]; level.length && out.length < 5000; ) {
    const next = (await all<Space>(`SELECT * FROM spaces WHERE parent_id IN ${sql.jsonValues()} ORDER BY position,seq`, json(level))).filter((s) => !seen.has(s.id));
    for (const s of next) seen.add(s.id);
    out.push(...next);
    level = next.map((s) => s.id);
  }
  return out;
}

// `ids` with every sub-space below a space among them: what is closed to
// the AI for a space (ai_blocks) is closed in its sub-spaces too.
export async function withSubspaces(ids: Set<string>): Promise<Set<string>> {
  const out = new Set(ids);
  const children = await orm.select({ id: spacesTable.id, parent_id: spacesTable.parent_id }).from(spacesTable).where(isNotNull(spacesTable.parent_id));
  for (let grew = true, round = 0; grew && round <= SUBSPACE_DEPTH + 1; round++) {
    grew = false;
    for (const c of children)
      if (c.parent_id !== null && out.has(c.parent_id) && !out.has(c.id)) {
        out.add(c.id);
        grew = true;
      }
  }
  return out;
}
