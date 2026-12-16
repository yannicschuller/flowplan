// Scopes of tags, page property definitions and saved templates (#136),
// server side (modules/document-model/meta-scope.ts has the shared part and the decisions):
//
// - Changing a scope ("tag.scope", "property.scope"): to the whole
//   workspace (promotion) or to one space. Only workspace owners. Before, a
//   person sees where it is used ("meta.usage"): pages and records outside
//   the target space keep their tags and values only by an explicit choice –
//   `resolve: "copy"` (a copy of the same name for each other space that
//   uses it), `resolve: "remove"` (taken off there) – otherwise the change is
//   refused (409). A promotion meets same-named items of other spaces:
//   refused unless `mergeSameName` folds them into the promoted one.
// - Moving pages ("page.move" with `meta`): what the pages and their
//   databases' records carry from the source space (or, into another
//   workspace, from the source workspace) is mapped, copied or removed per
//   item; "page.moveCheck" lists it first. Without a choice the move is
//   refused – never silently dropped.
// - Templates of a space used in another one ("template.dependencies",
//   `meta` of page.create/template.apply/template.copy): their space's tags
//   and definitions are mapped, copied or removed the same way.
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { parsedJson } from "@/modules/shared/json-value";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, ne } from "drizzle-orm";
import { all, audit, id, one, run, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagePropertyDefsTable } from "@/modules/platform/db-schema/page-property-defs";
import { pagePropertyValuesTable } from "@/modules/platform/db-schema/page-property-values";
import { pageTagLinksTable } from "@/modules/platform/db-schema/page-tag-links";
import { pageTagsTable } from "@/modules/platform/db-schema/page-tags";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { pageRole, requireMember, spaceRole } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/page-locks/page-locks";
import {
  asDef,
  asTag,
  canManageTaxonomy,
  cleanOptions,
  contextProperties,
  contextTags,
  convertValue,
  nextPosition,
  parsePropertyValue,
  scopeClash,
  scopeSpace,
  setPageValue,
  type DefRow,
  type MetaTable,
  type TagRow,
} from "./page-properties-server";
import { cleanName, cleanTagName, MAX_OPTIONS, MAX_PROPERTY_NAME, MAX_TAG_NAME, PAGE_TAG_COLORS, PAGE_PROPERTY_TYPES } from "../document-model/page-properties";
import { isTagField } from "@/modules/shared/tag-field";
import { foldName } from "@/modules/shared/fold-name";
import { rewriteTagValues, syncTagFieldOptions } from "@/modules/databases/tag-fields";
import { choiceFor, metaKey, type ForeignMeta, type MetaKind, type MetaPlan } from "@/modules/document-model/meta-scope";
import type { Field, Identity, Page, Space } from "@/modules/shared/types";
import { filterAsync, mapAsync } from "@/modules/shared/each-async";
import type { JsonValue } from "@/modules/shared/json-value";

const uuid = z.string().uuid();
const choiceSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("map"), to: z.string().max(300) }),
  z.object({ action: z.literal("copy") }),
  z.object({ action: z.literal("remove") }),
]);
export const metaPlanSchema = z.object({
  tags: z.record(z.string().max(300), choiceSchema).optional(),
  properties: z.record(z.string().max(300), choiceSchema).optional(),
  default: z.enum(["auto", "copy", "remove"]).optional(),
});
// `meta` of a command: a plan, or "auto"/"copy"/"remove" for every item.
export const metaPlanInput = z
  .union([z.enum(["auto", "copy", "remove"]).transform((all): MetaPlan => ({ default: all })), metaPlanSchema])
  .nullish()
  .transform((plan): MetaPlan | undefined => plan ?? undefined);

const tableOf = (kind: MetaKind): MetaTable => (kind === "tag" ? "page_tags" : "page_property_defs");
const spaceName = async (spaceId: string | null) =>
  spaceId ? ((await orm.select({ name: spacesTable.name }).from(spacesTable).where(eq(spacesTable.id, spaceId)).limit(1))[0]?.name ?? "") : "";

const json = (list: string[]) => JSON.stringify(list);

