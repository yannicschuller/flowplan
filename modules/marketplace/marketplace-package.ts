// Marketplace packages (docs: Marketplace): one `*.flowplan-template` file,
// a ZIP with
//
//   template.json   {format: "flowplan-marketplace-1", kind, title, titles?
//                    (always with `en` in packages built here; optional when reading),
//                    summary, description?, category, tags, minVersion, language,
//                    payload, license?, author?, marketplace?}  (≤ 64 KB)
//   payload/…       the kind's own exchange format, unchanged:
//                     document, database  payload/template.zip  (flowplan-template-1, modules/templates/template-exchange.ts)
//                                         without what is about people (modules/marketplace/marketplace-public-template.ts);
//                                         a flashcard deck + payload/study-meta.json (numbers and sample cards
//                                           for the marketplace's preview, modules/marketplace/marketplace-study-meta.ts)
//                     workflow            payload/workflow.json (flowplan.workflow, modules/workflows/portable.ts)
//                                         + payload/workflow-meta.json (names, symbols and gaps for the
//                                           marketplace's viewer, modules/marketplace/marketplace-workflow-meta.ts)
//                     whiteboard          payload/whiteboard.json (flowplan.whiteboard-template, modules/whiteboards/whiteboard-user-templates.ts)
//                     appearance          payload/theme.json + payload/fonts/<id>.<ext> (flowplan.workspace-look)
//                     link-rules          payload/link-rules.json (flowplan.link-rules)
//                     theme               payload/theme.json (flowplan.theme, docs/specs/themes.md);
//                                         the previews are pictures the publish dialog renders from it
//                     flowlet             payload/flowlet.zip (the bundle, modules/flowlets/flowlet-bundle.ts); published ones
//                                         carry the marketplace's signature in marketplace.flowlet, without
//                                         which nothing is installed (modules/flowlets/flowlet-signature.ts)
//   preview/1…4     optional pictures (WebP, PNG, JPEG, ≤ 1 MB each)
//
// The whole file is at most 25 MB. Building is permission-checked like the
// kind's own export, and never by guests. Reading trusts nothing: the file
// may come from the marketplace, from a download or from anyone – sizes,
// ZIP safety (yauzl refuses absolute and ../ paths; budgets and the
// compression ratio stop zip bombs), the envelope and the kind's schema are
// checked again here, and the import of each kind validates once more.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { eq } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { isGuest, pageRole, requireMember } from "@/modules/workspaces/permissions";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import { readZip, writeZip } from "@/modules/import-export/archive";
import { templateCategoryIds } from "@/modules/platform/template-categories";
import { requireTemplate, type PageTemplate } from "@/modules/templates/page-templates";
import { exportTemplate, importTemplate, registerPackageImport, TEMPLATE_FORMAT } from "@/modules/templates/template-exchange";
import { exportWorkflow, parseExport, type WorkflowExport } from "@/modules/workflows/portable";
import { requireWorkflow } from "@/modules/workflows/store";
import { isConfigText, type WorkflowNode } from "@/modules/workflows/node-schema";
import { parseGraph, type WorkflowGraph } from "@/modules/workflows/graph";
import { LINK_RULES_FORMAT, LOOK_FORMAT, MARKETPLACE_FORMAT, MARKETPLACE_KINDS, PACKAGE_LIMITS, PACKAGE_PAYLOAD_PATHS, type MarketplaceKind } from "@/modules/shared/marketplace-format";
import { fixedHost, nodeSpec } from "@/modules/workflows/catalog";
import { BOARD_TEMPLATE_FORMAT, cleanTemplateItems, exportBoardTemplate, importBoardTemplate, portableTemplateItems } from "@/modules/whiteboards/whiteboard-user-templates";
import { exportLook, FONT_LIMITS, importLook, sniffFont } from "@/modules/appearance/workspace-fonts";
import { themeCustomFonts, workspaceThemeSchema } from "@/modules/appearance/workspace-theme";
import { importLinkRules, workspaceLinkRules } from "@/modules/editor-kit/auto-link-rules";
import { SWITCH_DEFAULTS, SWITCH_IDS, ThemeError, THEME_FORMAT, portableTheme, serializeTheme, switchesOf, themeName, validateTheme, type ThemeFile } from "@/modules/appearance/ui-theme";
import { readTheme, saveTheme } from "@/modules/appearance/ui-themes-server";
import { AUTO_LINK_LIMITS, autoLinkRuleSchema, ruleProblems } from "@/modules/editor-kit/auto-link";
import { flowletForPackage, flowletPreview, installFlowlet } from "./flowlet-marketplace";
import { readBundle, type Bundle } from "@/modules/flowlets/flowlet-bundle";
import { FLOWLET_SINCE, THEME_SINCE, packageMinVersion, requireMarketplace } from "./marketplace-config";
import { referenceGaps, workflowMeta, workflowMetaBytes, WORKFLOW_META_PATH } from "./marketplace-workflow-meta";
import { packageFileName, packageTitle } from "@/modules/shared/marketplace-handover";
import { STUDY_META_PATH, studyMetaBytes, templateStudyMeta } from "./marketplace-study-meta";
import { peopleCleaner, publicTemplateContent, type People } from "./marketplace-public-template";
import type { Identity } from "@/modules/shared/types";
import { registeredCommandRunner } from "@/modules/platform/command-runner";

export const MARKETPLACE_LANGUAGES = ["de", "en", "fr", "zh", "multi"] as const;

