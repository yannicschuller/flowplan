// The icons of pages and records that links point to (#96): a link in a
// document shows the target's own icon – emoji, uploaded picture or symbol –
// or the default of its kind. Pages in the sidebar tree are known to the
// client already; records and pages it does not know are asked for here
// (GET /api/link-targets?ids=<page>,<page>:<record>,…).
//
// Only what the person may read: the page (its space, role, not in the
// trash), and for records the record's own permissions. Anything else is
// left out of the answer – no icon, no kind, not even whether it exists.
// `titles` (?titles=1, the editors): with the current title, for links that
// store none because not every reader of the text may know it
// (lib/link-labels.ts). Otherwise a link keeps its own text. `linked`: the
// title is made of linked records, and a text may name more of them than
// this person may read.
//
// Records of a database whose mentions are coloured (#1066,
// lib/mention-colors.ts) also carry `color`: the option colour of the
// record's value of the chosen select property – only when the person may
// read that property (lib/field-access.ts) and the value has a colour.
// Without it the key is left out, so answers stay as small as before.
import { all, one } from "./db";
import { pageRole } from "./permissions";
import { rowRoleResolver } from "./row-access";
import { journalLocked } from "./journal-extras";
import { databaseSettings } from "./database-settings";
import { hiddenFieldsFor } from "./field-access";
import { mentionColorField, mentionColorOf } from "./mention-colors";
import type { OptionColor } from "./option-colors";
import type { Field, Identity, Page } from "./types";
import { memberLabels } from "./link-labels-server";

export const LINK_TARGETS_LIMIT = 100;
export type LinkTargetInfo = { icon: string; kind: string; title?: string; linked?: true; color?: OptionColor };
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// "<page>" or "<page>:<record>"; null for anything else.
export function parseTargetKey(key: string): { pageId: string; rowId?: string } | null {
  const [pageId, rowId, more] = key.split(":");
  if (more !== undefined || !ID.test(pageId || "") || (rowId !== undefined && !ID.test(rowId))) return null;
  return rowId ? { pageId, rowId } : { pageId };
}

export async function linkTargets(user: Identity, keys: readonly string[], options: { titles?: boolean } = {}): Promise<Record<string, LinkTargetInfo>> {
  const out: Record<string, LinkTargetInfo> = {};
  const pages = new Map<string, Page | null>();
  const resolvers = new Map<string, Awaited<ReturnType<typeof rowRoleResolver>>>();
  // Per database: the property its mentions are coloured by, if this
  // person may read it (null: no colours).
  const colorFields = new Map<string, Field | null>();
  const colorField = async (page: Page) => {
    if (!colorFields.has(page.id)) {
      const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]") as Field[];
      const field = mentionColorField(fields, await databaseSettings(page.id));
      colorFields.set(page.id, field && !(await hiddenFieldsFor(user, page, fields)).has(field.id) ? field : null);
    }
    return colorFields.get(page.id) || null;
  };
  const titles = options.titles ? memberLabels(user) : null;
  const titleOf = async (pageId: string, rowId?: string) => {
    const known = titles && (await titles({ pageId, rowId }));
    if (!known?.may) return {};
    return known.shown === undefined ? { title: known.title.slice(0, 500) } : { title: known.shown.slice(0, 500), linked: true as const };
  };
  const readable = async (pageId: string) => {
    if (!pages.has(pageId)) {
      const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId) || null;
      pages.set(pageId, page && !page.deleted_at && !page.synced && await pageRole(user, page) && !(await journalLocked(user, page)) ? page : null);
    }
    return pages.get(pageId) || null;
  };
  for (const key of [...new Set(keys)].slice(0, LINK_TARGETS_LIMIT)) {
    const target = parseTargetKey(key);
    if (!target) continue;
    const page = await readable(target.pageId);
    if (!page) continue;
    if (!target.rowId) {
      out[key] = { icon: page.icon || "", kind: page.kind, ...(await titleOf(page.id)) };
      continue;
    }
    if (page.kind !== "database") continue;
    const row = (await all<{ id: string; access: string; created_by: string; icon: string | null; cells: string | null }>(
      "SELECT id,access,created_by,icon,cells FROM rows WHERE id=? AND page_id=?",
      target.rowId,
      page.id,
    ))[0];
    if (!row) continue;
    if (!resolvers.has(page.id)) resolvers.set(page.id, await rowRoleResolver(user, page));
    if (!resolvers.get(page.id)!(row)) continue;
    out[key] = { icon: row.icon || "", kind: "record", ...(await titleOf(page.id, row.id)) };
    const field = await colorField(page);
    if (field) {
      const color = mentionColorOf(field, cellValue(row.cells, field.id));
      if (color) out[key].color = color;
    }
  }
  return out;
}

// One cell of a record's stored cells (JSON text); undefined when unreadable.
function cellValue(cells: unknown, fieldId: string): unknown {
  try {
    const parsed = typeof cells === "string" ? JSON.parse(cells) : cells;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>)[fieldId] : undefined;
  } catch {
    return undefined;
  }
}
