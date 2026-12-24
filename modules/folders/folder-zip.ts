// A folder with its subfolders, or files and subfolders chosen in it, as
// one ZIP (#1660): GET /api/pages/<id>/zip, and for a shared or published
// folder GET /api/share/<token>/folders/<id>/zip.
//
// What goes in is decided here, never by the ids that were sent: the
// folder, the subfolders the person may read (on a link: those the link
// shows), nothing behind a journal PIN or a protection that is not open,
// nothing from the trash – and of each file its current content only, never
// an earlier version. Subfolders that are left out for that are not
// mentioned; other pages below a folder (documents, databases) are no files
// and stay out, `?info=1` says how many, so the app can say so.
//
// The ZIP is written while it is sent (modules/folders/zip-stream.ts): no temporary
// copy, one file open at a time, read as fast as it is taken. Each file is
// looked up again when its turn comes: deleted or moved elsewhere
// meanwhile, it is left out and named in a short text at the end. The slot
// a download holds is freed when it ends, is cancelled or fails.
import { createReadStream } from "node:fs";
import { allow } from "@/modules/platform/action-limits";
import { HttpError } from "@/modules/platform/http-error";
import { clientAddress } from "@/modules/platform/client-address";
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { all, one, sql } from "@/modules/platform/db";
import { FILES_BULK_MAX } from "@/modules/shared/bulk-limits";
import { zipNames, zipSafeName } from "./folder-paths";
import { requireFolder } from "./folders";
import { registeredPublicTree } from "./public-tree";
import { lockedPageIds } from "@/modules/workspaces/page-locks";
import { pageRole, workspaceRoles } from "@/modules/workspaces/permissions";
import { openUpload } from "@/modules/platform/storage";
import { zipStream, type ZipStreamEntry } from "./zip-stream";
import type { Identity, Page } from "@/modules/shared/types";

export const ZIP_LIMITS = {
  files: 20_000,
  bytes: 50 * 1024 ** 3,
  folders: 5_000,
  depth: 64,
  // At the same time: per person, and per link and address.
  perPerson: 2,
  perVisitor: 1,
  perLink: 5,
};
export const ZIP_TOO_LARGE = "Das ist zu viel für einen Download: höchstens 20.000 Dateien und 50 GB auf einmal. Lade einzelne Unterordner herunter.";
export const ZIP_BUSY = "Es laufen schon Downloads von dir. Warte, bis einer fertig ist.";
export const ZIP_BUSY_LINK = "Gerade laden viele diesen Ordner herunter. Bitte versuche es gleich noch einmal.";
export const ZIP_EMPTY = "Hier gibt es keine Dateien zum Herunterladen.";
export const ZIP_SELECTION = "Höchstens 500 Dateien und Unterordner auf einmal.";

// The ids of a selection in the address (`?ids=`), files and subfolders of
// the folder. The first 13 characters of an id are enough, so that 500 fit
// into an address every proxy takes.
export function selectionIds(value: string | null): string[] | null {
  if (value === null) return null;
  const ids = [...new Set(value.toLowerCase().split(",").filter(Boolean))];
  if (ids.length > FILES_BULK_MAX) throw new HttpError(400, ZIP_SELECTION);
  if (!ids.length || ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}(?:-[0-9a-f-]{1,22})?$/.test(id))) throw new HttpError(400, "Ungültige Auswahl.");
  return ids;
}
const chosen = (ids: string[] | null) => (ids ? (id: string) => ids.some((i) => id.startsWith(i)) : () => true);

type PlannedFile = { id: string; pageId: string };
type Planned = { path: string; date: Date } & ({ folder: true } | { file: PlannedFile });
export type ZipPlan = { name: string; entries: Planned[]; files: number; bytes: number; folders: number; otherPages: number; lockedFolders: number; missing: { name: string; text: string } };
// Which pages below may go in; `locked`: the person sees it in the tree, but
// it lies behind a PIN or a protection that is not open.
type Visible = (page: Page) => Promise<"yes" | "no" | "locked">;

