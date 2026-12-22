// A PDF from a PDF template (#1206): the template's Typst source with the
// page or the records as data, resolved at export time with the exporting
// person's rights, compiled in the sandbox of part 1 (modules/import-export/typst-pdf.ts).
//
// What the template sees, all in the compiler's memory:
//   /main.typ          the template (a first line with the PDF's title)
//   /data.json         the data contract (TemplateData below, schema 1)
//   /flowplan.typ      the helpers: data, flowplan-style, content(),
//                      properties(), records-table(), value(), logo() …
//   /content/<n>.typ   the text of the page or each record, as the standard
//                      layout sets it (modules/import-export/export-typst.ts), for content()
//   /files/…, /pictures/…, /assets/logo.*  pictures the person may read
// Nothing else: no files of the server, no network, no Typst packages, no
// plugins. Data the person may not read is never in it – not even as null:
// hidden properties, private records and related records of databases the
// person cannot open are left out by modules/import-export/export-content.ts.
import { z } from "zod";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { audit, one } from "@/modules/platform/db";
import { ct, contentLocale } from "@/modules/platform/content-locale";
import { exportName } from "@/modules/shared/export-name";
import { collectExportContent, withExportLookups, imageExtension, fileId, type ExportCell, type ExportContent, type ExportPage } from "./export-content";
import { documentTypst } from "./export-typst";
import { typstHelpers, typstRules, typstMedia, type NativePdfSelection } from "./export-native-pdf";
import { PDF_MAX_PAGES } from "./export-pdf";
import { DEFAULT_PRINT_OPTIONS } from "@/modules/shared/print-options";
import { compileTypst, TypstCompileError, TypstLimitError, type TypstDiagnostic, type TypstResult } from "./typst-pdf";
import { usablePdfTemplate, requireTemplateEditor, PDF_TEMPLATE_LIMITS } from "./pdf-templates";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { uploadSource } from "@/modules/platform/storage";
import { readFileSync } from "node:fs";
import { offThread, type PoolJobOptions } from "@/modules/platform/worker-pool";
import { database } from "@/modules/databases/database-row";
import { readableDatabase } from "@/modules/record-access/visible-fields";
import type { Field, Identity } from "@/modules/shared/types";

export const TEMPLATE_SCHEMA = 1;
// A preview is a draft being written: a short time, so a slow one is
// noticed at once and leaves the compiler to the others.
export const PREVIEW_TIMEOUT_MS = 10_000;
const TYPST_IMAGES = new Set(["png", "jpg", "gif", "webp", "svg"]);

export type TemplateCell = { id: string; name: string; type: string; text: string; value: unknown; isTitle: boolean };
export type TemplateRecord = {
  id: string;
  number: number | null;
  title: string;
  url: string;
  createdAt: string | null;
  updatedAt: string | null;
  cover: string | null;
  cells: TemplateCell[];
  values: Record<string, TemplateCell>;
  byName: Record<string, string>;
  relations: Record<string, { id: string; title: string; url: string }[]>;
  files: Record<string, { name: string; image: string | null }[]>;
  content: string | null;
};
export type TemplateData = {
  schema: number;
  generatedAt: string;
  locale: string;
  exportedBy: { name: string };
  workspace: { name: string };
  kind: "page" | "record" | "records";
  logo: string | null;
  page: { id: string; title: string; url: string; cover: string | null; tags: string[]; properties: Record<string, string>; content: string | null } | null;
  database: { id: string; title: string; url: string; fields: { id: string; name: string; type: string }[] } | null;
  view: { id: string } | null;
  records: TemplateRecord[];
};

