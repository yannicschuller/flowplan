// The still pictures of Flowlets (#1318, docs/specs/flowlets.md "Snapshots,
// templates"): what published pages, share links, exports and print show in
// place of a Flowlet's frame.
//
// A still picture shows what the person who took it could see, so it is
// kept out of the document: a row of flowlet_snapshots per block, written
// only by saveFlowletSnapshot – with edit rights on the page, the approved
// grant "snapshot" and a strict check of the tree (modules/document-model/flowlet-snapshot.ts).
// A document that carries one (a pasted attribute, a forged change to the
// shared state) changes nothing: the cleaning drops it and nobody reads it.
// Copies, templates and imports get new pages, and with them no picture.
import { z } from "zod";
import { all, audit, one, run } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { cleanHtml } from "@/modules/document-model/document-server";
import { isEncryptedPage, requirePlaintext } from "@/modules/auth/e2ee-server";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireRow } from "@/modules/record-access/require-row";
import { flowletGrants, flowletsOn, requireFlowlets } from "./flowlets";
import { flowletIdsIn, mapPluginBlocks, pluginBlocks, type PluginBlockMatch } from "@/modules/document-model/flowlet-copy";
import { parseFlowletSnapshot, readSnapshotImage, snapshotDocumentHtml, snapshotFigure, type FlowletSnapshot } from "@/modules/document-model/flowlet-snapshot";
import type { Identity, Page } from "@/modules/shared/types";

// Per page or record.
export const MAX_FLOWLET_SNAPSHOTS = 50;
const uuid = z.uuid();
const blockId = z.string().regex(/^[\w-]{1,64}$/);
const HOSTS = new Set<Page["kind"]>(["document", "journal"]);
const keyOf = (pageId: string, rowId: string | null | undefined, block: string) => `${pageId}/${rowId || ""}/${block}`;
type Stored = { block_id: string; plugin_id: string; block_type: string; snapshot: string; taken_at: number };