const localized = (max: number) => z.object({ de: z.string().max(max).optional(), en: z.string().max(max).optional() }).passthrough();
// Unknown fields are kept (the marketplace adds license, author, marketplace).
export const packageManifestSchema = z
  .object({
    format: z.literal(MARKETPLACE_FORMAT),
    kind: z.enum(MARKETPLACE_KINDS),
    title: z.string().trim().min(1).max(PACKAGE_LIMITS.title),
    // The title per interface language (the marketplace shows the visitor's); `title` is the fallback.
    titles: localized(PACKAGE_LIMITS.title).optional().catch(undefined),
    summary: localized(PACKAGE_LIMITS.summary),
    description: localized(PACKAGE_LIMITS.description).optional(),
    category: z.enum(templateCategoryIds).catch("other"),
    tags: z.array(z.string().trim().min(1).max(PACKAGE_LIMITS.tag)).max(PACKAGE_LIMITS.tags).catch([]).default([]),
    minVersion: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
    language: z.enum(MARKETPLACE_LANGUAGES).catch("multi"),
    payload: z.string().regex(/^payload\/[A-Za-z0-9._/-]{1,190}$/).refine((p) => !p.split("/").includes(".."), "payload path"),
    license: z.string().max(30).optional().catch(undefined),
    author: z.object({ name: z.string().max(120).optional(), handle: z.string().max(80).optional() }).passthrough().optional().catch(undefined),
    marketplace: z
      .object({ id: z.string().max(100).optional(), slug: z.string().max(120).optional(), version: z.number().optional(), url: z.string().max(500).optional() })
      .passthrough()
      .optional()
      .catch(undefined),
  })
  .passthrough();
export type PackageManifest = z.infer<typeof packageManifestSchema>;

// What the person sets in the publish dialog. The English title is required
// (the marketplace refuses packages without `titles.en`), the German one
// optional; `title` follows from them (packageTitle). A `title` sent along
// by an older caller is ignored.
const titleText = z.string().trim().max(PACKAGE_LIMITS.title).default("");
export const packageMetaSchema = z.object({
  title: z.string().optional(),
  titles: z.object({ de: titleText, en: titleText }).default({ de: "", en: "" }),
  summary: z.object({ de: z.string().trim().max(PACKAGE_LIMITS.summary).default(""), en: z.string().trim().max(PACKAGE_LIMITS.summary).default("") }),
  description: z.object({ de: z.string().max(PACKAGE_LIMITS.description).default(""), en: z.string().max(PACKAGE_LIMITS.description).default("") }).optional(),
  category: z.enum(templateCategoryIds).catch("other"),
  tags: z.array(z.string().trim().min(1).max(PACKAGE_LIMITS.tag)).max(PACKAGE_LIMITS.tags).default([]),
  language: z.enum(MARKETPLACE_LANGUAGES).default("de"),
});
export type PackageMeta = z.infer<typeof packageMetaSchema>;

const fail = (message: string, status = 400) => new HttpError(status, message);
const fontExtension = { woff2: "woff2", woff: "woff", truetype: "ttf", opentype: "otf" } as const;

// ---- Pictures ----

export type ImageType = "png" | "jpeg" | "webp";
export function sniffImage(bytes: Buffer): ImageType | null {
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length > 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}
const imageExtension = (type: ImageType) => (type === "jpeg" ? "jpg" : type);
const imageMime = (type: ImageType) => `image/${type}`;
function checkPreviews(previews: Buffer[]) {
  if (previews.length > PACKAGE_LIMITS.previews) throw fail("Höchstens 4 Vorschaubilder.");
  return previews.map((bytes) => {
    if (bytes.length > PACKAGE_LIMITS.previewBytes) throw fail("Ein Vorschaubild ist größer als 1 MB.", 413);
    const type = sniffImage(bytes);
    if (!type) throw fail("Vorschaubilder müssen WebP-, PNG- oder JPEG-Bilder sein.");
    return { type, bytes };
  });
}

// ---- Building (instance → marketplace) ----

export type PackageSource = { kind: MarketplaceKind; workspaceId: string; id?: string | null };
// What the publish dialog shows before building: defaults and what stays here.
export type PackageNote = { code: "images-dropped" | "references-cleared" | "fonts" | "secrets-never" | "people-cleared" | "study-never" | "theme-fonts" | "flowlet-source"; count?: number };
type PayloadKind = MarketplaceKind | PageTemplate["kind"];
type Payload = { kind: PayloadKind; title: string; category: string; path: string; entries: [string, Buffer][]; notes: PackageNote[] };

