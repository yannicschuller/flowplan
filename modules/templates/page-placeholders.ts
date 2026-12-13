// Placeholders in page templates (#653): "{{Kunde}}" in the title, the
// text or a text property of a saved document template becomes the new
// page's value of that property – once, when the page is created from the
// template. The same names, rules and formatting as record templates
// (modules/database-model/record-placeholders.ts): properties by name (a property named like a
// built-in wins), the built-ins {{Titel}}, {{Heute}}, {{Jetzt}},
// {{Ersteller}}, {{Ich}} and {{Bereich}}; values only ever as plain text,
// unknown placeholders stay as written, empty properties become empty.
import { withLookups } from "@/modules/shared/resolve-ahead";
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { one, id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { htmlState } from "@/modules/document-model/document-server";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { contextProperties, pageMeta, setPageValue } from "@/modules/document-model/page-meta-read";
import { MAX_TEXT_VALUE, type PageInfo, type PageMeta, type PagePropertyDef } from "@/modules/document-model/page-properties";
import { mapHtmlPlaceholders, mapPlaceholders, placeholderTarget, placeholderValue, type PlaceholderFormat } from "@/modules/database-model/record-placeholders";
import { builtinValue, formatFor, placeholderZone, spaceName, type BuiltinValues } from "@/modules/databases/record-template-apply";
import { Temporal } from "@/modules/shared/date-values";
import type { Field, Identity, Page } from "@/modules/shared/types";

// The computed properties read from the page itself.
const INFO = new Map<PagePropertyDef["type"], keyof PageInfo>([
  ["created_at", "createdAt"],
  ["created_by", "createdBy"],
  ["updated_at", "updatedAt"],
  ["updated_by", "updatedBy"],
]);
const textProperty = z.string();

// The page's properties as the fields placeholders name, with their
// values. Every definition of the page's context counts: one without a
// value on this page becomes empty text.
function pagePlaceholderFields(defs: PagePropertyDef[], values: PageMeta["values"], info: PageInfo) {
  const fields: Field[] = defs.map((def) => ({ id: def.id, name: def.name, type: def.type, options: def.options }));
  const cells: PageMeta["values"] = {};
  for (const def of defs) {
    const from = INFO.get(def.type);
    cells[def.id] = from ? info[from] : values[def.id];
  }
  return { fields, cells };
}

// The text each placeholder becomes on one page. `title` undefined keeps
// {{Titel}} as written (in the title itself).
function pagePlaceholderResolver(
  fields: Field[],
  cells: PageMeta["values"],
  builtins: BuiltinValues,
  fmt: PlaceholderFormat,
) {
  return (key: string): string | undefined => {
    const target = placeholderTarget(key, fields);
    if (!target) return undefined;
    if ("gone" in target) return "";
    if ("field" in target) return placeholderValue(target.field, cells[target.field.id], fmt);
    return builtinValue(target.builtin, builtins, fmt);
  };
}

// A document page just created from a saved template: its title, text and
// text properties with the placeholders filled. Encrypted pages are left
// alone (the server never reads them).
export async function fillPagePlaceholders(actor: Identity, pageId: string, zone?: string) {
  // Raw: read as a Page.
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!page || page.kind !== "document" || (await isEncryptedPage(page))) return;
  // The old row type: html is never null (DEFAULT '').
  const [doc] = await orm.select({ html: sql<string>`${documentsTable.html}` }).from(documentsTable).where(eq(documentsTable.page_id, pageId)).limit(1);
  const meta = await pageMeta(pageId);
  const defs = await contextProperties(page.workspace_id, page.space_id);
  const texts = defs.flatMap((def) => {
    if (def.type !== "text") return [];
    const text = textProperty.safeParse(meta.values[def.id]).data;
    return text?.includes("{{") ? [{ id: def.id, text }] : [];
  });
  if (!page.title.includes("{{") && !doc?.html.includes("{{") && !texts.length) return;
  const { fields, cells } = pagePlaceholderFields(defs, meta.values, meta.info);
  const tz = placeholderZone(zone);
  const builtins: BuiltinValues = {
    title: () => undefined,
    creator: page.created_by,
    actor,
    space: await spaceName(page.space_id),
    now: Temporal.Now.plainDateTimeISO(tz),
  };
  const filled = await withLookups<PlaceholderFormat, { title: string; html: string | undefined; texts: [string, string][] }>(
    formatFor(actor, tz),
    (fmt) => {
      const title = mapPlaceholders(page.title, pagePlaceholderResolver(fields, cells, builtins, fmt)).trim() || page.title;
      const resolve = pagePlaceholderResolver(fields, cells, { ...builtins, title: () => title }, fmt);
      return {
        title,
        html: doc && mapHtmlPlaceholders(doc.html, resolve),
        texts: texts.map(({ id, text }) => [id, mapPlaceholders(text, resolve).slice(0, MAX_TEXT_VALUE)]),
      };
    },
  );
  if (filled.title !== page.title) await orm.update(pagesTable).set({ title: filled.title.slice(0, 500) }).where(eq(pagesTable.id, pageId));
  if (doc && filled.html !== undefined && filled.html !== doc.html)
    await orm.update(documentsTable).set({ html: filled.html, state: htmlState(filled.html), generation: id() }).where(eq(documentsTable.page_id, pageId));
  for (const [propertyId, value] of filled.texts)
    if (value !== meta.values[propertyId]) await setPageValue(pageId, propertyId, value.trim() ? value : null);
}