// A name free in the context of `spaceId`: the name itself, else with the
// source space's name, else numbered.
async function freeName(kind: MetaKind, workspaceId: string, spaceId: string | null, name: string, hint: string) {
  const max = kind === "tag" ? MAX_TAG_NAME : MAX_PROPERTY_NAME;
  const tries = [name, hint ? `${name} (${hint})` : "", ...Array.from({ length: 50 }, (_, i) => `${name} (${i + 2})`)].filter(Boolean);
  for (const raw of tries) {
    const candidate = cleanName(raw, max);
    if (candidate && !(await scopeClash(tableOf(kind), workspaceId, spaceId, candidate))) return candidate;
  }
  throw new HttpError(409, "Kein freier Name für die Kopie.");
}
// A copy of a tag or definition in a scope (as part of a move, template or
// scope change the person may make; the rights are those of that command).
type CopySource = Pick<TagRow, "name" | "space_id" | "color"> & Partial<Pick<TagRow, "color_auto" | "icon">> | { name: string; space_id: string | null; type: string; options: string };
async function createCopy(source: CopySource, workspaceId: string, spaceId: string | null, userId: string | null) {
  const name = await freeName("color" in source ? "tag" : "property", workspaceId, spaceId, source.name, await spaceName(source.space_id));
  const newId = id();
  if ("color" in source)
    await orm.insert(pageTagsTable).values({
      id: newId,
      workspace_id: workspaceId,
      space_id: spaceId,
      name,
      // The copy looks the same: colour (chosen or not) and icon (#948).
      color: source.color,
      color_auto: source.color_auto === 0 ? 0 : 1,
      icon: source.icon ?? null,
      position: nextPosition(pageTagsTable, workspaceId),
      created_by: userId,
      created_at: Date.now(),
    });
  else
    await orm.insert(pagePropertyDefsTable).values({
      id: newId,
      workspace_id: workspaceId,
      space_id: spaceId,
      name,
      type: source.type,
      options: source.options,
      position: nextPosition(pagePropertyDefsTable, workspaceId),
      created_by: userId,
      created_at: Date.now(),
    });
  return { id: newId, name };
}

// ---- Relinking pages ----

// The pages' links of a tag → another tag (or none).
// Raw (here and in relinkValues, moveForeignMeta): the pages as one JSON
// list (sql.jsonValues), however many there are.
async function relinkTag(pageIds: string[], from: string, to: string | null) {
  if (to)
    await run(
      `INSERT INTO page_tag_links(page_id,tag_id,position) SELECT page_id,?,position FROM page_tag_links WHERE tag_id=? AND page_id IN ${sql.jsonValues()} ON CONFLICT DO NOTHING`,
      to,
      from,
      json(pageIds),
    );
  await run(`DELETE FROM page_tag_links WHERE tag_id=? AND page_id IN ${sql.jsonValues()}`, from, json(pageIds));
}
// The pages' values of a definition → another (converted; options a value
// needs are added to a select there, so nothing is lost) or none.
async function relinkValues(pageIds: string[], from: DefRow, to: DefRow | null) {
  const values = await all<{ page_id: string; value: string }>(
    `SELECT page_id,value FROM page_property_values WHERE property_id=? AND page_id IN ${sql.jsonValues()}`,
    from.id,
    json(pageIds),
  );
  if (to && values.length) {
    let target = asDef(to);
    if (["select", "multiselect"].includes(target.type)) {
      const wanted = values.flatMap((v) => {
        const value: unknown = JSON.parse(v.value);
        return (Array.isArray(value) ? value : [value]).filter((x): x is string => typeof x === "string");
      });
      const merged = cleanOptions([...target.options, ...wanted].slice(0, MAX_OPTIONS));
      if (merged.length !== target.options.length) {
        await orm.update(pagePropertyDefsTable).set({ options: JSON.stringify(merged) }).where(eq(pagePropertyDefsTable.id, target.id));
        target = { ...target, options: merged };
      }
    }
    const source = asDef(from);
    for (const v of values) {
      let value: Awaited<ReturnType<typeof parsePropertyValue>> = null;
      try {
        value = await parsePropertyValue(target, convertValue(source, target, JSON.parse(v.value)), to.workspace_id);
      } catch {
        value = null;
      }
      // A value the target cannot hold stays where it is: refused, not lost.
      if (value === null) throw new HttpError(409, `„${from.name}“: Ein Wert passt nicht zu „${to.name}“. Wähle eine Eigenschaft desselben Typs oder „Kopieren“.`);
      await setPageValue(v.page_id, target.id, value);
    }
  }
  await run(`DELETE FROM page_property_values WHERE property_id=? AND page_id IN ${sql.jsonValues()}`, from.id, json(pageIds));
}

// ---- Tag names in databases (tag-backed properties, #79) ----

