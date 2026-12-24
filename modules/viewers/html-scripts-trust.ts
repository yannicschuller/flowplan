// "Bei dieser Datei immer zulassen" (#425): the HTML files whose scripts a
// person lets run whenever they open them, on all their devices – kept in
// users.html_scripts as JSON, only for that person. The viewer
// (modules/viewers/ui/html-viewer-dialog.tsx) starts with scripts running when the
// preview's HEAD request says so (X-Flowplan-Preview-Remembered, set by
// app/api/files/[id]/html/handler.ts); everyone else is still asked.
//
// An entry is the file's id and the SHA-256 of its content, computed here
// on the server: a file whose bytes changed asks again. Never for shared
// links and published pages (their preview route does not ask), and never
// while the instance switches scripts off (FLOWPLAN_HTML_PREVIEW_SCRIPTS=0).
// At most 500 files; allowing one more drops the oldest.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { z } from "zod";
import { eq, inArray } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { filesTable } from "@/modules/platform/db-schema/files";
import { HttpError } from "@/modules/platform/http-error";
import { readableFile, type StoredFile } from "@/modules/files/file-access";
import { uploadSource } from "@/modules/platform/storage";
import { htmlPreviewLimit, htmlPreviewScriptsAllowed, requireHtmlFile } from "./html-preview";
import { ct } from "@/modules/platform/content-locale";
import type { Identity } from "@/modules/shared/types";
import type { RememberedHtmlFile } from "@/modules/auth/my-security";

export const HTML_SCRIPTS_MAX = 500;
type HtmlScriptsInput = { fileId?: unknown; allow?: unknown };
type Entry = { id: string; hash: string; at: number };
const entrySchema = z.object({ id: z.uuid(), hash: z.string().regex(/^[0-9a-f]{64}$/), at: z.number() });

// Read leniently: whatever is not a valid entry is left out.
export function htmlScriptsEntries(raw: string | null | undefined): Entry[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item) => {
    const entry = entrySchema.safeParse(item);
    return entry.success ? [entry.data] : [];
  });
}
async function entriesOf(userId: string) {
  const [row] = await orm.select({ html_scripts: usersTable.html_scripts }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return htmlScriptsEntries(row?.html_scripts);
}
async function save(userId: string, entries: Entry[]) {
  await orm.update(usersTable).set({ html_scripts: entries.length ? JSON.stringify(entries.slice(-HTML_SCRIPTS_MAX)) : null }).where(eq(usersTable.id, userId));
}

// The content's hash, as stored on this server (null: the bytes are gone).
export async function htmlFileHash(fileId: string): Promise<string | null> {
  const path = await uploadSource(fileId);
  try {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest("hex");
  } catch {
    return null;
  }
}

// A file the preview would show with scripts: an HTML download within the
// preview's limit.
async function previewableHash(file: StoredFile & { size?: number | null }) {
  requireHtmlFile(file);
  if (Number(file.size ?? 0) > htmlPreviewLimit()) throw new HttpError(413, ct("Die Datei ist zu groß für die Vorschau.", "The file is too large for the preview."));
  const hash = await htmlFileHash(file.id);
  if (!hash) throw new HttpError(404, "Datei fehlt.");
  return hash;
}

// What allowing needs: scripts allowed on the instance, a file the person
// may read, an HTML file within the preview's limit – and its hash. Read
// from disk, so modules/api/api.ts calls it before the command's transaction.
export async function htmlScriptsHash(user: Identity, input: HtmlScriptsInput) {
  const fileId = z.uuid().parse(input.fileId);
  if (!htmlPreviewScriptsAllowed()) throw new HttpError(409, ct("Skripte in HTML-Vorschauen sind auf dieser Instanz abgeschaltet.", "Scripts in HTML previews are switched off on this instance."));
  // readableFile reads the whole row, the size included.
  return await previewableHash(await readableFile(user, fileId));
}

// profile.htmlScripts: { fileId, allow }. Allowing needs a file the person
// may read; forgetting always works (also for a file that is gone).
export async function setHtmlScripts(user: Identity, input: HtmlScriptsInput, hash?: string, now = Date.now()) {
  const fileId = z.uuid().parse(input.fileId);
  const allow = z.boolean().parse(input.allow);
  const entries = (await entriesOf(user.id)).filter((e) => e.id !== fileId);
  if (allow) {
    // Checked again in the transaction; the hash from before it.
    await readableFile(user, fileId);
    entries.push({ id: fileId, hash: hash ?? (await htmlScriptsHash(user, input)), at: now });
  }
  await save(user.id, entries);
  return { fileId, allow };
}

// profile.htmlScriptsClear: every remembered file forgotten.
export async function clearHtmlScripts(user: Identity) {
  await save(user.id, []);
  return { ok: true };
}

// Whether the viewer starts with scripts for this file: remembered by this
// person, with the content it had then, and scripts allowed on the instance.
export async function htmlScriptsRemembered(user: Identity, fileId: string) {
  if (!htmlPreviewScriptsAllowed()) return false;
  const entry = (await entriesOf(user.id)).find((e) => e.id === fileId);
  if (!entry) return false;
  return (await htmlFileHash(fileId)) === entry.hash;
}

// For Settings → Sicherheitscheck: the remembered files, newest first, with
// name and page for those the person can still read (the others without).
export async function htmlScriptsList(user: Identity): Promise<RememberedHtmlFile[]> {
  const entries = (await entriesOf(user.id)).slice().reverse();
  if (!entries.length) return [];
  const pages = new Map(
    (
      await orm
        .select({ id: pagesTable.id, title: pagesTable.title })
        .from(pagesTable)
        .innerJoin(filesTable, eq(filesTable.page_id, pagesTable.id))
        .where(inArray(filesTable.id, entries.map((e) => e.id)))
    ).map((p) => [p.id, p.title]),
  );
  const out: RememberedHtmlFile[] = [];
  for (const entry of entries) {
    try {
      const file = await readableFile(user, entry.id);
      const pageId = file.page_id ?? "";
      out.push({ fileId: entry.id, name: file.name, pageId, page: pages.get(pageId) ?? "", at: entry.at, available: true });
    } catch {
      out.push({ fileId: entry.id, name: "", pageId: "", page: "", at: entry.at, available: false });
    }
  }
  return out;
}
