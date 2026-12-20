// Own whiteboard templates: a board or a selection saved for the
// workspace (or only for oneself) and inserted from the template gallery
// on any board of the workspace. Page templates (modules/templates/page-templates.ts)
// replace a whole page and belong to page kinds; these are pieces of a
// board, inserted where the view is, so they have their own table
// (schema 71 in modules/platform/db.ts).
import { z } from "zod";
import { and, count, eq, or, sql } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { whiteboardTemplatesTable } from "./db-schema/whiteboard-templates";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, requireMember, requirePage } from "@/modules/workspaces/permissions";
import type { LinkPreview } from "./whiteboard-tables";
import { safeImageSource, whiteboardItemTypes, shapeKinds } from "./whiteboard-model";
import { boardEmbed, cropSchema, withValidExtras } from "./whiteboard-embeds";
import { BOARD_FONTS } from "./whiteboard-text-style";
import { cleanRackFields, type CableData, type DeviceData, type RackData } from "./whiteboard-rack";
import { textFitModes } from "./whiteboard-text-fit";
import { MIND_LAYOUTS } from "./whiteboard-mind-kind";
import type { Identity } from "@/modules/shared/types";

export const MAX_TEMPLATE_ITEMS = 1000;
const finite = z.number().finite().min(-1e7).max(1e7);
const end = z.object({ id: z.string().max(64).optional(), x: finite, y: finite, port: z.string().max(64).optional() });
// One element of a template, as the board stores it. Everything about
// people (votes, stamps, comments, authors) stays on the board.
export const templateDraftSchema = z
  .object({
    id: z.string().regex(/^[\w-]{1,64}$/),
    type: z.enum(whiteboardItemTypes).exclude(["comment"]),
    x: finite,
    y: finite,
    w: z.number().finite().min(0).max(1e6),
    h: z.number().finite().min(0).max(1e6),
    z: finite.optional(),
    rotation: finite.optional(),
    text: z.string().max(10000).optional(),
    fontSize: z.number().finite().min(1).max(500).optional(),
    align: z.enum(["left", "center", "right"]).optional(),
    bold: z.boolean().optional(),
    fill: z.string().max(40).optional(),
    stroke: z.string().max(40).optional(),
    strokeWidth: z.number().finite().min(0).max(100).optional(),
    textColor: z.string().max(40).optional(),
    shape: z.enum(shapeKinds).optional(),
    points: z.array(z.number().finite()).max(20000).optional(),
    pressures: z.array(z.number().finite()).max(10000).optional(),
    from: end.optional(),
    to: end.optional(),
    route: z.enum(["straight", "elbow", "curved"]).optional(),
    startArrow: z.boolean().optional(),
    endArrow: z.boolean().optional(),
    dashed: z.boolean().optional(),
    src: z.string().max(2000).optional(),
    pageId: z.string().max(64).optional(),
    rowId: z.string().max(64).optional(),
    // Cards drawn as a map pin (#1071).
    cardStyle: z.enum(["pin"]).optional().catch(undefined),
    emoji: z.string().max(200).optional(),
    cells: z.array(z.array(z.string().max(2000)).max(20)).max(50).optional(),
    header: z.boolean().optional(),
    // Tables and link cards (#455), checked by withValidExtras.
    headerCol: z.boolean().optional(),
    rowFills: z.array(z.string()).optional(),
    colFills: z.array(z.string()).optional(),
    links: z.custom<Record<string, LinkPreview>>().optional(),
    preview: z.custom<LinkPreview>().optional(),
    credit: z.string().max(500).optional(),
    groups: z.array(z.string()).optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    tags: z.array(z.string()).optional(),
    link: z.string().optional(),
    crop: cropSchema.optional().catch(undefined),
    slide: z.number().optional(),
    notes: z.string().optional(),
    presentHidden: z.boolean().optional(),
    url: z.string().max(2000).optional(),
    page: z.number().optional(),
    opacity: z.number().optional(),
    highlight: z.boolean().optional(),
    ownColors: z.array(z.string()).optional(),
    // Racks, devices and cables (#90), checked by cleanRackFields.
    rack: z.custom<RackData>().optional(),
    device: z.custom<DeviceData>().optional(),
    cable: z.custom<CableData>().optional(),
    rackId: z.string().max(64).optional(),
    u: z.number().optional(),
    // Text that fits its element (#1017), checked by withValidExtras.
    textFit: z.enum(textFitModes).optional().catch(undefined),
    fitSize: z.number().optional(),
    // The typeface of a text (#1084), checked by withValidExtras.
    font: z.enum(BOARD_FONTS).optional().catch(undefined),
    // Topics of mind maps (modules/whiteboards/whiteboard-mindmap.ts): the tree comes back
    // when the template is inserted (placeDrafts remaps the ids).
    mindMap: z.string().regex(/^[\w-]{1,64}$/).optional().catch(undefined),
    mindParent: z.string().regex(/^[\w-]{1,64}$/).optional().catch(undefined),
    mindOrder: finite.optional().catch(undefined),
    mindSide: z.enum(["left", "right"]).optional().catch(undefined),
    mindFolded: z.boolean().optional().catch(undefined),
    mindLayout: z.enum(MIND_LAYOUTS).optional().catch(undefined),
  })
  .strip();