// Guests never publish; each kind checks its own permission.
async function payloadFor(user: Identity, source: PackageSource): Promise<Payload> {
  const wid = z.uuid().parse(source.workspaceId);
  await requireMember(user, wid);
  if (await isGuest(user, wid)) throw fail("Gäste dürfen nichts im Marketplace veröffentlichen.", 403);
  const path = PACKAGE_PAYLOAD_PATHS[source.kind];
  switch (source.kind) {
    case "document":
    case "database": {
      // Own templates of this workspace: their creator or an owner (like managing them).
      const template = await requireTemplate(user, source.id, wid);
      const role = await requireMember(user, wid, "editor");
      if (template.workspace_id !== wid || (template.created_by !== user.id && role !== "owner"))
        throw fail("Nur der Ersteller oder ein Besitzer darf die Vorlage veröffentlichen.", 403);
      const exported = await exportTemplate(user, wid, template.id);
      const pub = await publicTemplateZip(exported.zip, wid);
      return {
        kind: template.kind,
        title: template.name,
        category: template.category || "other",
        path,
        entries: [[path, pub.zip], ...pub.study],
        notes: [...(pub.study.length ? [{ code: "study-never" as const }] : []), ...(pub.cleared ? [{ code: "people-cleared" as const, count: pub.cleared }] : [])],
      };
    }
    case "workflow": {
      const page = await requireWorkflow(user, z.uuid().parse(source.id));
      if (page.workspace_id !== wid) throw fail("Workflow muss im Arbeitsbereich liegen.");
      const role = await pageRole(user, page);
      if (role !== "editor" && role !== "owner") throw fail("Nur wer den Workflow bearbeiten darf, kann ihn veröffentlichen.", 403);
      const pub = publicWorkflowExport(await exportWorkflow(user, page.id), await workspacePeople(wid));
      const data = pub.data;
      const references = Object.keys(data.references).length;
      const graph = parseGraph(data.graph);
      return {
        kind: "workflow",
        title: data.title || page.title,
        category: "other",
        path,
        entries: [
          [path, Buffer.from(JSON.stringify(data, null, 2))],
          [WORKFLOW_META_PATH, workflowMetaBytes(workflowMeta(graph, referenceGaps(data, graph)))],
        ],
        notes: [
          { code: "secrets-never" },
          ...(references ? [{ code: "references-cleared" as const, count: references }] : []),
          ...(pub.cleared ? [{ code: "people-cleared" as const, count: pub.cleared }] : []),
        ],
      };
    }
    case "whiteboard": {
      const board = await exportBoardTemplate(user, wid, source.id);
      // Texts of notes and shapes: no ids, addresses or mentions of members.
      const cleaner = peopleCleaner(await workspacePeople(wid));
      const items = cleaner.walk(board.items);
      const data = { format: BOARD_TEMPLATE_FORMAT, version: 1, name: board.name, items };
      return {
        kind: "whiteboard",
        title: board.name,
        category: "other",
        path,
        entries: [[path, Buffer.from(JSON.stringify(data))]],
        notes: [...(board.dropped ? [{ code: "images-dropped" as const, count: board.dropped }] : []), ...(cleaner.cleared() ? [{ code: "people-cleared" as const, count: cleaner.cleared() }] : [])],
      };
    }
    case "appearance": {
      await requireMember(user, wid, "owner");
      const look = await exportLook(wid);
      if (!look.theme) throw fail("Dieser Arbeitsbereich hat noch kein eigenes Erscheinungsbild.");
      const used = new Set(themeCustomFonts(look.theme));
      const fonts = look.fonts.filter((f) => used.has(f.id));
      const entries: [string, Buffer][] = [];
      const listed = fonts.map((f) => {
        const sniffed = sniffFont(f.data);
        const file = `payload/fonts/${f.id}.${fontExtension[sniffed?.format ?? "woff2"]}`;
        entries.push([file, f.data]);
        return { id: f.id, name: f.name, file };
      });
      // The marketplace takes a theme with accent, background and typefaces
      // only (its package check, a contract with flowplan-marketplace): the
      // mark's own colour (#591) stays in this workspace.
      const { logoColor: _logo, ...theme } = look.theme;
      if (!Object.keys(theme).length) throw fail("Dieser Arbeitsbereich hat noch kein eigenes Erscheinungsbild.");
      const data = { format: LOOK_FORMAT, version: 1, theme, fonts: listed };
      return {
        kind: "appearance",
        title: "",
        category: "other",
        path,
        entries: [[path, Buffer.from(JSON.stringify(data, null, 2))], ...entries],
        notes: fonts.length ? [{ code: "fonts", count: fonts.length }] : [],
      };
    }
    case "theme": {
      // Who may change the theme may publish it (one's own, a workspace's:
      // its owners, the instance's: administrators); never a built-in one.
      const entry = await readTheme(user, z.string().max(64).parse(source.id), wid);
      const role = await requireMember(user, wid);
      const may = entry.scope === "user" ? entry.ownerId === user.id : entry.scope === "workspace" ? role === "owner" : entry.scope === "instance" ? !!user.isAdmin : false;
      if (!may) throw fail("Nur wer das Theme bearbeiten darf, kann es veröffentlichen.", 403);
      const theme = entry.theme!;
      const portable = portableTheme(theme);
      const dropped = Object.keys(theme.tokens.fonts ?? {}).length - Object.keys(portable.tokens.fonts ?? {}).length;
      return {
        kind: "theme",
        title: themeName(theme, "en"),
        category: "other",
        path: "payload/theme.json",
        entries: [["payload/theme.json", Buffer.from(serializeTheme(portable))]],
        notes: dropped ? [{ code: "theme-fonts", count: dropped }] : [],
      };
    }
    case "flowlet": {
      // Whoever manages it (modules/marketplace/flowlet-marketplace.ts); its whole source goes public.
      const flowlet = await flowletForPackage(user, wid, source.id);
      return {
        kind: "flowlet",
        title: flowlet.name,
        category: "other",
        path,
        entries: [[path, flowlet.zip]],
        notes: [{ code: "flowlet-source", count: flowlet.files }],
      };
    }
    case "link-rules": {
      await requireMember(user, wid, "owner");
      const rules = await workspaceLinkRules(wid);
      if (!rules.length) throw fail("Dieser Arbeitsbereich hat noch keine automatischen Links.");
      const data = { format: LINK_RULES_FORMAT, version: 1, rules: rules.map(({ name, pattern, template, enabled }) => ({ name, pattern, template, enabled })) };
      return { kind: "link-rules", title: "", category: "other", path, entries: [[path, Buffer.from(JSON.stringify(data, null, 2))]], notes: [] };
    }
  }
}