type TagDb = { page: Page; fields: Field[] };
async function tagDatabasesOf(pageIds: string[]): Promise<TagDb[]> {
  // Raw: whole pages, the JSON list and instr() (dialect SQL).
  return (await all<Page & { db_fields: string }>(
    `SELECT p.*,d.fields db_fields FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.id IN ${sql.jsonValues()} AND ${sql.instr("d.fields", `'"tagOptions":true'`)}>0`,
    json(pageIds),
  )).flatMap(({ db_fields, ...page }) => {
    const fields = (storedFieldsSchema.parse(JSON.parse(db_fields))).filter(isTagField);
    return fields.length ? [{ page: page, fields }] : [];
  });
}
// Folded tag name → how many records of these databases carry it.
async function recordTagNames(dbs: TagDb[]) {
  const counts = new Map<string, { name: string; records: number; spaceId: string; workspaceId: string }[]>();
  for (const db of dbs)
    for (const row of await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.page_id, db.page.id))) {
      const cells = z.record(z.string(), parsedJson).parse(JSON.parse(row.cells));
      const names = new Set<string>();
      for (const f of db.fields) {
        const value = cells[f.id];
        if (Array.isArray(value)) for (const v of value) {
          const name = z.string().safeParse(v).data;
          if (name !== undefined && cleanTagName(name)) names.add(name);
        }
      }
      for (const name of names) {
        const key = foldName(name);
        const list = counts.get(key) ?? [];
        const entry = list.find((e) => e.spaceId === db.page.space_id && e.workspaceId === db.page.workspace_id);
        if (entry) entry.records++;
        else list.push({ name, records: 1, spaceId: db.page.space_id, workspaceId: db.page.workspace_id });
        counts.set(key, list);
      }
    }
  return counts;
}

// ---- Moving pages ----

export type MoveTarget = { workspaceId: string; spaceId: string };
const candidatesFor = async (kind: MetaKind, target: MoveTarget, type?: string) =>
  kind === "tag"
    ? (await contextTags(target.workspaceId, target.spaceId)).map((t) => ({ id: t.id, name: t.name, spaceId: t.spaceId ?? null, color: t.color }))
    : (await contextProperties(target.workspaceId, target.spaceId))
        .filter((d) => d.type === type)
        .map((d) => ({ id: d.id, name: d.name, spaceId: d.spaceId ?? null, type: d.type }));

// What pages moving to `target` carry that is not at home there: tags and
// definitions of their (source) space – or, into another workspace, all.
export async function moveForeignMeta(pageIds: string[], target: MoveTarget): Promise<ForeignMeta[]> {
  const pages = await filterAsync(await all<Page>(`SELECT * FROM pages WHERE id IN ${sql.jsonValues()}`, json(pageIds)), async (p) => !(await isEncryptedPage(p)));
  if (!pages.length || await isEncryptedPage({ space_id: target.spaceId })) return [];
  const ids = pages.map((p) => p.id);
  const foreign = (item: { workspace_id: string; space_id: string | null }) =>
    item.workspace_id !== target.workspaceId || (!!item.space_id && item.space_id !== target.spaceId);
  const out: ForeignMeta[] = [];
  const tags = await all<TagRow & { n: number }>(
    `SELECT t.*,COUNT(DISTINCT l.page_id) n FROM page_tag_links l JOIN page_tags t ON t.id=l.tag_id WHERE l.page_id IN ${sql.jsonValues()} GROUP BY t.id ORDER BY t.position`,
    json(ids),
  );
  // Names in tag-backed properties of the moved databases, as the tags of
  // each database's (source) context.
  const named = await recordTagNames(await tagDatabasesOf(ids));
  const byRecords = new Map<string, number>();
  for (const [key, list] of named)
    for (const entry of list) {
      // Raw: a whole tag row (TagRow), ordered by space_id IS NOT NULL.
      const tag = await one<TagRow>(
        "SELECT * FROM page_tags WHERE workspace_id=? AND (space_id IS NULL OR space_id=?) AND lower(name)=lower(?) ORDER BY space_id IS NOT NULL",
        entry.workspaceId,
        entry.spaceId,
        key,
      );
      if (tag) byRecords.set(tag.id, (byRecords.get(tag.id) ?? 0) + entry.records);
      if (tag && !tags.some((t) => t.id === tag.id)) tags.push({ ...tag, n: 0 });
    }
  for (const tag of tags) {
    if (!foreign(tag)) continue;
    const candidates = await candidatesFor("tag", target);
    out.push({
      kind: "tag",
      id: tag.id,
      name: tag.name,
      color: asTag(tag).color,
      ...(!!asTag(tag).icon && { icon: asTag(tag).icon }),
      spaceId: tag.space_id,
      spaceName: await spaceName(tag.space_id),
      pages: tag.n,
      records: byRecords.get(tag.id) ?? 0,
      sameName: candidates.find((c) => foldName(c.name) === foldName(tag.name))?.id ?? null,
      candidates,
    });
  }
  for (const def of await all<DefRow & { n: number }>(
    `SELECT d.*,COUNT(DISTINCT v.page_id) n FROM page_property_values v JOIN page_property_defs d ON d.id=v.property_id WHERE v.page_id IN ${sql.jsonValues()} GROUP BY d.id ORDER BY d.position`,
    json(ids),
  )) {
    if (!foreign(def)) continue;
    const candidates = await candidatesFor("property", target, def.type);
    out.push({
      kind: "property",
      id: def.id,
      name: def.name,
      type: asDef(def).type,
      spaceId: def.space_id,
      spaceName: await spaceName(def.space_id),
      pages: def.n,
      records: 0,
      sameName: candidates.find((c) => foldName(c.name) === foldName(def.name))?.id ?? null,
      candidates,
    });
  }
  return out;
}