// /flowplan.typ: the helpers of the standard layout, the data and the
// functions a template builds on.
export function templateLibrary() {
  const rules = typstRules(DEFAULT_PRINT_OPTIONS, "", "").filter((rule) => !rule.startsWith("set document"));
  return [
    `// Flowplan's helpers for PDF templates (schema ${TEMPLATE_SCHEMA}).`,
    `#let data = json("/data.json")`,
    ...typstHelpers().map((line) => `#${line}`),
    `// The standard look: #show: flowplan-style`,
    `#let flowplan-style(body) = {`,
    ...rules.map((rule) => `  ${rule}`),
    `  body`,
    `}`,
    `// The text of the page or a record, as the standard layout sets it.`,
    `#let content(item) = if type(item) == dictionary and item.at("content", default: none) != none { include item.content }`,
    `// The logo of the template (none without one).`,
    `#let logo(..args) = if data.logo != none { fp-image(data.logo, ..args) }`,
    `// A picture of the data (a cover, a file of a record).`,
    `#let picture(path, ..args) = if path != none { fp-image(path, ..args) }`,
    `// A property's text by its name or id ("" when there is none).`,
    `#let value(record, key) = { let v = record.values.at(key, default: none); if v != none { v.text } else { record.byName.at(key, default: "") } }`,
    `// A record's properties with a value, as name and text.`,
    `#let properties(record, skip: ()) = { let rows = record.cells.filter(c => not c.isTitle and c.text != "" and c.name not in skip and c.id not in skip); if rows.len() > 0 { fp-properties(..rows.map(c => (c.name, c.text))) } }`,
    `// Records as a table: the given properties (names or ids), else all.`,
    `#let records-table(records, fields: none) = { let keys = if fields != none { fields } else if records.len() > 0 { records.at(0).cells.map(c => c.name) } else { () }; if keys.len() > 0 { table(columns: keys.len(), table.header(..keys.map(k => strong(k))), ..records.map(r => keys.map(k => value(r, k))).flatten()) } }`,
  ].join("\n");
}

const relationValues = z.array(z.object({ id: z.string(), title: z.string(), database: z.string() }));
const fileValues = z.array(z.object({ name: z.string(), url: z.string() }));
const recordUrl = (base: string, databaseId: string, rowId: string) => `${base}/#page=${databaseId}&row=${rowId}`;

// The data contract and the content files of a collected export. `image`
// maps a Flowplan address to a picture path (null: not readable or no
// picture); `contentPath` writes an entry's text and gives its path.
export function templateData(
  content: ExportContent,
  input: { author: string; workspace: string; kind: TemplateData["kind"]; logo: string | null; view?: { id: string } | null },
  image: (raw: string) => string | null,
  contentPath: (entry: ExportPage, index: number) => string | null,
): TemplateData {
  const base = appUrl().replace(/\/$/, "");
  const records = content.pages.filter((entry) => entry.rowId);
  const root = content.root;
  const toRecord = (entry: ExportPage, index: number): TemplateRecord => {
    const cells: TemplateCell[] = (entry.cells || []).map((cell: ExportCell) => ({ ...cell, value: cell.value ?? null, isTitle: !!cell.isTitle }));
    const relations: TemplateRecord["relations"] = {};
    const files: TemplateRecord["files"] = {};
    for (const cell of entry.cells || []) {
      if (cell.type === "relation" && Array.isArray(cell.value))
        relations[cell.id] = relationValues.parse(cell.value).map((r) => ({ id: r.id, title: r.title, url: recordUrl(base, r.database, r.id) }));
      if (cell.type === "files" && Array.isArray(cell.value))
        files[cell.id] = fileValues.parse(cell.value).map((f) => ({ name: f.name, image: fileId(f.url) ? image(f.url) : null }));
    }
    return {
      id: entry.rowId!,
      number: entry.number ?? null,
      title: entry.title,
      url: recordUrl(base, entry.page.id, entry.rowId!),
      createdAt: entry.createdAt ?? null,
      updatedAt: entry.updatedAt ?? null,
      cover: entry.cover ? image(entry.cover) : null,
      cells,
      values: Object.fromEntries(cells.map((cell) => [cell.id, cell])),
      byName: Object.fromEntries(cells.map((cell) => [cell.name, cell.text])),
      relations,
      files,
      content: contentPath(entry, index),
    };
  };
  const first = records[0];
  return {
    schema: TEMPLATE_SCHEMA,
    generatedAt: new Date().toISOString(),
    locale: contentLocale(),
    exportedBy: { name: input.author },
    workspace: { name: input.workspace },
    kind: input.kind,
    logo: input.logo,
    page:
      input.kind === "page" && content.pages[0]
        ? {
            id: content.pages[0].page.id,
            title: content.pages[0].title,
            url: content.pageUrl(content.pages[0].page.id),
            cover: content.pages[0].cover ? image(content.pages[0].cover) : null,
            tags: content.pages[0].tags || [],
            properties: Object.fromEntries((content.pages[0].properties || []).map((p) => [p.name, p.value])),
            content: contentPath(content.pages[0], 0),
          }
        : null,
    database:
      root?.kind === "database" && first
        ? { id: root.id, title: root.title, url: content.pageUrl(root.id), fields: (first.cells || []).map((cell) => ({ id: cell.id, name: cell.name, type: cell.type })) }
        : null,
    view: input.view ?? null,
    records: records.map(toRecord),
  };
}