async function requireSnapshotHost(user: Identity, pageId: string, rowId: string | undefined, write: boolean) {
  if (rowId) {
    const { page } = await requireRow(user, pageId, rowId, write);
    await requirePlaintext(page);
    return page;
  }
  const page = await requirePage(user, pageId, write);
  if (!HOSTS.has(page.kind)) throw new HttpError(400, "Standbilder gibt es nur in Dokumenten.");
  await requireUnlocked(user, page);
  await requirePlaintext(page);
  if (write && page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  return page;
}
const documentHtml = async (pageId: string, rowId?: string | null) =>
  (await one<{ html: string }>(rowId ? "SELECT html FROM row_documents WHERE row_id=?" : "SELECT html FROM documents WHERE page_id=?", rowId || pageId))?.html || "";

const snapshotInput = z
  .object({ pluginId: uuid, version: z.string().max(64).optional(), pageId: uuid, rowId: uuid.optional(), blockId, blockType: z.string().max(40), snapshot: z.unknown() })
  .strict();
// POST /api/flowlets/snapshot: `snapshot` the tree the frame answered with,
// or null to remove the block's still picture (allowed without the grant).
export async function saveFlowletSnapshot(user: Identity, input: Parameters<typeof snapshotInput.parse>[0]) {
  const b = snapshotInput.parse(input);
  // Only in the app, where the notice says who will see it.
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  const page = await requireSnapshotHost(user, b.pageId, b.rowId, true);
  const key = keyOf(page.id, b.rowId, b.blockId);
  if (b.snapshot === null) {
    await run("DELETE FROM flowlet_snapshots WHERE id=?", key);
    await audit(user.id, "flowlet.snapshot.remove", b.pluginId, key);
    return { takenAt: null };
  }
  await requireFlowlets();
  const { grants, blocks } = await flowletGrants(b.pluginId, page.workspace_id, b.version);
  if (!blocks.includes(b.blockType)) throw new HttpError(404, "Flowlet nicht gefunden.");
  if (!grants) throw new HttpError(403, "Dieses Flowlet wartet auf die Freigabe seiner Berechtigungen.");
  if (!grants.includes("snapshot")) throw new HttpError(403, "Dieses Flowlet hat die Berechtigung snapshot nicht.");
  const snapshot = parseFlowletSnapshot(b.snapshot);
  if (!snapshot) throw new HttpError(400, "Das Standbild des Flowlets ist ungültig oder größer als 100 KB.");
  const others = await all<{ id: string; block_id: string }>("SELECT id,block_id FROM flowlet_snapshots WHERE page_id=? AND row_id IS NOT DISTINCT FROM ? AND id<>?", page.id, b.rowId ?? null, key);
  if (others.length >= MAX_FLOWLET_SNAPSHOTS) {
    // Those of blocks that are gone make room.
    const present = new Set(pluginBlocks(cleanHtml(await documentHtml(page.id, b.rowId))).map((x) => x.blockId));
    const gone = others.filter((o) => !present.has(o.block_id));
    for (const o of gone) await run("DELETE FROM flowlet_snapshots WHERE id=?", o.id);
    if (others.length - gone.length >= MAX_FLOWLET_SNAPSHOTS) throw new HttpError(409, "Höchstens 50 Standbilder je Seite.");
  }
  const now = Date.now();
  await run(
    "INSERT INTO flowlet_snapshots(id,page_id,row_id,block_id,plugin_id,block_type,snapshot,taken_by,taken_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET plugin_id=excluded.plugin_id,block_type=excluded.block_type,snapshot=excluded.snapshot,taken_by=excluded.taken_by,taken_at=excluded.taken_at",
    key,
    page.id,
    b.rowId ?? null,
    b.blockId,
    b.pluginId,
    b.blockType,
    JSON.stringify(snapshot),
    user.id,
    now,
  );
  await audit(user.id, "flowlet.snapshot", b.pluginId, key);
  return { takenAt: now };
}

// ---- Showing them ----

const words = () => ({ only: ct("Nur in K-Note", "Only in K-Note"), taken: (day: string) => ct(`Standbild vom ${day}`, `Still picture from ${day}`) });
type Host = { page: Pick<Page, "id" | "workspace_id" | "space_id">; rowId?: string | null };
// The document's Flowlets with their names, and the still pictures that may
// be shown: of this very block, its Flowlet of the page's workspace, switched
// on and not blocked.
async function shownSnapshots(html: string, { page, rowId }: Host) {
  const flowlets = await flowletIdsIn(html);
  const names = new Map<string, string>();
  const pictures = new Map<string, Stored>();
  if (flowlets.size && !(await isEncryptedPage(page)) && (await flowletsOn())) {
    const on = await all<{ id: string; manifest: string }>("SELECT id,manifest FROM plugins WHERE workspace_id=? AND kind='bundle' AND enabled=1 AND blocked=0", page.workspace_id);
    for (const row of on) if (flowlets.has(row.id)) names.set(row.id, manifestName(row.manifest));
    if (names.size)
      for (const s of await all<Stored>("SELECT block_id,plugin_id,block_type,snapshot,taken_at FROM flowlet_snapshots WHERE page_id=? AND row_id IS NOT DISTINCT FROM ?", page.id, rowId || null))
        if (names.has(s.plugin_id)) pictures.set(s.block_id, s);
  }
  const used = new Set<string>();
  const show = (block: PluginBlockMatch) => {
    const stored = block.blockId && !used.has(block.blockId) ? pictures.get(block.blockId) : undefined;
    // Checked again on the way out: rows of an older, laxer version.
    const snapshot = stored && stored.plugin_id === block.id && stored.block_type === block.type ? checked(stored.snapshot) : null;
    if (snapshot) used.add(block.blockId);
    return { name: block.label || names.get(block.id) || "Flowlet", snapshot, day: stored ? new Date(stored.taken_at).toISOString().slice(0, 10) : "", words: words() };
  };
  return { flowlets, show };
}
function manifestName(manifest: string) {
  try {
    return String(JSON.parse(manifest).name || "");
  } catch {
    return "";
  }
}
function checked(json: string): FlowletSnapshot | null {
  try {
    return parseFlowletSnapshot(JSON.parse(json));
  } catch {
    return null;
  }
}

// Published pages and share links: the last step of their pipeline (the
// figures carry pictures as data, which the document's cleaning drops).
export async function withFlowletFigures(html: string, host: Host) {
  if (!html.includes("data-plugin=")) return html;
  const { flowlets, show } = await shownSnapshots(html, host);
  if (!flowlets.size) return html;
  return mapPluginBlocks(html, (block) => (flowlets.has(block.id) ? snapshotFigure(show(block)) : block.html));
}

// Exports: each Flowlet's block as plain document HTML. `picture` takes a
// picture into the export and names its address there (null: its
// description instead).
export async function expandFlowletSnapshots(html: string, host: Host, picture: (bytes: Buffer, mime: string) => string | null) {
  if (!html.includes("data-plugin=")) return html;
  const clean = cleanHtml(html);
  const { flowlets, show } = await shownSnapshots(clean, host);
  if (!flowlets.size) return html;
  const image = (src: string) => {
    const read = readSnapshotImage(src);
    return read && picture(Buffer.from(read.bytes), read.mime);
  };
  return mapPluginBlocks(clean, (block) => (flowlets.has(block.id) ? snapshotDocumentHtml({ ...show(block), image, text: block.text === block.label ? "" : block.text }) : block.html));
}

// GET /api/flowlets/snapshots: the still pictures of a page the person may
// read – when each was taken, and its figure for printing in the browser.
export async function flowletSnapshots(user: Identity, input: { pageId: unknown; rowId?: unknown }) {
  const pageId = uuid.parse(input.pageId),
    rowId = input.rowId ? uuid.parse(input.rowId) : undefined;
  const page = await requireSnapshotHost(user, pageId, rowId, false);
  if (!(await flowletsOn())) return { snapshots: [] };
  const rows = await all<Stored & { manifest: string }>(
    "SELECT s.block_id,s.plugin_id,s.block_type,s.snapshot,s.taken_at,p.manifest FROM flowlet_snapshots s JOIN plugins p ON p.id=s.plugin_id WHERE s.page_id=? AND s.row_id IS NOT DISTINCT FROM ? AND p.workspace_id=? AND p.enabled=1 AND p.blocked=0",
    page.id,
    rowId ?? null,
    page.workspace_id,
  );
  return {
    snapshots: rows.flatMap((s) => {
      const snapshot = checked(s.snapshot);
      if (!snapshot) return [];
      return [
        {
          blockId: s.block_id,
          pluginId: s.plugin_id,
          blockType: s.block_type,
          takenAt: s.taken_at,
          html: snapshotFigure({ name: blockLabel(s.manifest, s.block_type), snapshot, day: new Date(s.taken_at).toISOString().slice(0, 10), words: words() }),
        },
      ];
    }),
  };
}
function blockLabel(manifest: string, type: string) {
  try {
    const parsed: { name?: string; blocks?: { type: string; label: string }[] } = JSON.parse(manifest);
    return String(parsed.blocks?.find((b) => b.type === type)?.label || parsed.name || "Flowlet");
  } catch {
    return "Flowlet";
  }
}