// The members of a workspace (guests too): what a package leaves out.
async function workspacePeople(workspaceId: string): Promise<People> {
  const members = await orm
    .select({ id: usersTable.id, email: usersTable.email })
    .from(membersTable)
    .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
    .where(eq(membersTable.workspace_id, workspaceId));
  return { ids: new Set(members.map((m) => m.id.toLowerCase())), emails: new Set(members.map((m) => (m.email || "").toLowerCase()).filter(Boolean)) };
}

// A page template (document, notebook, database) for the marketplace: its
// content without what is about the workspace's people
// (modules/marketplace/marketplace-public-template.ts), and for a flashcard deck the
// preview's study-meta.json (no learning states – they never are in a
// template).
async function publicTemplateZip(zip: Buffer, workspaceId: string) {
  const inner = await readZip(zip, { foreign: true, maxEntries: 202 });
  const manifest: Pick<PageTemplate, "payload" | "kind"> & { files?: unknown } = JSON.parse(inner.get("template.json")!.toString("utf8"));
  const stripped = publicTemplateContent(JSON.parse(manifest.payload), await workspacePeople(workspaceId));
  const next = { ...manifest, payload: JSON.stringify(stripped.content) };
  inner.set("template.json", Buffer.from(JSON.stringify(next)));
  const meta = templateStudyMeta(next);
  const zipBytes = await writeZip(inner);
  const study: Payload["entries"] = meta ? [[STUDY_META_PATH, studyMetaBytes(meta)]] : [];
  return { zip: zipBytes, cleared: stripped.cleared, study };
}

// A workflow export without what identifies this instance or its people:
// no source (instance address, workspace), no names of people; ids stay so
// an import can match by title where one is left.
export function publicWorkflow(data: WorkflowExport): WorkflowExport {
  const references = Object.fromEntries(
    Object.entries(data.references).map(([id, ref]) => [id, ref.kind === "person" || ref.kind === "address" ? { ...ref, title: "" } : ref]),
  );
  const { source: _source, ...rest } = data;
  return { ...rest, references };
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// A workflow as it is published: publicWorkflow, and no id or address of a
// member either. A person it names (a recipient, an approver …) keeps its
// place under a new random id – still a person reference without a name,
// so the import asks for someone or clears it, as for a person of another
// instance; addresses and mentions of members in texts go
// (modules/marketplace/marketplace-public-template.ts). `cleared` counts the latter.
type PublishedWorkflow = { data: WorkflowExport; cleared: number };
export function publicWorkflowExport(data: WorkflowExport, people: People): PublishedWorkflow {
  const base = publicWorkflow(data);
  const renamed = new Map<string, string>();
  for (const [id, ref] of Object.entries(base.references)) if (ref.kind === "person" || people.ids.has(id.toLowerCase())) renamed.set(id.toLowerCase(), randomUUID());
  const rename = (s: string) => s.replace(UUID, (m) => renamed.get(m.toLowerCase()) ?? m);
  const cleaner = peopleCleaner(people);
  const graph = cleaner.walk(JSON.parse(rename(JSON.stringify(base.graph ?? null))));
  const references = Object.fromEntries(Object.entries(base.references).map(([id, ref]) => [renamed.get(id.toLowerCase()) ?? id, ref.kind === "person" ? { ...ref, title: "" } : cleaner.walk(ref)]));
  return { data: { ...base, ...(isConfigText(base.title) && { title: cleaner.clean(base.title) }), graph, references }, cleared: cleaner.cleared() };
}

// A theme or a Flowlet needs an instance that knows the kind.
const minVersionOf = (kind: PayloadKind) => (kind === "theme" ? packageMinVersion(undefined, THEME_SINCE) : kind === "flowlet" ? packageMinVersion(undefined, FLOWLET_SINCE) : packageMinVersion());

export async function packageDraft(user: Identity, source: PackageSource) {
  const payload = await payloadFor(user, source);
  return {
    kind: payload.kind,
    title: payload.title,
    category: payload.category,
    minVersion: minVersionOf(payload.kind),
    notes: payload.notes,
    bytes: payload.entries.reduce((n, [, b]) => n + b.length, 0),
  };
}

export async function buildPackage(user: Identity, source: PackageSource, rawMeta: Parameters<typeof packageMetaSchema.parse>[0], previewBytes: Buffer[] = []) {
  const meta = packageMetaSchema.parse(rawMeta);
  if (!meta.titles.en) throw fail("Bitte einen englischen Titel angeben.");
  if (!meta.summary.de && !meta.summary.en) throw fail("Bitte eine Kurzbeschreibung angeben.");
  const title = packageTitle(meta.language, meta.titles);
  const previews = checkPreviews(previewBytes);
  const payload = await payloadFor(user, source);
  const drop = (o: { de?: string; en?: string } | undefined) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v?.trim()));
  const description = drop(meta.description);
  const manifest = {
    format: MARKETPLACE_FORMAT,
    kind: payload.kind,
    // For readers that only know `title` (older marketplaces and Flowplans).
    title,
    titles: drop(meta.titles),
    summary: drop(meta.summary),
    ...(Object.keys(description).length > 0 && { description }),
    category: meta.category,
    tags: [...new Set(meta.tags)],
    minVersion: minVersionOf(payload.kind),
    language: meta.language,
    payload: payload.path,
  };
  const json = Buffer.from(JSON.stringify(manifest, null, 2));
  if (json.length > PACKAGE_LIMITS.manifestBytes) throw fail("Die Beschreibung ist zu lang.", 413);
  const entries = new Map<string, Buffer>([["template.json", json], ...payload.entries]);
  previews.forEach((p, i) => entries.set(`preview/${i + 1}.${imageExtension(p.type)}`, p.bytes));
  const bytes = await writeZip(entries);
  if (bytes.length > PACKAGE_LIMITS.packageBytes) throw fail("Das Paket wäre größer als 25 MB.", 413);
  await audit(user.id, "marketplace.package", source.workspaceId, `${payload.kind}${source.id ? ` ${source.id}` : ""}`);
  return { name: packageFileName(title), bytes, kind: payload.kind };
}