// A file of Flowplan the person may read (the logo), as bytes: its page is
// readable and unlocked, and it is no file of a record hidden from them.
async function readableFile(user: Identity, raw: string) {
  const fid = fileId(raw);
  if (!fid) return null;
  const row = await one<{ id: string; page_id: string; mime: string }>("SELECT id,page_id,mime FROM files WHERE id=?", fid);
  if (!row) return null;
  try {
    const page = await requirePage(user, row.page_id);
    await requireUnlocked(user, page);
    if ((await hiddenFileIds(user, page)).has(row.id)) return null;
  } catch {
    return null;
  }
  const ext = imageExtension(row.mime);
  if (!ext || !TYPST_IMAGES.has(ext)) return null;
  try {
    return { ext, bytes: new Uint8Array(readFileSync(await uploadSource(row.id))) };
  } catch {
    return null;
  }
}
// The template's logo: the workspace's (members and guests see it on
// shared pages anyway) or a file the person may read.
async function logoFile(user: Identity, workspaceId: string, logo: string): Promise<[string, Uint8Array] | null> {
  if (logo === "workspace") {
    const row = await one<{ mime: string; data: Uint8Array }>(
      "SELECT a.mime,a.data FROM branding_assets a JOIN brandings b ON b.id=a.branding_id WHERE b.kind='workspace' AND b.workspace_id=? AND a.slot='logo'",
      workspaceId,
    ).catch((cause) => {
      console.warn("PDF template: the workspace logo could not be read", cause);
      return undefined;
    });
    const ext = row ? imageExtension(row.mime) : null;
    return row && ext && TYPST_IMAGES.has(ext) ? [`/assets/logo.${ext}`, new Uint8Array(row.data)] : null;
  }
  if (!logo) return null;
  const file = await readableFile(user, logo);
  return file ? [`/assets/logo.${file.ext}`, file.bytes] : null;
}

export type TemplateSource = { main: string; plain: string | null; files: [string, Uint8Array][]; plainFiles: [string, Uint8Array][] | null; images: string[]; name: string };
const encode = (text: string) => new TextEncoder().encode(text);
// The PDF's first line: its title and author; errors count lines without it.
const headLine = (title: string, author: string) => `#set document(title: ${JSON.stringify(title)}, author: ${JSON.stringify(author)})\n`;

// A collected export with a template: the files the compiler gets.
function templateFiles(content: ExportContent, input: Parameters<typeof templateData>[1], logo: [string, Uint8Array] | null, math: boolean) {
  const media = typstMedia(content, math, false);
  const texts = new Map<string, string>();
  const data = templateData(content, input, media.image, (entry, index) => {
    const path = `/content/${entry.rowId ? "r" : "p"}${index + 1}.typ`;
    texts.set(path, `#import "/flowplan.typ": *\n` + documentTypst(entry.body ?? entry.html, media.context(entry)));
    return path;
  });
  const files: [string, Uint8Array][] = [
    ["/data.json", encode(JSON.stringify(data))],
    ["/flowplan.typ", encode(templateLibrary())],
    ...[...texts].map(([path, text]): [string, Uint8Array] => [path, encode(text)]),
    ...media.files.entries(),
    ...(logo ? [logo] : []),
  ];
  return { files, hasMath: [...texts.values()].some((text) => text.includes("$")) };
}