export function needsPlanMessage(items: ForeignMeta[]) {
  const names = items.map((i) => (i.kind === "tag" ? `#${i.name}` : i.name)).slice(0, 8);
  return `Die Seiten verwenden Tags oder Eigenschaften, die es am Ziel nicht gibt (${names.join(", ")}${items.length > names.length ? " …" : ""}). Wähle für jede: zuordnen, kopieren oder entfernen.`;
}

// After the pages moved (they are in `target` now): each foreign item is
// mapped, copied or removed on them and in their databases' records.
export async function applyMovePlan(user: Identity, pageIds: string[], items: ForeignMeta[], plan: MetaPlan | undefined, target: MoveTarget) {
  if (!items.length) return;
  const choices = items.map((item) => ({ item, choice: choiceFor(item, plan) }));
  if (choices.some((c) => !c.choice)) throw new HttpError(409, needsPlanMessage(choices.filter((c) => !c.choice).map((c) => c.item)));
  const dbs = new Set((await tagDatabasesOf(pageIds)).map((db) => db.page.id));
  for (const { item, choice } of choices) {
    if (!choice) throw new HttpError(409, needsPlanMessage([item]));
    if (item.kind === "tag") {
      // Raw: whole tag and definition rows (TagRow, DefRow; here and below).
      const source = await one<TagRow>("SELECT * FROM page_tags WHERE id=?", item.id);
      if (!source) continue;
      let to: { id: string; name: string } | null = null;
      if (choice.action === "map") {
        const mapped = item.candidates.find((c) => c.id === choice.to);
        if (!mapped) throw new HttpError(400, `„${item.name}“: Dieses Ziel gibt es dort nicht.`);
        to = mapped;
      } else if (choice.action === "copy") to = await createCopy(source, target.workspaceId, target.spaceId, user.id);
      await relinkTag(pageIds, source.id, to?.id ?? null);
      // Records keep tag names: renamed where the target has another name.
      if (dbs.size && (!to || foldName(to.name) !== foldName(source.name))) await rewriteTagValues(user, target.workspaceId, source.name, to?.name ?? null, null, dbs);
    } else {
      const source = await one<DefRow>("SELECT * FROM page_property_defs WHERE id=?", item.id);
      if (!source) continue;
      let to: DefRow | null = null;
      if (choice.action === "map") {
        if (!item.candidates.some((c) => c.id === choice.to)) throw new HttpError(400, `„${item.name}“: Wähle eine Eigenschaft desselben Typs am Ziel.`);
        to = (await one<DefRow>("SELECT * FROM page_property_defs WHERE id=?", choice.to))!;
      } else if (choice.action === "copy") to = (await one<DefRow>("SELECT * FROM page_property_defs WHERE id=?", (await createCopy(source, target.workspaceId, target.spaceId, user.id)).id))!;
      await relinkValues(pageIds, source, to);
    }
  }
  await syncTagFieldOptions(target.workspaceId);
  await audit(user.id, "page.move.meta", pageIds[0], JSON.stringify(choices.map((c) => [c.item.kind, c.item.name, c.choice!.action])));
}

