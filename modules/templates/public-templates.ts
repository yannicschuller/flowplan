import { z } from "zod";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { templateFilesTable } from "@/modules/platform/db-schema/template-files";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { withoutFlowletData } from "@/modules/document-model/flowlet-copy";
import { HttpError } from "@/modules/platform/http-error";
import { cleanHtml } from "@/modules/document-model/document-server";
import { mapTemplateFiles, templateFileId } from "./template-files";
import { templateCategories } from "@/modules/platform/template-categories";
import { catalogFor } from "./template-catalogs";
import type { Field, Row } from "@/modules/shared/types";

// Templates admins published for everyone, including visitors without an
// account. Only the stored template content is shown, with its own files.
type PublicTemplate = {
  id: string;
  name: string;
  kind: "document" | "database";
  category: string;
};
// A published template that is not in the trash.
const published = () => and(eq(templatesTable.visibility, "public"), isNull(templatesTable.deleted_at));
const LISTED = {
  id: templatesTable.id,
  name: sql<PublicTemplate["name"]>`${templatesTable.name}`,
  kind: sql<PublicTemplate["kind"]>`${templatesTable.kind}`,
  category: templatesTable.category,
};
const categoryLabels: Readonly<Record<string, string>> = templateCategories;
const publicHtml = z.string();
type PublicContent = {
  html?: string;
  database?: { fields: Field[] };
  rows?: Pick<Row, "cells">[];
};
export async function publicTemplates(category?: string) {
  // The old row type: name and kind are set on every template.
  return await orm
    .select(LISTED)
    .from(templatesTable)
    .where(and(published(), category ? eq(templatesTable.category, category) : undefined))
    .orderBy(asc(templatesTable.name));
}
export async function publicTemplate(id: string) {
  const [template] = await orm
    .select({ ...LISTED, payload: sql<string>`${templatesTable.payload}` })
    .from(templatesTable)
    .where(and(eq(templatesTable.id, id), published()))
    .limit(1);
  if (!template) throw new HttpError(404, "Vorlage nicht gefunden.");
  // Files of the template are served from the template, never from pages.
  const payload: PublicContent = JSON.parse(
    mapTemplateFiles(template.payload, (url) => {
      const fid = templateFileId(url);
      return fid ? `/api/public-templates/${template.id}/files/${fid}` : url;
    }),
  );
  const html = publicHtml.safeParse(payload.html);
  return {
    ...template,
    categoryLabel: categoryLabels[template.category] || "",
    html: html.success ? await withoutFlowletData(cleanHtml(html.data)) : "",
    fields: payload.database?.fields || [],
    rows: (payload.rows || []).slice(0, 100),
  };
}
export async function publicTemplateFile(templateId: string, originalId: string) {
  const [file] = await orm
    .select({ name: templateFilesTable.name, mime: templateFilesTable.mime, data: templateFilesTable.data })
    .from(templateFilesTable)
    .innerJoin(templatesTable, eq(templatesTable.id, templateFilesTable.template_id))
    .where(and(eq(templatesTable.id, templateId), published(), eq(templateFilesTable.original_id, originalId)))
    .limit(1);
  if (!file) throw new HttpError(404, "Datei nicht gefunden.");
  return file;
}
// The gallery's pages for search engines (app/sitemap.ts): the gallery, the
// built-in templates and the published ones.
export async function galleryPaths() {
  const builtIn = Object.keys(catalogFor("de")).map((key) => `/templates/starter-${key}`);
  const published = (await publicTemplates()).map((t) => `/templates/${t.id}`);
  return ["/templates", ...builtIn, ...published];
}