// Step 1 in a worker thread (modules/platform/worker-pool.ts): the template's files.
export async function templatePdfSource(user: Identity, selection: NativePdfSelection & { templateId: string }, job: PoolJobOptions = {}): Promise<TemplateSource> {
  return await offThread("export.templatePdf", [user, selection], () => templateSourceHere(user, selection), job);
}
async function templateSourceHere(user: Identity, selection: NativePdfSelection & { templateId: string }): Promise<TemplateSource> {
  if (selection.spaceId || selection.children) throw new HttpError(400, "PDF-Vorlagen gelten für eine Seite, einen Eintrag oder Einträge einer Datenbank.");
  const template = await usablePdfTemplate(user, selection.templateId, selection.pageId);
  const content = await collectExportContent(user, { ...selection, maxPages: PDF_MAX_PAGES, format: "PDF", meta: true });
  if (!content.pages.length) throw new HttpError(404, "Keine Einträge zum Exportieren.");
  const records = content.pages.some((entry) => entry.rowId);
  const input: Parameters<typeof templateData>[1] = {
    author: user.name,
    workspace: (await one<{ name: string }>("SELECT name FROM workspaces WHERE id=?", template.workspaceId))?.name || "",
    kind: records ? (selection.rowId ? "record" : "records") : "page",
    logo: null,
    view: selection.view ? { id: selection.view.id } : null,
  };
  const logo = await logoFile(user, template.workspaceId, template.logo);
  input.logo = logo?.[0] ?? null;
  const built = await withExportLookups(content, (c) => templateFiles(c, input, logo, true));
  const plain = built.hasMath ? await withExportLookups(content, (c) => templateFiles(c, input, logo, false)) : null;
  await audit(user.id, "page.pdf.export", content.root!.id, `template ${template.id}`);
  const main = headLine(content.name, user.name) + template.source;
  return {
    main,
    plain: plain ? main : null,
    files: built.files,
    plainFiles: plain?.files ?? null,
    images: built.files.filter(([path]) => /^\/(files|pictures|assets)\//.test(path)).map(([path]) => path),
    name: `${exportName(content.name)}.pdf`,
  };
}

// ---- Errors ----

// A compiler message in the person's terms: where in the template ("Zeile 3,
// Spalte 7"), and Flowplan's words for what the sandbox refuses.
export type TemplateDiagnostic = { line: number | null; column: number | null; message: string; severity: "error" | "warning"; inTemplate: boolean };
export function templateDiagnostics(diagnostics: TypstDiagnostic[]): TemplateDiagnostic[] {
  return diagnostics.map((d) => {
    const at = /^(\d+):(\d+)/.exec(d.range || "");
    const inTemplate = !d.path || d.path === "/main.typ";
    // Line 0 is the PDF's title line, not the template's.
    const line = at && inTemplate ? Number(at[1]) : null;
    let message = d.message.split("\n")[0].replace(/\s*\(JsValue\(Error:[\s\S]*$/, "");
    if (/failed to load package/i.test(message)) message = ct("Typst-Pakete sind in Flowplan nicht verfügbar.", "Typst packages are not available in Flowplan.");
    else if (/access denied|failed to load file|file not found/i.test(message))
      message = ct("Diese Datei ist nicht verfügbar – eine Vorlage liest nur /data.json, /flowplan.typ und die übergebenen Bilder.", "This file is not available – a template reads only /data.json, /flowplan.typ and the pictures handed in.");
    return { line: line !== null && line >= 1 ? line : null, column: at && inTemplate ? Number(at[2]) + 1 : null, message: message.slice(0, 400), severity: d.severity === "warning" ? "warning" : "error", inTemplate };
  });
}
// The first error as one sentence, for the PDF dialog.
export function templateErrorText(diagnostics: TemplateDiagnostic[]) {
  const error = diagnostics.find((d) => d.severity === "error") || diagnostics[0];
  if (!error) return "Die PDF-Vorlage ließ sich nicht übersetzen.";
  return error.line !== null ? `PDF-Vorlage, Zeile ${error.line}, Spalte ${error.column}: ${error.message}` : `PDF-Vorlage: ${error.message}`;
}
// A template that does not compile: 422 with the messages (the editor shows
// them at their lines).
export class TemplateError extends HttpError {
  constructor(public diagnostics: TemplateDiagnostic[]) {
    super(422, templateErrorText(diagnostics));
  }
}

// `job`: whose PDF (one at a time each) and the request (modules/import-export/typst-pdf.ts).
async function compileTemplate(source: Pick<TemplateSource, "main" | "plain" | "files" | "plainFiles" | "images">, job: PoolJobOptions, timeoutMs?: number): Promise<TypstResult> {
  const limits = { ...(timeoutMs ? { timeoutMs } : {}), owner: job.owner, signal: job.signal };
  try {
    return await compileTypst({ main: source.main, files: source.files, images: source.images }, limits);
  } catch (error) {
    if (error instanceof TypstCompileError) {
      // A formula of the text: once more with formulas as code.
      if (source.plain && source.plainFiles && error.diagnostics.some((d) => d.path?.startsWith("/content/")))
        try {
          return await compileTypst({ main: source.plain, files: source.plainFiles, images: source.images }, limits);
        } catch (again) {
          if (again instanceof TypstCompileError) throw new TemplateError(templateDiagnostics(again.diagnostics));
          throw limitError(again);
        }
      throw new TemplateError(templateDiagnostics(error.diagnostics));
    }
    throw limitError(error);
  }
}
function limitError(cause: unknown) {
  if (cause instanceof TypstLimitError) {
    if (cause.reason === "timeout") return new HttpError(413, "Das PDF braucht zu lange. Bitte wähle weniger Seiten oder Einträge.");
    if (cause.reason === "memory") return new HttpError(413, "Das PDF braucht zu viel Arbeitsspeicher. Bitte wähle weniger Seiten oder Einträge.");
    return new HttpError(503, "Die PDF-Erstellung ist auf diesem Server gerade nicht verfügbar.");
  }
  return cause;
}

// Both steps: the PDF of a template.
export async function exportTemplatePdf(user: Identity, selection: NativePdfSelection & { templateId: string }, job: PoolJobOptions = {}) {
  const source = await templatePdfSource(user, selection, job);
  const result = await compileTemplate(source, job);
  return { bytes: Buffer.from(result.pdf.buffer, result.pdf.byteOffset, result.pdf.byteLength), name: source.name, pages: result.pages };
}

// ---- Preview ----

// Values to show when there is no record yet: one of every property, by type.
function sampleValue(field: Pick<Field, "type" | "name" | "options">, n: number) {
  switch (field.type) {
    case "number":
    case "rollup":
    case "formula":
      return { text: String(42 * n), value: 42 * n };
    case "checkbox":
      return { text: ct("Ja", "Yes"), value: true };
    case "date":
    case "created_at":
    case "updated_at":
      return { text: "2026-12-15", value: "2026-12-15" };
    case "select": {
      const option = String(field.options?.[0] ?? ct("Option", "Option"));
      return { text: option, value: option };
    }
    case "multiselect":
      return { text: ct("Eins, Zwei", "One, Two"), value: [ct("Eins", "One"), ct("Zwei", "Two")] };
    case "person":
    case "created_by":
    case "updated_by":
      return { text: "Ada Lovelace", value: ["Ada Lovelace"] };
    case "relation":
      return { text: ct("Verknüpfter Eintrag", "Related record"), value: [] satisfies string[] };
    case "files":
      return { text: "", value: [] satisfies string[] };
    default:
      return { text: `${field.name} ${n}`, value: `${field.name} ${n}` };
  }
}
// Sample data for a template of a database (its properties) or of the
// workspace (a few made-up ones): three records with a short text.
export function sampleData(input: { author: string; workspace: string; logo: string | null; database: { id: string; title: string; fields: Field[] } | null }) {
  const fields = input.database?.fields.length
    ? input.database.fields
    : ([
        { id: "title", name: ct("Name", "Name"), type: "text" },
        { id: "status", name: ct("Status", "Status"), type: "select", options: [ct("Offen", "Open||task status")] },
        { id: "amount", name: ct("Betrag", "Amount"), type: "number" },
        { id: "due", name: ct("Fällig am", "Due"), type: "date" },
      ] satisfies Field[]);
  const base = appUrl().replace(/\/$/, "");
  const dbId = input.database?.id || "00000000-0000-0000-0000-000000000000";
  const texts: [string, string][] = [];
  const records: TemplateRecord[] = [1, 2, 3].map((n) => {
    const cells: TemplateCell[] = fields.map((field, index) => {
      const sample = index === 0 ? { text: `${ct("Beispiel", "Example")} ${n}`, value: `${ct("Beispiel", "Example")} ${n}` } : sampleValue(field, n);
      return { id: field.id, name: field.name, type: field.type, ...sample, isTitle: index === 0 };
    });
    const path = `/content/r${n}.typ`;
    texts.push([path, `#import "/flowplan.typ": *\n#"${ct("Der Text des Eintrags steht hier.", "The record's text goes here.")}"`]);
    return {
      id: `sample-${n}`,
      number: n,
      title: cells[0].text,
      url: `${base}/#page=${dbId}`,
      createdAt: "2026-12-15T09:00:00Z",
      updatedAt: "2026-12-15T09:00:00Z",
      cover: null,
      cells,
      values: Object.fromEntries(cells.map((cell) => [cell.id, cell])),
      byName: Object.fromEntries(cells.map((cell) => [cell.name, cell.text])),
      relations: {},
      files: {},
      content: path,
    };
  });
  return {
    data: {
      schema: TEMPLATE_SCHEMA,
      generatedAt: new Date().toISOString(),
      locale: contentLocale(),
      exportedBy: { name: input.author },
      workspace: { name: input.workspace },
      kind: "records",
      logo: input.logo,
      page: null,
      database: { id: dbId, title: input.database?.title || ct("Beispieldatenbank", "Sample database"), url: `${base}/#page=${dbId}`, fields: fields.map((f) => ({ id: f.id, name: f.name, type: f.type })) },
      view: null,
      records,
    } satisfies TemplateData,
    texts,
  };
}

// The preview in the editor: a draft source with sample data or with a
// real page or record (read with the editor's rights). Only for those who
// may change templates there; a shorter time limit.
export async function previewTemplate(
  user: Identity,
  input: { workspaceId?: string; databaseId?: string | null; source: string; logo: string; pageId?: string; rowId?: string },
  job: PoolJobOptions = {},
) {
  if (input.source.length > PDF_TEMPLATE_LIMITS.source) throw new HttpError(413, "Die PDF-Vorlage ist zu lang.");
  const { workspaceId, database: db } = await requireTemplateEditor(user, { workspaceId: input.workspaceId, databaseId: input.databaseId });
  const workspace = (await one<{ name: string }>("SELECT name FROM workspaces WHERE id=?", workspaceId))?.name || "";
  const logo = await logoFile(user, workspaceId, input.logo);
  let source: TemplateSource;
  if (input.pageId || input.rowId) {
    const pageId = input.pageId || db?.id;
    if (!pageId) throw new HttpError(400, "Seite fehlt.");
    const content = await collectExportContent(user, { pageId, rowId: input.rowId, maxPages: 1, format: "PDF", meta: true });
    const kind: TemplateData["kind"] = input.rowId ? "record" : "page";
    const built = await withExportLookups(content, (c) => templateFiles(c, { author: user.name, workspace, kind, logo: logo?.[0] ?? null }, logo, true));
    source = { main: headLine(content.name, user.name) + input.source, plain: null, files: built.files, plainFiles: null, images: built.files.filter(([p]) => /^\/(files|pictures|assets)\//.test(p)).map(([p]) => p), name: "" };
  } else {
    // The editor's own view of the database: hidden properties are not
    // offered as samples either.
    const visible = db ? (await readableDatabase(user, db, await database(db.id))).fields : null;
    const sample = sampleData({ author: user.name, workspace, logo: logo?.[0] ?? null, database: db && visible ? { id: db.id, title: db.title, fields: visible } : null });
    const files: [string, Uint8Array][] = [
      ["/data.json", encode(JSON.stringify(sample.data))],
      ["/flowplan.typ", encode(templateLibrary())],
      ...sample.texts.map(([path, text]): [string, Uint8Array] => [path, encode(text)]),
      ...(logo ? [logo] : []),
    ];
    source = { main: headLine(ct("Vorschau", "Preview"), user.name) + input.source, plain: null, files, plainFiles: null, images: logo ? [logo[0]] : [], name: "" };
  }
  const result = await compileTemplate(source, job, PREVIEW_TIMEOUT_MS);
  return { bytes: Buffer.from(result.pdf.buffer, result.pdf.byteOffset, result.pdf.byteLength), pages: result.pages };
}