// ---- Changing a scope ----

type ScopeItem = (TagRow & { kind: "tag" }) | (DefRow & { kind: "property" });
async function scopeItem(kind: MetaKind, workspaceId: string, itemId: string): Promise<ScopeItem> {
  // Raw: a whole row of the table of `kind` (here and in clashesIn).
  const row = await one<TagRow | DefRow>(`SELECT * FROM ${tableOf(kind)} WHERE id=? AND workspace_id=?`, itemId, workspaceId);
  if (!row) throw new HttpError(404, kind === "tag" ? "Schlagwort (Tag) nicht gefunden." : "Eigenschaft nicht gefunden.");
  return "color" in row ? { ...row, kind: "tag" } : { ...row, kind: "property" };
}
export type ScopeUsage = { spaceId: string; spaceName: string; pages: number; records: number; titles: string[] };
// Where an item is used outside `target` (null: nowhere – the whole
// workspace sees it): pages with it, and for tags records of databases with
// the tags as options. Pages in the trash count too (restored, they keep it).
// Titles only of pages `reader` may open (an owner manages every scope but
// does not read other people's private spaces or journals behind a PIN).
export async function usageOutside(item: ScopeItem, target: string | null, reader?: Identity): Promise<ScopeUsage[]> {
  if (!target) return [];
  const bySpace = new Map<string, ScopeUsage>();
  const entry = async (spaceId: string) => {
    let usage = bySpace.get(spaceId);
    if (!usage) bySpace.set(spaceId, (usage = { spaceId, spaceName: await spaceName(spaceId), pages: 0, records: 0, titles: [] }));
    return usage;
  };
  // Raw: whole pages, they go to pageRole.
  const pages = await all<Page>(
    item.kind === "tag"
      ? "SELECT p.* FROM page_tag_links l JOIN pages p ON p.id=l.page_id WHERE l.tag_id=? AND p.space_id<>?"
      : "SELECT p.* FROM page_property_values v JOIN pages p ON p.id=v.page_id WHERE v.property_id=? AND p.space_id<>?",
    item.id,
    target,
  );
  for (const p of pages) {
    const usage = await entry(p.space_id);
    usage.pages++;
    if (usage.titles.length < 5 && (!reader || ((await pageRole(reader, p)) && !(await journalLocked(reader, p))))) usage.titles.push(p.title);
  }
  if (item.kind === "tag") {
    const dbs = (
      await orm
        .select({ id: pagesTable.id, space_id: pagesTable.space_id })
        .from(pagesTable)
        .where(and(eq(pagesTable.workspace_id, item.workspace_id), ne(pagesTable.space_id, target)))
    ).map((p) => p.id);
    for (const list of (await recordTagNames(await tagDatabasesOf(dbs))).get(foldName(item.name)) ?? [])
      if (!item.space_id || item.space_id === list.spaceId) (await entry(list.spaceId)).records += list.records;
  }
  return [...bySpace.values()];
}
// Same-named items that would share a context with the item in `target`.
async function clashesIn(item: ScopeItem, target: string | null) {
  return await all<TagRow | DefRow>(
    `SELECT * FROM ${tableOf(item.kind)} WHERE workspace_id=? AND id<>? AND lower(name)=lower(?)${target ? " AND (space_id IS NULL OR space_id=?)" : ""}`,
    item.workspace_id,
    item.id,
    item.name,
    ...(target ? [target] : []),
  );
}

// "meta.usage": what changing the scope would meet.
export async function metaUsage(user: Identity, input: { workspaceId?: unknown; kind?: unknown; id?: unknown; spaceId?: unknown }) {
  const b = z.object({ workspaceId: uuid, kind: z.enum(["tag", "property"]), id: uuid, spaceId: uuid.nullable() }).parse(input);
  await requireMember(user, b.workspaceId);
  if (!(await canManageTaxonomy(user, b.workspaceId))) throw new HttpError(403, "Den Geltungsbereich ändern nur Eigentümer des Arbeitsbereichs.");
  const item = await scopeItem(b.kind, b.workspaceId, b.id);
  return {
    usage: await usageOutside(item, b.spaceId, user),
    clashes: await mapAsync(await clashesIn(item, b.spaceId), async (c) => ({ id: c.id, spaceId: c.space_id, spaceName: await spaceName(c.space_id), type: "type" in c ? c.type : undefined })),
  };
}