export type TemplateDraft = z.infer<typeof templateDraftSchema>;

// Drafts as stored: valid, ordered by depth, pictures and embeds only from
// allowed sources, newer properties checked (modules/whiteboards/whiteboard-embeds.ts).
const templateItems = z.array(z.unknown()).max(MAX_TEMPLATE_ITEMS);
export function cleanTemplateItems(raw: Parameters<typeof templateItems.parse>[0]): TemplateDraft[] {
  const list = templateItems.parse(raw);
  const out: TemplateDraft[] = [];
  for (const entry of list) {
    const parsed = templateDraftSchema.safeParse(entry);
    if (!parsed.success) continue;
    const item = cleanRackFields(withValidExtras(parsed.data));
    if (item.type === "image" && !safeImageSource(item.src)) continue;
    // A sticky note's cover (#1084) only from where images may come.
    if (item.type === "sticky" && item.src !== undefined && !safeImageSource(item.src)) delete item.src;
    if (item.type === "embed" && !boardEmbed(item)) continue;
    out.push(item);
  }
  if (!out.length) throw new HttpError(400, "Die Vorlage ist leer.");
  return out.sort((a, b) => (a.z || 0) - (b.z || 0));
}

type Row = { id: string; workspace_id: string; name: string; items: string; created_by: string | null; visibility: string; created_at: number };
const templateCount = async (workspaceId: string) =>
  (await orm.select({ n: count() }).from(whiteboardTemplatesTable).where(eq(whiteboardTemplatesTable.workspace_id, workspaceId)))[0]?.n || 0;
const templateIn = async (templateId: string, workspaceId: string): Promise<Row | undefined> =>
  (
    await orm
      .select()
      .from(whiteboardTemplatesTable)
      .where(and(eq(whiteboardTemplatesTable.id, templateId), eq(whiteboardTemplatesTable.workspace_id, workspaceId)))
      .limit(1)
  )[0];
