import { createHash } from "node:crypto";
import { templateCategoryIds } from "@/modules/platform/template-categories";
import { quotaCheckpoint } from "@/modules/instance/workspace-quota";
import { userStorageCheckpoint } from "@/modules/admin/user-limits";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { id, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { templateFilesTable } from "@/modules/platform/db-schema/template-files";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { HttpError } from "@/modules/platform/http-error";
import { requireMember } from "@/modules/workspaces/permissions";
import { readZip, writeZip } from "@/modules/import-export/archive";
import { savedDatabaseTemplateSchema } from "@/modules/databases/saved-database-template";
import { requireTemplate, requireTemplateSpace, savedDocumentTemplateSchema } from "./page-templates";
import { mapTemplateFiles, MAX_TEMPLATE_FILES, templateFileId } from "./template-files";
import { MAX_TEMPLATE_PAYLOAD } from "@/modules/shared/template-rules";
import { appearanceSchema } from "@/modules/ui/page-appearance";
import type { Identity } from "@/modules/shared/types";

// Portable template files: template.json (manifest and content) plus the
// attachments under files/<original id>, verified by SHA-256.
export const TEMPLATE_FORMAT = "flowplan-template-1";
// modules/marketplace/marketplace-package.ts MARKETPLACE_FORMAT (not imported: that module imports this one).
const MARKETPLACE_PACKAGE_FORMAT = "flowplan-marketplace-1";
// The marketplace's import of a package as a template (#1097,
// importPackageAsTemplate), registered by modules/marketplace/marketplace-package.ts
// when it loads: marketplace imports this module, so importing it here would
// close a cycle. Every caller of importTemplate loads it (the API route,
// marketplace-check, marketplace-package).
type PackageImport = (user: Identity, workspaceId: string, bytes: Buffer, visibility: "private" | "workspace", spaceId: string | null) => Promise<{ id: string }>;
let packageImport: PackageImport | null = null;
export function registerPackageImport(fn: PackageImport) {
  packageImport = fn;
}
export class PackageImportNotRegisteredError extends Error {
  constructor() {
    super('The marketplace package import is not registered: import "@/modules/marketplace/marketplace-package" in this entry point.');
    this.name = "PackageImportNotRegisteredError";
  }
}
const manifestSchema = z.object({
  format: z.literal(TEMPLATE_FORMAT),
  name: z.string().trim().min(1).max(200),
  kind: z.enum(["document", "database"]),
  category: z.enum(templateCategoryIds).or(z.literal("")).catch("").optional(),
  payload: z.string().max(MAX_TEMPLATE_PAYLOAD),
  files: z
    .array(
      z.object({
        id: z.string().uuid(),
        name: z.string().max(300),
        mime: z.string().max(200),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .max(MAX_TEMPLATE_FILES),
});
const sha = (data: Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

export async function exportTemplate(
  user: Identity,
  workspaceId: string,
  templateId: string,
) {
  const template = await requireTemplate(user, templateId, workspaceId);
  const files = await orm
    .select({ original_id: templateFilesTable.original_id, name: templateFilesTable.name, mime: templateFilesTable.mime, data: templateFilesTable.data })
    .from(templateFilesTable)
    .where(eq(templateFilesTable.template_id, template.id));
  const manifest = {
    format: TEMPLATE_FORMAT,
    name: template.name,
    kind: template.kind,
    category: template.category || "",
    payload: template.payload,
    files: files.map((f) => ({
      id: f.original_id,
      name: f.name,
      mime: f.mime,
      sha256: sha(f.data),
    })),
  };
  const entries = new Map<string, Buffer>([
    ["template.json", Buffer.from(JSON.stringify(manifest))],
    ...files.map((f): [string, Buffer] => [`files/${f.original_id}`, Buffer.from(f.data)]),
  ]);
  return { name: template.name, zip: await writeZip(entries) };
}

// Validates like saving from a page: document HTML or a complete database
// template, and every referenced attachment must be included.
export async function importTemplate(
  user: Identity,
  workspaceId: string,
  bytes: Buffer,
  visibility: "private" | "workspace",
  spaceId: string | null = null,
) {
  await requireMember(user, workspaceId, "editor");
  if (spaceId) await requireTemplateSpace(user, workspaceId, spaceId);
  const entries = await readZip(bytes, { foreign: true, maxEntries: 202 });
  const raw = entries.get("template.json");
  if (!raw) throw new HttpError(400, "template.json fehlt.");
  let json: unknown;
  try {
    json = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new HttpError(400, "Keine gültige K-Note-Vorlage.");
  }
  // A marketplace package (`.flowplan-template`) that reached the plain
  // template import: browsers that append ".zip" to the download (Safari,
  // Firefox) name it like a template export (`.flowplan-template.zip`), so
  // the template list sends it here (#1097). Imported as a package.
  if (z.object({ format: z.literal(MARKETPLACE_PACKAGE_FORMAT) }).safeParse(json).success) {
    if (!packageImport) throw new PackageImportNotRegisteredError();
    return packageImport(user, workspaceId, bytes, visibility, spaceId);
  }
  let manifest: z.infer<typeof manifestSchema>;
  try {
    manifest = manifestSchema.parse(json);
  } catch {
    throw new HttpError(400, "Keine gültige K-Note-Vorlage.");
  }
  let content: unknown;
  try {
    content = JSON.parse(manifest.payload);
  } catch {
    throw new HttpError(400, "Vorlageninhalt ist beschädigt.");
  }
  const valid =
    manifest.kind === "database"
      ? savedDatabaseTemplateSchema.safeParse(content).success
      : savedDocumentTemplateSchema.extend({ appearance: appearanceSchema.optional() }).safeParse(content).success;
  if (!valid) throw new HttpError(400, "Vorlageninhalt ist ungültig.");
  const listed = new Map(manifest.files.map((f) => [f.id, f]));
  const referenced = new Set<string>();
  mapTemplateFiles(manifest.payload, (url) => {
    const fid = templateFileId(url);
    if (fid) referenced.add(fid);
    return url;
  });
  for (const fid of referenced)
    if (!listed.has(fid)) throw new HttpError(400, "Ein Vorlagenanhang fehlt.");
  for (const file of manifest.files) {
    const data = entries.get(`files/${file.id}`);
    if (!data || sha(data) !== file.sha256)
      throw new HttpError(
        400,
        `Anhang „${file.name}“ fehlt oder ist beschädigt.`,
      );
  }
  return await transaction(async () => {
    const quota = await quotaCheckpoint(workspaceId);
    const storage = await userStorageCheckpoint(user);
    const templateId = id();
    await orm.insert(templatesTable).values({
      id: templateId,
      workspace_id: workspaceId,
      space_id: spaceId,
      name: manifest.name,
      kind: manifest.kind,
      payload: manifest.payload,
      created_by: user.id,
      visibility,
      category: manifest.category || "",
    });
    for (const file of manifest.files)
      await orm.insert(templateFilesTable).values({
        id: id(),
        template_id: templateId,
        original_id: file.id,
        name: file.name,
        mime: file.mime,
        data: entries.get(`files/${file.id}`)!,
      });
    await quota();
    await storage();
    return { id: templateId };
  }, user);
}