// "tag.scope" / "property.scope": { workspaceId, tagId | propertyId,
// spaceId (null: whole workspace), resolve?: "block" | "copy" | "remove",
// mergeSameName? }.
export async function changeScope(user: Identity, kind: MetaKind, input: { workspaceId?: unknown; tagId?: unknown; propertyId?: unknown; spaceId?: unknown; resolve?: unknown; mergeSameName?: unknown }) {
  const b = z
    .object({
      workspaceId: uuid,
      tagId: uuid.optional(),
      propertyId: uuid.optional(),
      spaceId: uuid.nullable(),
      resolve: z.enum(["block", "copy", "remove"]).default("block"),
      mergeSameName: z.boolean().default(false),
    })
    .parse(input);
  await requireMember(user, b.workspaceId, "editor");
  if (!(await canManageTaxonomy(user, b.workspaceId))) throw new HttpError(403, "Den Geltungsbereich ändern nur Eigentümer des Arbeitsbereichs.");
  const item = await scopeItem(kind, b.workspaceId, (kind === "tag" ? b.tagId : b.propertyId) ?? "");
  if ((item.space_id ?? null) === b.spaceId) return { ok: true, id: item.id };
  if (b.spaceId) await scopeSpace(b.workspaceId, b.spaceId);
  // Same names where it goes: refused, or folded in on request.
  const clashes = await clashesIn(item, b.spaceId);
  if (clashes.length && !b.mergeSameName) {
    const where = (await mapAsync(clashes, async (c) => (c.space_id ? `„${await spaceName(c.space_id)}“` : "Arbeitsbereich"))).join(", ");
    throw new HttpError(409, `Gleichnamige gibt es schon (${where}). Wähle „Gleichnamige zusammenführen“ oder benenne sie um.`);
  }
  if (item.kind === "property" && clashes.some((c) => !("type" in c) || c.type !== item.type))
    throw new HttpError(409, "Gleichnamige Eigenschaften eines anderen Typs lassen sich nicht zusammenführen.");
  // Uses outside the target space: copied for the other spaces, removed
  // there, or the change is refused.
  const usage = await usageOutside(item, b.spaceId);
  if (usage.length && b.resolve === "block")
    throw new HttpError(
      409,
      `„${item.name}“ wird außerhalb des Zielbereichs verwendet (${usage.map((u) => `${u.spaceName}: ${u.pages + u.records}`).join(", ")}). Wähle „Für andere Bereiche kopieren“ oder „Dort entfernen“.`,
    );
  for (const clash of clashes) {
    const pageIds = (
      kind === "tag"
        ? await orm.select({ id: pageTagLinksTable.page_id }).from(pageTagLinksTable).where(eq(pageTagLinksTable.tag_id, clash.id))
        : await orm.select({ id: pagePropertyValuesTable.page_id }).from(pagePropertyValuesTable).where(eq(pagePropertyValuesTable.property_id, clash.id))
    ).map((p) => p.id);
    if (item.kind === "tag") await relinkTag(pageIds, clash.id, item.id);
    else if ("type" in clash) await relinkValues(pageIds, clash, item);
    // Records name the tag: the same name, now the promoted one.
    if (kind === "tag") await orm.delete(pageTagsTable).where(eq(pageTagsTable.id, clash.id));
    else await orm.delete(pagePropertyDefsTable).where(eq(pagePropertyDefsTable.id, clash.id));
  }
  // The item takes its new scope first: copies for other spaces then have
  // its name free there.
  if (kind === "tag") await orm.update(pageTagsTable).set({ space_id: b.spaceId }).where(eq(pageTagsTable.id, item.id));
  else await orm.update(pagePropertyDefsTable).set({ space_id: b.spaceId }).where(eq(pagePropertyDefsTable.id, item.id));
  for (const use of usage) {
    const pageIds = (await orm.select({ id: pagesTable.id }).from(pagesTable).where(eq(pagesTable.space_id, use.spaceId))).map((p) => p.id);
    const dbs = new Set(pageIds);
    if (b.resolve === "copy") {
      const copy = await createCopy(item, b.workspaceId, use.spaceId, user.id);
      if (item.kind === "tag") {
        await relinkTag(pageIds, item.id, copy.id);
        if (foldName(copy.name) !== foldName(item.name)) await rewriteTagValues(user, b.workspaceId, item.name, copy.name, use.spaceId, dbs);
      } else await relinkValues(pageIds, item, (await one<DefRow>("SELECT * FROM page_property_defs WHERE id=?", copy.id))!);
    } else if (item.kind === "tag") {
      await relinkTag(pageIds, item.id, null);
      await rewriteTagValues(user, b.workspaceId, item.name, null, use.spaceId, dbs);
    } else await relinkValues(pageIds, item, null);
  }
  if (kind === "tag") await syncTagFieldOptions(b.workspaceId);
  await audit(user.id, `${kind}.scope`, item.id, `${item.name}: ${item.space_id ?? "workspace"} → ${b.spaceId ?? "workspace"}`);
  return { ok: true, id: item.id };
}