async function boardPage(user: Identity, pageId: string, write = false) {
  const page = await requirePage(user, z.uuid().parse(pageId), write);
  if (page.kind !== "whiteboard") throw new HttpError(400, "Kein Whiteboard.");
  return page;
}
export async function listBoardTemplates(user: Identity, pageId: string) {
  const page = await boardPage(user, pageId);
  const role = await requireMember(user, page.workspace_id);
  const guest = await isGuest(user, page.workspace_id);
  const names = new Map((await orm.select({ id: usersTable.id, name: usersTable.name }).from(usersTable)).map((u) => [u.id, u.name]));
  const t = whiteboardTemplatesTable;
  // Guests see only their own templates, members the workspace's too.
  const own = eq(t.created_by, user.id);
  return (
    await orm
      .select()
      .from(t)
      .where(and(eq(t.workspace_id, page.workspace_id), guest ? own : or(own, eq(t.visibility, "workspace"))))
      .orderBy(sql`lower(${t.name})`)
  ).map((row: Row) => ({
    id: row.id,
    name: row.name,
    private: row.visibility === "private",
    author: row.created_by ? names.get(row.created_by) || "" : "",
    items: (() => {
      try {
        return cleanTemplateItems(JSON.parse(row.items));
      } catch {
        return [];
      }
    })(),
    canDelete: row.created_by === user.id || role === "owner",
    // For publishing it (modules/editor-kit/ui/marketplace.tsx); guests never do.
    workspaceId: page.workspace_id,
    canPublish: !guest && role !== "viewer" && (row.created_by === user.id || role === "owner"),
  }));
}
type TemplateRequest = { action: "save" | "delete"; templateId?: unknown };
const saveInput = z.object({
  name: z.string().trim().min(1).max(200),
  items: z.array(z.unknown()).min(1).max(MAX_TEMPLATE_ITEMS),
  private: z.boolean().optional(),
});
export async function saveBoardTemplate(user: Identity, pageId: string, raw: z.input<typeof saveInput> | TemplateRequest) {
  const page = await boardPage(user, pageId, true);
  await requireMember(user, page.workspace_id, "editor");
  const input = saveInput.parse(raw);
  const items = cleanTemplateItems(input.items);
  const json = JSON.stringify(items);
  if (json.length > 4_000_000) throw new HttpError(413, "Vorlage zu groß.");
  if ((await templateCount(page.workspace_id)) >= 500)
    throw new HttpError(409, "Dieser Arbeitsbereich hat schon 500 Whiteboard-Vorlagen.");
  const templateId = id();
  await orm.insert(whiteboardTemplatesTable).values({
    id: templateId,
    workspace_id: page.workspace_id,
    name: input.name,
    items: json,
    created_by: user.id,
    visibility: input.private ? "private" : "workspace",
    created_at: Date.now(),
  });
  return { id: templateId };
}
// ---- Portable whiteboard templates (the marketplace, modules/marketplace/marketplace-package.ts) ----
//
//   {format: "flowplan.whiteboard-template", version: 1, name, items}
//
// Only what works on another instance: pictures uploaded here
// (/api/files/…, /api/share/…) and record cards are left out and
// counted, link cards and table previews keep their text without their
// pictures; links to pages of this workspace are removed from the rest.
export const BOARD_TEMPLATE_FORMAT = "flowplan.whiteboard-template";
export function portableTemplateItems(items: TemplateDraft[]) {
  let dropped = 0;
  const out: TemplateDraft[] = [];
  for (const item of items) {
    if (item.type === "image" && !/^https:\/\//i.test(item.src || "")) {
      dropped++;
      continue;
    }
    if (item.type === "card") {
      dropped++;
      continue;
    }
    const copy: TemplateDraft = { ...item };
    // A sticky note's cover from this workspace stays here (#1084).
    if (copy.type === "sticky" && copy.src && !/^https:\/\//i.test(copy.src)) delete copy.src;
    delete copy.pageId;
    delete copy.rowId;
    // Pictures of link cards and table previews are files here (#455).
    const textOnly = ({ image: _image, icon: _icon, ...rest }: LinkPreview): LinkPreview => rest;
    if (copy.preview) copy.preview = textOnly(copy.preview);
    if (copy.links) copy.links = Object.fromEntries(Object.entries(copy.links).map(([url, preview]) => [url, textOnly(preview)]));
    out.push(copy);
  }
  return { items: out, dropped };
}
// An own template of the workspace for publishing: its creator or an owner,
// never a guest.
export async function exportBoardTemplate(user: Identity, workspaceId: string, templateId: string | null | undefined) {
  const role = await requireMember(user, workspaceId, "editor");
  if (await isGuest(user, workspaceId)) throw new HttpError(403, "Gäste dürfen keine Vorlagen veröffentlichen.");
  const row = await templateIn(z.uuid().parse(templateId), workspaceId);
  if (!row) throw new HttpError(404, "Vorlage fehlt.");
  if (row.created_by !== user.id && role !== "owner")
    throw new HttpError(403, "Nur der Ersteller oder ein Besitzer darf die Vorlage verwalten.");
  const portable = portableTemplateItems(cleanTemplateItems(JSON.parse(row.items)));
  if (!portable.items.length) throw new HttpError(400, "Die Vorlage enthält nichts, was sich weitergeben lässt.");
  return { name: row.name, ...portable };
}
// A portable template as an own template of the workspace (editors).
export async function importBoardTemplate(user: Identity, workspaceId: string, input: { name: string; items: unknown; private?: boolean }) {
  await requireMember(user, workspaceId, "editor");
  const name = z.string().trim().min(1).max(200).parse(input.name);
  const items = portableTemplateItems(cleanTemplateItems(input.items)).items;
  if (!items.length) throw new HttpError(400, "Die Vorlage ist leer.");
  const json = JSON.stringify(items);
  if (json.length > 4_000_000) throw new HttpError(413, "Vorlage zu groß.");
  if ((await templateCount(workspaceId)) >= 500)
    throw new HttpError(409, "Dieser Arbeitsbereich hat schon 500 Whiteboard-Vorlagen.");
  const templateId = id();
  await orm.insert(whiteboardTemplatesTable).values({
    id: templateId,
    workspace_id: workspaceId,
    name: name,
    items: json,
    created_by: user.id,
    visibility: input.private ? "private" : "workspace",
    created_at: Date.now(),
  });
  return { id: templateId, items: items.length };
}
export async function deleteBoardTemplate(user: Identity, pageId: string, templateId: TemplateRequest["templateId"]) {
  const page = await boardPage(user, pageId);
  const role = await requireMember(user, page.workspace_id, "editor");
  const row = await templateIn(z.uuid().parse(templateId), page.workspace_id);
  if (!row) throw new HttpError(404, "Vorlage fehlt.");
  if (row.created_by !== user.id && role !== "owner")
    throw new HttpError(403, "Nur der Ersteller oder ein Besitzer darf die Vorlage verwalten.");
  await orm.delete(whiteboardTemplatesTable).where(eq(whiteboardTemplatesTable.id, row.id));
  return { ok: true };
}