// ---- Reading (marketplace or file → instance) ----

export type LookFont = { id: string; name: string; data: Buffer };
export type ParsedPayload =
  | { kind: "document" | "database"; zip: Buffer; name: string; files: number; fields?: number; views?: number; rows?: number; cards?: number }
  | { kind: "workflow"; data: WorkflowExport; gaps: { id: string; kind: string; label: string; optional?: boolean }[]; gapNodes?: string[] }
  | { kind: "whiteboard"; name: string; items: unknown[]; dropped: number }
  | { kind: "appearance"; theme: z.infer<typeof workspaceThemeSchema>; fonts: LookFont[] }
  | { kind: "link-rules"; rules: z.infer<typeof autoLinkRuleSchema>[]; invalid: number }
  | { kind: "theme"; theme: ThemeFile }
  | { kind: "flowlet"; zip: Buffer; bundle: Bundle };
export type ParsedPackage = { manifest: PackageManifest; payload: ParsedPayload; previews: { type: ImageType; bytes: Buffer }[]; size: number };

const parseJson = (bytes: Buffer | undefined): z.JSONType => {
  if (!bytes) throw fail("Ein Teil der Vorlage fehlt im Paket.");
  if (bytes.length > PACKAGE_LIMITS.jsonBytes) throw fail("Ein Teil der Vorlage ist zu groß.", 413);
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    throw fail("Ein Teil der Vorlage ist kein gültiges JSON.");
  }
};
function safeName(name: string) {
  if (name.startsWith("/") || name.includes("\\") || name.split("/").some((s) => s === ".." || s === ".")) return false;
  for (const char of name) if (char.charCodeAt(0) < 32) return false;
  return true;
}

export async function readPackage(input: Buffer): Promise<ParsedPackage> {
  if (input.length > PACKAGE_LIMITS.packageBytes) throw fail("Das Paket ist größer als 25 MB.", 413);
  const budget = { left: PACKAGE_LIMITS.unpacked };
  const entries = await readZip(input, { foreign: true, maxEntries: PACKAGE_LIMITS.entries, budget });
  for (const name of entries.keys()) if (!safeName(name)) throw fail("Unzulässiger Dateipfad im Paket.");
  const raw = entries.get("template.json");
  if (!raw) throw fail("Keine Marketplace-Vorlage (template.json fehlt).");
  if (raw.length > PACKAGE_LIMITS.manifestBytes) throw fail("template.json ist größer als 64 KB.", 413);
  const envelope = parseJson(raw);
  const parsed = packageManifestSchema.safeParse(envelope);
  if (!parsed.success) {
    const format = z.util.isObject(envelope) ? envelope.format : undefined;
    throw fail(format === MARKETPLACE_FORMAT ? "Die Beschreibung der Vorlage (template.json) ist ungültig." : "Keine Marketplace-Vorlage (flowplan-marketplace-1).");
  }
  const manifest = parsed.data;
  if (!manifest.summary.de?.trim() && !manifest.summary.en?.trim()) throw fail("Die Vorlage hat keine Kurzbeschreibung.");
  const payloadBytes = entries.get(manifest.payload);
  if (!payloadBytes) throw fail("Der Inhalt der Vorlage fehlt im Paket.");
  const previews: ParsedPackage["previews"] = [];
  for (let n = 1; n <= PACKAGE_LIMITS.previews; n++) {
    const name = [...entries.keys()].find((k) => new RegExp(`^preview/${n}\\.(png|webp|jpe?g)$`, "i").test(k));
    if (!name) continue;
    const bytes = entries.get(name)!;
    const type = sniffImage(bytes);
    if (bytes.length > PACKAGE_LIMITS.previewBytes || !type) continue;
    previews.push({ type, bytes });
  }
  const payload = await parsePayload(manifest, payloadBytes, entries, budget);
  return { manifest, payload, previews, size: input.length };
}