type FileRow = { id: string; page_id: string; name: string; size: number; created_at: string };
const when = (value: string | null | undefined) => {
  const at = Date.parse(value ? (/[TZ]/.test(value) ? value : `${value.replace(" ", "T")}Z`) : "");
  return new Date(Number.isNaN(at) ? Date.now() : at);
};

async function planZip(folder: Page, ids: string[] | null, visible: Visible): Promise<ZipPlan> {
  const picked = chosen(ids);
  const plan: ZipPlan = { name: "", entries: [], files: 0, bytes: 0, folders: 0, otherPages: 0, lockedFolders: 0, missing: { name: "", text: "" } };
  // In the reader's language, taken now: the ZIP itself is written later.
  plan.missing = {
    name: ct("Fehlende Dateien.txt", "Missing files.txt"),
    text: ct("Diese Dateien wurden während des Downloads gelöscht oder verschoben oder ließen sich nicht lesen:", "These files were deleted or moved during the download, or could not be read:"),
  };
  // Level by level, two queries each: the pages below and the files.
  type Dir = { page: Page; path: string; names: ReturnType<typeof zipNames> };
  let level: Dir[] = [{ page: folder, path: "", names: zipNames() }];
  const seen = new Set([folder.id]);
  const found: { dir: Dir; files: FileRow[] }[] = [];
  for (let depth = 0; level.length; depth++) {
    const top = depth === 0;
    const parents = JSON.stringify(level.map((d) => d.page.id));
    const files = await all<FileRow>(
      `SELECT id,page_id,name,size,created_at FROM files WHERE in_folder=1 AND deleted_at IS NULL AND page_id IN ${sql.jsonValues()} ORDER BY lower(name),id`,
      parents,
    );
    const byDir = new Map(level.map((dir): [string, { dir: Dir; files: FileRow[] }] => [dir.page.id, { dir, files: [] }]));
    for (const file of files) {
      if (top && !picked(file.id)) continue;
      byDir.get(file.page_id)!.files.push(file);
      plan.files++;
      plan.bytes += Number(file.size || 0);
    }
    if (plan.files > ZIP_LIMITS.files || plan.bytes > ZIP_LIMITS.bytes) throw new HttpError(413, ZIP_TOO_LARGE);
    found.push(...byDir.values());
    if (depth >= ZIP_LIMITS.depth) break;
    const pages = await all<Page>(
      `SELECT * FROM pages WHERE parent_id IN ${sql.jsonValues()} AND parent_row_id IS NULL AND deleted_at IS NULL AND archived_at IS NULL AND template_draft IS NULL AND COALESCE(synced,0)=0 ORDER BY position,id`,
      parents,
    );
    const next: Dir[] = [];
    for (const page of pages) {
      if ((top && !picked(page.id)) || seen.has(page.id)) continue;
      const seenBy = await visible(page);
      if (seenBy === "no") continue;
      if (seenBy === "locked") {
        if (page.kind === "folder") plan.lockedFolders++;
        continue;
      }
      if (page.kind !== "folder") {
        plan.otherPages++;
        continue;
      }
      seen.add(page.id);
      const { dir } = byDir.get(page.parent_id!)!;
      const name = dir.names(page.title, ct("Ordner", "Folder"));
      next.push({ page, path: dir.path ? `${dir.path}/${name}` : name, names: zipNames() });
      if (++plan.folders > ZIP_LIMITS.folders) throw new HttpError(413, ZIP_TOO_LARGE);
    }
    level = next;
  }
  // Each folder followed by its files.
  for (const { dir, files } of found) {
    if (dir.path) plan.entries.push({ path: dir.path, date: when(dir.page.updated_at), folder: true });
    for (const file of files) {
      const name = dir.names(file.name || "", ct("Datei", "File"));
      plan.entries.push({ path: dir.path ? `${dir.path}/${name}` : name, date: when(file.created_at), file: { id: file.id, pageId: file.page_id } });
    }
  }
  plan.name = `${zipSafeName(folder.title, ct("Ordner", "Folder"))}.zip`;
  return plan;
}