// ---- Templates ----

const templateRow = z.looseObject({ cells: z.record(z.string(), parsedJson).optional() });
const templatePayload = z.looseObject({
  meta: z.looseObject({
    tags: z.array(z.looseObject({ name: z.string(), color: z.string().optional(), space: z.boolean().optional() })).optional(),
    properties: z.array(z.looseObject({ name: z.string(), type: z.enum(PAGE_PROPERTY_TYPES), space: z.boolean().optional(), options: z.array(z.string()).optional() })).optional(),
  }).optional(),
  database: z.looseObject({ fields: storedFieldsSchema }).optional(),
  rows: z.array(templateRow).optional(),
  rowTemplates: z.array(templateRow).optional(),
});
type TemplatePayload = z.infer<typeof templatePayload>;
// Every tag name a template carries in its records (tag-backed properties).
function payloadRecordTags(payload: TemplatePayload) {
  const fields = (payload.database?.fields ?? []).filter(isTagField);
  const counts = new Map<string, { name: string; records: number }>();
  for (const row of [...(payload.rows ?? []), ...(payload.rowTemplates ?? [])])
    for (const f of fields) {
      const value = row.cells?.[f.id];
      if (Array.isArray(value))
        for (const item of value) {
          const v = z.string().safeParse(item).data;
          if (v !== undefined && cleanTagName(v)) {
            const key = foldName(v);
            const entry = counts.get(key) ?? { name: cleanTagName(v), records: 0 };
            entry.records++;
            counts.set(key, entry);
          }
        }
    }
  return counts;
}
// What a template of another space brings that its target does not have:
// its space's tags and definitions (and names the target lacks). Nothing for
// templates of the whole workspace or of the target space itself.
export async function templateDependencies(template: { space_id?: string | null; payload: string }, target: MoveTarget): Promise<ForeignMeta[]> {
  if (!template.space_id || template.space_id === target.spaceId || await isEncryptedPage({ space_id: target.spaceId })) return [];
  const payload = templatePayload.parse(JSON.parse(template.payload));
  const out: ForeignMeta[] = [];
  const from = { spaceId: template.space_id, spaceName: await spaceName(template.space_id) };
  const tags = await contextTags(target.workspaceId, target.spaceId);
  const records = payloadRecordTags(payload);
  const seen = new Set<string>();
  for (const tag of [...(payload.meta?.tags ?? []).map((t) => ({ ...t, records: 0 })), ...[...records.values()].map((r) => ({ name: r.name, space: false, color: undefined, records: r.records }))]) {
    const key = metaKey("tag", tag.name);
    const same = tags.find((t) => foldName(t.name) === foldName(tag.name));
    if (seen.has(key) || (!tag.space && same)) continue;
    seen.add(key);
    out.push({
      kind: "tag",
      id: key,
      name: cleanTagName(tag.name),
      ...(!!tag.color && { color: PAGE_TAG_COLORS.find((c) => c === tag.color) ?? "gray" }),
      ...from,
      pages: tag.records ? 0 : 1,
      records: records.get(foldName(tag.name))?.records ?? 0,
      sameName: same?.id ?? null,
      candidates: tags.map((t) => ({ id: t.id, name: t.name, spaceId: t.spaceId ?? null, color: t.color })),
    });
  }
  const defs = await contextProperties(target.workspaceId, target.spaceId);
  for (const property of payload.meta?.properties ?? []) {
    const same = defs.find((d) => foldName(d.name) === foldName(property.name) && d.type === property.type);
    if (!property.space && same) continue;
    const candidates = defs.filter((d) => d.type === property.type).map((d) => ({ id: d.id, name: d.name, spaceId: d.spaceId ?? null, type: d.type }));
    out.push({ kind: "property", id: metaKey("property", property.name), name: property.name, type: property.type, ...from, pages: 1, records: 0, sameName: same?.id ?? null, candidates });
  }
  return out;
}
// A template's payload for `target` after the choices: mapped names
// replaced, removed ones dropped (also from its records), copies under a
// name free in the target (the same, else with the source space's name).
// `copies` lists what to create in the target space; `createProperties`
// the definitions applyPortableMeta creates there.
export type TemplateCopy = { kind: MetaKind; name: string; color?: string; type?: string; options?: string[] };
export async function resolveTemplatePayload(payload: string, items: ForeignMeta[], plan: MetaPlan | undefined, target?: MoveTarget) {
  const copies: TemplateCopy[] = [];
  if (!items.length) return { payload, createProperties: new Set<string>(), copies };
  const data = templatePayload.parse(JSON.parse(payload));
  const createProperties = new Set<string>();
  const tagNames = new Map<string, string | null>();
  const copyName = async (item: ForeignMeta) =>
    target && await scopeClash(tableOf(item.kind), target.workspaceId, target.spaceId, item.name) ? (await freeName(item.kind, target.workspaceId, target.spaceId, item.name, item.spaceName ?? "")) : item.name;
  for (const item of items) {
    const choice = choiceFor(item, plan ?? { default: "auto" })!;
    const mapped = choice.action === "map" ? item.candidates.find((c) => c.id === choice.to) : undefined;
    if (choice.action === "map" && !mapped) throw new HttpError(400, `„${item.name}“: Dieses Ziel gibt es dort nicht.`);
    const name = choice.action === "copy" ? (await copyName(item)) : (mapped?.name ?? item.name);
    if (item.kind === "tag") {
      tagNames.set(foldName(item.name), choice.action === "remove" ? null : name);
      if (choice.action === "copy") copies.push({ kind: "tag", name, ...(!!item.color && { color: item.color }) });
    } else {
      const own = data.meta?.properties?.find((p) => foldName(p.name) === foldName(item.name));
      if (data.meta?.properties) {
        if (choice.action === "remove") data.meta.properties = data.meta.properties.filter((p) => p !== own);
        else data.meta.properties = data.meta.properties.map((p) => (p === own ? { ...p, name, space: mapped ? !!mapped.spaceId : true } : p));
      }
      if (choice.action === "copy") {
        createProperties.add(foldName(name));
        copies.push({ kind: "property", name, type: item.type, options: own?.options ?? [] });
      }
    }
  }
  const rename = (name: string) => (tagNames.has(foldName(name)) ? tagNames.get(foldName(name)) : name);
  if (data.meta?.tags)
    data.meta.tags = data.meta.tags.flatMap((t) => {
      const next = rename(t.name);
      return next ? [{ ...t, name: next }] : [];
    });
  const fields = (data.database?.fields ?? []).filter(isTagField);
  for (const row of [...(data.rows ?? []), ...(data.rowTemplates ?? [])])
    for (const f of fields) {
      const value = row.cells?.[f.id];
      if (row.cells && Array.isArray(value))
        row.cells[f.id] = value.flatMap<JsonValue>((v) => {
          const name = z.string().safeParse(v);
          return name.success ? (rename(name.data) ?? []) : [v];
        });
    }
  return { payload: JSON.stringify(data), createProperties, copies };
}
// Creates the copies a resolved template brings in its target space (when
// a template is copied or moved there, so it finds them).
export async function createTemplateCopies(userId: string, copies: TemplateCopy[], target: MoveTarget) {
  for (const copy of copies) {
    if (await scopeClash(tableOf(copy.kind), target.workspaceId, target.spaceId, copy.name)) continue;
    if (copy.kind === "tag")
      await createCopy({ name: copy.name, color: copy.color ?? "gray", space_id: null }, target.workspaceId, target.spaceId, userId);
    else
      await createCopy(
        { name: copy.name, type: copy.type ?? "text", options: JSON.stringify(copy.options ?? []), space_id: null },
        target.workspaceId,
        target.spaceId,
        userId,
      );
  }
}

// Reading a template of a space: only who may open that space.
export async function canSeeScopedTemplate(user: Identity, template: { workspace_id: string; space_id?: string | null }) {
  if (!template.space_id) return true;
  if (await canManageTaxonomy(user, template.workspace_id)) return true;
  // Raw: a whole space, it goes to spaceRole.
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", template.space_id);
  return !!space && !space.deleted_at && !!(await spaceRole(user, space));
}