async function parsePayload(manifest: PackageManifest, bytes: Buffer, entries: Map<string, Buffer>, budget: { left: number }): Promise<ParsedPayload> {
  switch (manifest.kind) {
    case "document":
    case "database": {
      const inner = await readZip(bytes, { foreign: true, maxEntries: 202, budget });
      for (const name of inner.keys()) if (!safeName(name)) throw fail("Unzulässiger Dateipfad in der Vorlage.");
      const t = parseJson(inner.get("template.json"));
      if (!z.util.isObject(t) || t.format !== TEMPLATE_FORMAT) throw fail("Der Inhalt ist keine Flowplan-Vorlage (flowplan-template-1).");
      if (t.kind !== manifest.kind) throw fail("Die Art der Vorlage passt nicht zum Paket.");
      if (!isConfigText(t.name) || !t.name.trim() || !isConfigText(t.payload)) throw fail("Keine gültige Flowplan-Vorlage.");
      let content: { database?: { fields?: unknown[]; views?: unknown[] }; rows?: unknown[]; html?: unknown } | null = null;
      try {
        content = JSON.parse(t.payload);
      } catch {}
      if (!z.util.isObject(content) && !Array.isArray(content)) throw fail("Vorlageninhalt ist beschädigt.");
      if (manifest.kind === "document" && !isConfigText(content.html)) throw fail("Vorlageninhalt ist ungültig.");
      if (manifest.kind === "database" && (!Array.isArray(content.database?.fields) || !Array.isArray(content.database?.views))) throw fail("Vorlageninhalt ist ungültig.");
      // A flashcard deck: its cards, all new for whoever takes it over.
      const deck = manifest.kind === "database" ? templateStudyMeta(t) : null;
      return {
        kind: manifest.kind,
        zip: bytes,
        name: t.name.trim().slice(0, 200),
        files: Array.isArray(t.files) ? t.files.length : 0,
        ...(manifest.kind === "database" && { fields: content.database!.fields!.length, views: content.database!.views!.length, rows: Array.isArray(content.rows) ? content.rows.length : 0 }),
        ...(!!deck && { cards: deck.cards }),
      };
    }
    case "workflow": {
      if (bytes.length > PACKAGE_LIMITS.workflowBytes) throw fail("Der Workflow ist größer als 2 MB.", 413);
      const raw = parseJson(bytes);
      const data = publicWorkflow(parseExport(raw));
      // Gaps of a gallery workflow ("$ask:<gap>", modules/workflows/templates.ts):
      // cleared like an unmatched reference, listed for the person to fill in.
      const gaps = z
        .array(z.object({ id: z.string().max(40), kind: z.string().max(20), label: z.string().max(200), optional: z.boolean().optional() }))
        .max(50)
        .catch([])
        .parse(z.util.isObject(raw) ? raw.gaps ?? [] : []);
      const graph = parseGraph(data.graph);
      const open = new Set<string>();
      for (const m of JSON.stringify(graph.nodes).matchAll(/\$ask:([a-z0-9_]{1,40})/gi)) open.add(m[1]);
      // The steps the person completes on import (their settings may be
      // incomplete until then, modules/marketplace/marketplace-check.ts).
      const gapNodes = graph.nodes.filter((n) => /\$ask:[a-z0-9_]{1,40}/i.test(JSON.stringify(n))).map((n) => n.id);
      return { kind: "workflow", data: open.size ? { ...data, graph: clearTokens(graph) } : data, gaps: [...open].map((id) => gaps.find((g) => g.id === id) ?? { id, kind: "", label: id }), gapNodes };
    }
    case "whiteboard": {
      const data = parseJson(bytes);
      const board = z.util.isObject(data) ? data : null;
      const items = Array.isArray(data) ? data : Array.isArray(board?.items) ? board.items : null;
      if (!items) throw fail("Die Whiteboard-Vorlage hat keine Elemente.");
      if (board?.format !== undefined && board.format !== BOARD_TEMPLATE_FORMAT) throw fail("Keine Whiteboard-Vorlage (flowplan.whiteboard-template).");
      const clean = portableTemplateItems(cleanTemplateItems(items));
      if (!clean.items.length) throw fail("Die Whiteboard-Vorlage ist leer.");
      const name = board && isConfigText(board.name) && board.name.trim() ? board.name.trim().slice(0, 200) : manifest.title;
      return { kind: "whiteboard", name, items: clean.items, dropped: items.length - clean.items.length };
    }
    case "appearance": {
      const data = parseJson(bytes);
      if (!z.util.isObject(data)) throw fail("Das Erscheinungsbild ist ungültig.");
      const themeRaw = "theme" in data ? data.theme : data;
      const theme = workspaceThemeSchema.safeParse(themeRaw);
      if (!theme.success) throw fail("Das Erscheinungsbild ist ungültig.");
      // Faces: listed {id, name, file} or, without a list, every font file
      // under payload/ (its name without the extension is its id).
      const listed = Array.isArray(data.fonts)
        ? z.array(z.object({ id: z.string().regex(/^[\w-]{1,64}$/), name: z.string().max(200).default(""), file: z.string().max(200) })).max(FONT_LIMITS.perWorkspace).safeParse(data.fonts)
        : null;
      if (listed && !listed.success) throw fail("Die Schriftenliste ist ungültig.");
      const candidates = listed
        ? listed.data
        : [...entries.keys()]
            .filter((n) => n.startsWith("payload/") && /\.(woff2?|ttf|otf)$/i.test(n))
            .slice(0, FONT_LIMITS.perWorkspace)
            .map((file) => ({ id: file.replace(/^.*\//, "").replace(/\.[^.]+$/, ""), name: file.replace(/^.*\//, "").replace(/\.[^.]+$/, ""), file }));
      const fonts: LookFont[] = [];
      for (const f of candidates) {
        const data = f.file.startsWith("payload/") ? entries.get(f.file) : undefined;
        if (!data) throw fail("Eine Schrift fehlt im Paket.");
        if (data.length > FONT_LIMITS.bytes) throw fail("Eine Schrift ist größer als 5 MB.", 413);
        if (!sniffFont(data)) throw fail("Eine Schriftdatei ist keine Schrift.");
        fonts.push({ id: f.id, name: f.name || f.id, data });
      }
      return { kind: "appearance", theme: theme.data, fonts };
    }
    case "link-rules": {
      const data = parseJson(bytes);
      const list = Array.isArray(data) ? data : z.util.isObject(data) && Array.isArray(data.rules) ? data.rules : null;
      if (!list || !list.length) throw fail("Das Paket enthält keine Linkregeln.");
      if (list.length > AUTO_LINK_LIMITS.rules) throw fail("Höchstens 50 Linkregeln.");
      const rules: z.infer<typeof autoLinkRuleSchema>[] = [];
      let invalid = 0;
      for (const entry of list) {
        const rule = autoLinkRuleSchema.safeParse(entry);
        if (!rule.success || ruleProblems(rule.data).length) invalid++;
        else rules.push(rule.data);
      }
      if (!rules.length) throw fail("Keine der Linkregeln ist gültig.");
      return { kind: "link-rules", rules, invalid };
    }
    case "flowlet":
      // The same checks as an upload; the signature is the install's (an
      // unsigned submission can still be read, for the review).
      return { kind: "flowlet", zip: bytes, bundle: await readBundle(bytes) };
    case "theme": {
      // The same strict check as a file import (modules/appearance/ui-theme.ts): known
      // keys, colours, fonts from the list, ranges, 16 KB, readable text.
      try {
        const theme = validateTheme(bytes.toString("utf8"));
        if (theme.format !== THEME_FORMAT) throw fail("Das Theme ist ungültig.");
        return { kind: "theme", theme };
      } catch (e) {
        if (e instanceof ThemeError) throw fail(e.code === "contrast" ? "Der Text des Themes wäre nicht gut lesbar." : e.code === "too-large" ? "Das Theme ist größer als 16 KB." : "Das Theme ist ungültig.", e.code === "too-large" ? 413 : 400);
        throw e;
      }
    }
  }
}

// "$ask:<gap>" tokens out of a graph: a string that is only a token (or
// "field:<token>") becomes empty, list entries and `values` keys with one go.
const ASK = /\$ask:[a-z0-9_]{1,40}/gi;
export function clearTokens(graph: WorkflowGraph): WorkflowGraph {
  const clean = (s: string) => {
    const out = s.replace(ASK, "");
    return out === "field:" ? "" : out;
  };
  type Config = WorkflowNode["config"];
  function walk(v: Config): Config;
  function walk(v: Config[string]): Config[string];
  function walk(v: Config[string]): Config[string] {
    if (isConfigText(v)) return clean(v);
    if (Array.isArray(v)) return v.map(walk).filter((x) => x !== "" || !v.some(isConfigText));
    if (z.util.isObject(v))
      return Object.fromEntries(
        Object.entries(v)
          .map(([k, x]) => [clean(k), walk(x)] as const)
          .filter(([k]) => k !== ""),
      );
    return v;
  }
  return { ...graph, nodes: graph.nodes.map((n) => ({ ...n, config: walk(n.config) })) };
}

// ---- The preview dialog ----

export function workflowSummary(data: WorkflowExport) {
  const graph = parseGraph(data.graph);
  const hosts = new Set<string>();
  for (const n of graph.nodes) {
    const url = n.config.url;
    if (n.type === "http.request" && isConfigText(url)) {
      const host = fixedHost(url);
      if (host) hosts.add(host);
    }
  }
  const types = graph.nodes.map((n) => n.type);
  return {
    nodes: graph.nodes.map((n) => ({ type: n.type, label: n.label, name: nodeSpec(n.type)?.name ?? null })),
    hosts: [...hosts].sort(),
    ai: types.some((t) => t.startsWith("ai.")),
    email: types.some((t) => t === "notify.email" || t === "trigger.mail.received"),
    chat: types.includes("notify.chat"),
    webhook: types.includes("trigger.webhook"),
    references: Object.keys(data.references).length,
  };
}

export function packagePreview(pkg: ParsedPackage) {
  const m = pkg.manifest;
  const p = pkg.payload;
  const creates = (() => {
    switch (p.kind) {
      case "document":
      case "database":
        return { name: p.name, files: p.files, fields: p.fields, views: p.views, rows: p.rows, cards: p.cards };
      case "workflow":
        return { name: p.data.title || m.title, workflow: { ...workflowSummary(p.data), gaps: p.gaps.map((g) => g.label) } };
      case "whiteboard":
        return { name: p.name, items: p.items.length, dropped: p.dropped };
      case "appearance":
        return { accent: p.theme.accent ?? null, background: p.theme.background ?? null, fonts: p.fonts.map((f) => f.name) };
      case "link-rules":
        return { rules: p.rules.map((r) => ({ name: r.name || "", pattern: r.pattern, template: r.template })), invalid: p.invalid };
      case "flowlet":
        return { name: p.bundle.manifest.name, files: p.bundle.files.size };
      case "theme": {
        const s = switchesOf(p.theme.switches);
        return {
          name: themeName(p.theme, "en"),
          theme: { light: p.theme.tokens.colors.light, dark: p.theme.tokens.colors.dark, fonts: p.theme.tokens.fonts ?? {} },
          switches: SWITCH_IDS.filter((k) => s[k] !== SWITCH_DEFAULTS[k]),
        };
      }
    }
  })();
  return {
    kind: m.kind,
    title: m.title,
    summary: { de: m.summary.de || "", en: m.summary.en || "" },
    description: m.description ? { de: m.description.de || "", en: m.description.en || "" } : null,
    category: m.category,
    tags: m.tags,
    language: m.language,
    minVersion: m.minVersion,
    license: isConfigText(m.license) ? m.license : null,
    author: m.author?.name ? String(m.author.name).slice(0, 120) : null,
    url: isConfigText(m.marketplace?.url) && /^https:\/\//i.test(m.marketplace.url) ? m.marketplace.url : null,
    previews: pkg.previews.map((x) => `data:${imageMime(x.type)};base64,${x.bytes.toString("base64")}`),
    size: pkg.size,
    creates,
  };
}

// For the dialog of one person. A Flowlet also says who published it, what
// it asks for and what an install would do in each workspace; the author and
// the address in template.json are not signed and are left out for it.
export async function packagePreviewFor(user: Identity, pkg: ParsedPackage) {
  const preview = packagePreview(pkg);
  if (pkg.payload.kind !== "flowlet") return preview;
  const flowlet = await flowletPreview(user, pkg.manifest, pkg.payload.bundle);
  return { ...preview, author: flowlet.publisher, url: flowlet.url, flowlet };
}

// ---- Importing ----

export const importTargetSchema = z.object({
  workspaceId: z.uuid(),
  spaceId: z.uuid().nullish(),
  parentId: z.uuid().nullish(),
  private: z.boolean().default(false),
});
export type ImportTarget = z.infer<typeof importTargetSchema>;

// Through the kind's own import, which checks the permissions: templates
// and whiteboard templates editors, a workflow (a paused draft, never
// active) editors of the space, the look and link rules owners.
type ImportResult = { flowletId?: string; updated?: boolean; active?: boolean; themeId?: string; templateId?: string; pageId?: string; unresolved?: number; gaps?: number; imported?: boolean; droppedFonts?: number; added?: number; dropped?: number };
export async function importPackage(user: Identity, pkg: ParsedPackage, rawTarget: Parameters<typeof importTargetSchema.parse>[0]): Promise<ImportResult & { kind: MarketplaceKind }> {
  const target = importTargetSchema.parse(rawTarget);
  const wid = target.workspaceId;
  await requireMember(user, wid);
  // "Marketplace & Erweiterungen" switched off for this workspace (#836).
  await requireModuleIn("marketplace", wid);
  const p = pkg.payload;
  let result: ImportResult;
  switch (p.kind) {
    case "document":
    case "database": {
      const imported = await importTemplate(user, wid, p.zip, target.private ? "private" : "workspace", target.spaceId ?? null);
      result = { templateId: imported.id };
      break;
    }
    case "workflow": {
      await requireMember(user, wid, "editor");
      if (!target.spaceId) throw fail("Bitte einen Bereich wählen.");
      const command = registeredCommandRunner();
      const title = (p.data.title || pkg.manifest.title).trim().slice(0, 200) || "Workflow";
      const page = z.object({ id: z.string() }).parse(await command(user, { action: "page.create", workspaceId: wid, spaceId: target.spaceId, parentId: target.parentId ?? undefined, kind: "workflow", title }));
      const imported = z.object({ unresolved: z.array(z.unknown()) }).parse(await command(user, { action: "workflow.import", pageId: page.id, data: p.data }));
      result = { pageId: page.id, unresolved: imported.unresolved.length, gaps: p.gaps.length };
      break;
    }
    case "whiteboard": {
      const imported = await importBoardTemplate(user, wid, { name: p.name, items: p.items, private: target.private });
      result = { templateId: imported.id };
      break;
    }
    case "appearance": {
      await requireMember(user, wid, "owner");
      const look = await importLook(user, wid, { theme: p.theme, fonts: p.fonts }, { replace: true });
      result = { imported: look.imported, droppedFonts: look.droppedFonts };
      break;
    }
    case "link-rules": {
      await requireMember(user, wid, "owner");
      const imported = await importLinkRules(user, wid, p.rules);
      result = { added: imported.added, dropped: imported.dropped + p.invalid };
      break;
    }
    // Installed, not applied: "Nur für mich" as one's own theme, else as
    // the workspace's (owners); it is chosen under Settings → Themes.
    case "theme": {
      const saved = await saveTheme(user, { scope: target.private ? "user" : "workspace", workspaceId: wid, theme: p.theme });
      result = { themeId: saved.id };
      break;
    }
    // Only with the marketplace's signature; an update waits to be activated.
    case "flowlet": {
      const { flowletId, updated, active } = await installFlowlet(user, wid, pkg.manifest, p.zip);
      result = { flowletId, updated, active };
      break;
    }
  }
  await audit(user.id, "marketplace.import", wid, `${pkg.manifest.kind}: ${pkg.manifest.title}`.slice(0, 300));
  return { kind: pkg.manifest.kind, ...result };
}

// A marketplace package given to the plain template import
// (POST /api/templates/import, modules/templates/template-exchange.ts importTemplate):
// read and imported like the marketplace import does (marketplace switched
// on, the package's checks, the kind's own import, the audit entry). Only
// documents and databases – what that import creates; the other kinds go
// through "Vorlage aus Datei importieren" (#1097).
export async function importPackageAsTemplate(user: Identity, workspaceId: string, bytes: Buffer, visibility: "private" | "workspace", spaceId: string | null) {
  await requireMarketplace();
  const pkg = await readPackage(bytes);
  if (pkg.payload.kind !== "document" && pkg.payload.kind !== "database") throw fail(NOT_A_PAGE_TEMPLATE);
  const result = await importPackage(user, pkg, { workspaceId, spaceId, private: visibility === "private" });
  return { id: result.templateId! };
}
export const NOT_A_PAGE_TEMPLATE = "Diese Marketplace-Vorlage ist keine Seiten- oder Datenbankvorlage – übernimm sie mit „Vorlage aus Datei importieren“.";
// The plain template import hands a package to importPackageAsTemplate
// (modules/templates/template-exchange.ts, registerPackageImport).
registerPackageImport(importPackageAsTemplate);