// The entries one after the other; each file is opened when its turn comes
// and closed when it is through, also when the download ends in between.
async function* entriesOf(plan: ZipPlan): AsyncGenerator<ZipStreamEntry> {
  const missing: string[] = [];
  for (const entry of plan.entries) {
    if ("folder" in entry) {
      yield { path: entry.path, date: entry.date, folder: true };
      continue;
    }
    // Its content now: replaced, deleted or moved since the start.
    const row = await one<{ page_id: string; content_key: string | null }>("SELECT page_id,content_key FROM files WHERE id=? AND in_folder=1 AND deleted_at IS NULL", entry.file.id);
    const opened =
      row && row.page_id === entry.file.pageId
        ? await openUpload(row.content_key ?? entry.file.id).catch((error) => {
            console.error("Folder ZIP: a file could not be read", { fileId: entry.file.id, error });
            return null;
          })
        : null;
    if (!opened) {
      missing.push(entry.path);
      continue;
    }
    const content = createReadStream("", { fd: opened.fd, highWaterMark: 256 * 1024 });
    try {
      yield { path: entry.path, date: entry.date, size: opened.size, content };
    } finally {
      content.destroy();
    }
  }
  if (!missing.length) return;
  const note = Buffer.from(
    `${plan.missing.text}\r\n\r\n${missing.join("\r\n")}\r\n`,
    "utf8",
  );
  const taken = new Set(plan.entries.filter((e) => !e.path.includes("/")).map((e) => e.path.toLowerCase()));
  let { name } = plan.missing;
  while (taken.has(name.toLowerCase())) name = `_${name}`;
  yield { path: name, date: new Date(), size: note.length, content: [note] };
}

// ---- One download at a time per slot ----

// Running downloads per key, in this process.
const holder: typeof globalThis & { flowplanZipSlots?: Map<string, number> } = globalThis;
const slots = () => (holder.flowplanZipSlots ??= new Map<string, number>());
export function takeZipSlots(wanted: [key: string, max: number, refusal: string][]): () => void {
  for (const [key, max, refusal] of wanted) if ((slots().get(key) ?? 0) >= max) throw new HttpError(429, refusal);
  for (const [key] of wanted) slots().set(key, (slots().get(key) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    for (const [key] of wanted) {
      const left = (slots().get(key) ?? 1) - 1;
      if (left > 0) slots().set(key, left);
      else slots().delete(key);
    }
  };
}

// A download nobody takes a piece of for this long is over.
const IDLE_MS = 30 * 60_000;

function zipResponse(req: Request, plan: ZipPlan, slotsWanted: Parameters<typeof takeZipSlots>[0]): Response {
  const headers = {
    "Content-Type": "application/zip",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(plan.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    // Not held back by a proxy in front (nginx).
    "X-Accel-Buffering": "no",
  };
  // Nothing is read for a HEAD, so nothing is held.
  if (req.method === "HEAD") return new Response(null, { headers });
  const free = takeZipSlots(slotsWanted);
  const source = zipStream(entriesOf(plan));
  let over = false;
  const end = async () => {
    if (over) return;
    over = true;
    clearTimeout(idle);
    free();
    req.signal?.removeEventListener("abort", stop);
    // Closes the file that is open.
    await source.return().catch((error) => console.error("Folder ZIP: the open file could not be closed", error));
  };
  const stop = () => {
    end().catch((error) => console.error("Folder ZIP: the download could not be ended", error));
  };
  const wait = () => {
    const timer = setTimeout(stop, IDLE_MS);
    timer.unref?.();
    return timer;
  };
  let idle = wait();
  if (req.signal?.aborted) stop();
  else req.signal?.addEventListener("abort", stop, { once: true });
  // Pulled: the next piece is read when the one before is on its way.
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        clearTimeout(idle);
        if (!over) idle = wait();
        try {
          const next = over ? { done: true as const, value: undefined } : await source.next();
          if (next.done) {
            await end();
            controller.close();
          } else controller.enqueue(next.value);
        } catch (error) {
          await end();
          // The download fails in the browser instead of ending short.
          controller.error(error);
        }
      },
      cancel: end,
    },
    { highWaterMark: 1 },
  );
  return new Response(body, { headers });
}

