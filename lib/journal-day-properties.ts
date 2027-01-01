// The page properties a journal's list shows with each day (#2015): the ones
// chosen in "Journal einrichten → Übersicht", for all days at once and as
// one person may read them.
import { all } from "./db";
import { lockedPageIds } from "./journal-extras";
import { callShareRole, workspaceRoles } from "./permissions";
import { contextProperties } from "./page-properties-server";
import { pageLinks } from "./page-property-links";
import { isEmptyValue, isInfoProperty, isLinkProperty, type PagePropertyDef } from "./page-properties";
import type { Identity, Page } from "./types";

type Journal = Pick<Page, "id" | "workspace_id" | "space_id">;

// Those of the ids that pages of the journal's space can have (a deleted
// property, or one of another space after a move, drops out).
export async function listableProperties(journal: Journal, ids: readonly string[]): Promise<PagePropertyDef[]> {
  if (!ids.length) return [];
  const defs = new Map((await contextProperties(journal.workspace_id, journal.space_id ?? null)).map((d) => [d.id, d]));
  return [...new Set(ids)].flatMap((id) => defs.get(id) ?? []);
}

// Day → property → value. A relation and a rollup come as text, with the
// names of the records the person may read; records they may not read are
// left out. A day the person cannot open (no role, protected and locked)
// brings nothing.
export async function journalDayProperties(user: Identity, journal: Journal, ids: readonly string[]): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  const defs = await listableProperties(journal, ids);
  if (!defs.length) return out;
  const locked = await lockedPageIds(user, journal.workspace_id);
  const { roles } = await workspaceRoles(user, journal.workspace_id);
  const readable = async (id: string) => !locked.has(id) && !!(roles.get(id) ?? (await callShareRole(user, id)));
  const days = await all<{ id: string; created_at: string | null; updated_at: string | null; created_by: string | null; updated_by: string | null }>(
    // As pageInfo() in lib/page-properties-server.ts, for all days.
    defs.some((d) => isInfoProperty(d.type))
      ? `SELECT p.id,COALESCE(p.created_at,(SELECT MIN(s.created_at) FROM snapshots s WHERE s.page_id=p.id),p.updated_at) created_at,p.updated_at,p.created_by,
           COALESCE((SELECT e.user_id FROM page_edits e WHERE e.page_id=p.id ORDER BY e.at DESC LIMIT 1),p.created_by) updated_by
         FROM pages p WHERE p.parent_id=? AND p.journal_date IS NOT NULL AND p.deleted_at IS NULL`
      : "SELECT id,NULL created_at,NULL updated_at,NULL created_by,NULL updated_by FROM pages WHERE parent_id=? AND journal_date IS NOT NULL AND deleted_at IS NULL",
    journal.id,
  );
  const stored = new Map<string, Record<string, unknown>>();
  for (const v of await all<{ page_id: string; property_id: string; value: string }>(
    "SELECT v.page_id,v.property_id,v.value FROM page_property_values v JOIN pages p ON p.id=v.page_id WHERE p.parent_id=? AND p.journal_date IS NOT NULL AND p.deleted_at IS NULL",
    journal.id,
  ))
    try {
      stored.set(v.page_id, { ...stored.get(v.page_id), [v.property_id]: JSON.parse(v.value) });
    } catch {}
  const open: typeof days = [];
  for (const day of days) if (await readable(day.id)) open.push(day);
  // A rollup reads its relation, also when that is not chosen itself.
  const relations = await listableProperties(journal, defs.flatMap((d) => (d.type === "rollup" && d.relationField ? [d.relationField] : [])));
  const linked = [...new Map([...defs, ...relations].filter((d) => isLinkProperty(d.type)).map((d) => [d.id, d])).values()];
  const members = defs.some((d) => d.type === "rollup")
    ? await all<{ id: string; name: string }>("SELECT u.id,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?", journal.workspace_id)
    : [];
  const links = await pageLinks(user, journal.workspace_id, linked, open.map((d) => ({ id: d.id, values: stored.get(d.id) ?? {} })), members);
  for (const day of open) {
    const values: Record<string, unknown> = {};
    for (const def of defs) {
      const value =
        def.type === "relation"
          ? links!.titles(def, stored.get(day.id)?.[def.id]).join(", ")
          : def.type === "rollup"
            ? links!.text(def, day.id)
            : isInfoProperty(def.type)
              ? day[def.type as "created_at"]
              : stored.get(day.id)?.[def.id];
      if (!isEmptyValue(value)) values[def.id] = value;
    }
    if (Object.keys(values).length) out.set(day.id, values);
  }
  return out;
}