const infoOf = (plan: ZipPlan) => Response.json({ name: plan.name, files: plan.files, folders: plan.folders, bytes: plan.bytes, otherPages: plan.otherPages, lockedFolders: plan.lockedFolders }, { headers: { "Cache-Control": "no-store" } });

export async function folderZipPlan(user: Identity, pageId: string, ids: string[] | null): Promise<ZipPlan> {
  const folder = await requireFolder(user, pageId);
  // The roles of all pages at once (modules/workspaces/permissions.ts).
  await workspaceRoles(user, folder.workspace_id);
  const locked = await lockedPageIds(user, folder.workspace_id);
  const plan = await planZip(folder, ids, async (page) => (!(await pageRole(user, page)) ? "no" : locked.has(page.id) ? "locked" : "yes"));
  if (!plan.files && !plan.folders) throw new HttpError(404, ZIP_EMPTY);
  return plan;
}
export async function folderZip(req: Request, user: Identity, pageId: string): Promise<Response> {
  const query = new URL(req.url).searchParams;
  const plan = await folderZipPlan(user, pageId, selectionIds(query.get("ids")));
  const running: Parameters<typeof takeZipSlots>[0] = [[`user:${user.id}`, ZIP_LIMITS.perPerson, ZIP_BUSY]];
  // What the download would be, and whether it may start now.
  if (query.get("info") === "1") {
    takeZipSlots(running)();
    return infoOf(plan);
  }
  return zipResponse(req, plan, running);
}

// The same for a visitor: a refusal is read by a person who followed a link,
// not by the app, so it comes as a sentence instead of JSON.
export async function publicFolderZip(req: Request, token: string, pageId: string): Promise<Response> {
  try {
    return await sharedZip(req, token, pageId);
  } catch (error) {
    if (!(error instanceof HttpError) || !req.headers.get("accept")?.includes("text/html")) throw error;
    const { localizedMessage } = await import("@/modules/i18n/i18n-errors");
    return new Response(localizedMessage(error.message, contentLocale()), { status: error.status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  }
}
// On a share link or a publication: the pages the link shows, checked with
// its password and end date (modules/publishing/publication.ts publicTree).
async function sharedZip(req: Request, token: string, pageId: string): Promise<Response> {
  const { pages } = await registeredPublicTree()(token);
  const folder = pages.find((p) => p.id === pageId && p.kind === "folder");
  if (!folder) throw new HttpError(404, "Datei nicht veröffentlicht.");
  const address = clientAddress(req.headers);
  // Without an address (modules/platform/client-address.ts) only the link's own limit.
  if ((address && !allow(`zip:${token}:${address}`, 20, 10 * 60_000)) || !allow(`zip-link:${token}`, 200, 10 * 60_000)) throw new HttpError(429, ZIP_BUSY_LINK);
  const shown = new Set(pages.map((p) => p.id));
  const plan = await planZip(folder, selectionIds(new URL(req.url).searchParams.get("ids")), async (page) => (shown.has(page.id) ? "yes" : "no"));
  if (!plan.files && !plan.folders) throw new HttpError(404, ZIP_EMPTY);
  const running: Parameters<typeof takeZipSlots>[0] = [];
  if (address) running.push([`visitor:${token}:${address}`, ZIP_LIMITS.perVisitor, ZIP_BUSY]);
  running.push([`link:${token}`, ZIP_LIMITS.perLink, ZIP_BUSY_LINK]);
  return zipResponse(req, plan, running);
}
