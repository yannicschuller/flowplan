import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { sanitizeFileName, stripLocation } from "@/modules/files/upload-safety";
import { resolve } from "node:path";
import { and, count, eq, gt, lt } from "drizzle-orm";
import { all, id, onTransactionRollback, transaction, audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { shareUploadsTable } from "./db-schema/share-uploads";
import { HttpError } from "@/modules/platform/http-error";
import { publicPage } from "./publication";
import { recordScope } from "./record-share";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { takeAnonymousBudget } from "@/modules/platform/anonymous-budget";
import { limitShareRequests } from "./shared-content";
import { publishUpload } from "@/modules/platform/storage";

export const MAX_GUEST_UPLOAD = 10 * 1024 * 1024;
// Guests may add pictures, PDFs and plain text; nothing that runs in a browser.
const allowed = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "text/plain": "txt",
};
function extensionFor(extensions: Readonly<Partial<Record<string, string>>>, mime: string) {
  return extensions[mime];
}
const signatures: [string, (b: Buffer) => boolean][] = [
  [
    "image/png",
    (b) => b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
  ],
  ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/gif", (b) => b.subarray(0, 4).toString("latin1") === "GIF8"],
  [
    "image/webp",
    (b) =>
      b.subarray(0, 4).toString("latin1") === "RIFF" &&
      b.subarray(8, 12).toString("latin1") === "WEBP",
  ],
  ["application/pdf", (b) => b.subarray(0, 5).toString("latin1") === "%PDF-"],
];
const DAY = 86400000;
// Files per link in ten minutes: enough for a guest who drops a folder of
// pictures, far from a script that fills the disk.
export const GUEST_UPLOADS_PER_10_MIN = 20;
async function limitGuestUploads(token: string, now = Date.now()) {
  const recent = Number(
    (
      await orm
        .select({ n: count() })
        .from(shareUploadsTable)
        .where(and(eq(shareUploadsTable.token, token), gt(shareUploadsTable.created_at, now - 10 * 60_000)))
    )[0]?.n || 0,
  );
  if (recent >= GUEST_UPLOADS_PER_10_MIN)
    throw new HttpError(429, "Zu viele Uploads in kurzer Zeit. Bitte in ein paar Minuten erneut versuchen.");
}

// Uploads through an editing link belong to the shared page. Until the guest
// saves content that references them, only this link can read them; unused
// uploads are removed after a day.
export async function guestUpload(token: string, pageId: string, file: File) {
  if (file.size > MAX_GUEST_UPLOAD)
    throw new HttpError(413, "Gäste können Dateien bis 10 MB hochladen.");
  if (!extensionFor(allowed, file.type))
    throw new HttpError(
      415,
      "Erlaubt sind Bilder (PNG, JPEG, GIF, WebP), PDF und Text.",
    );
  const raw = Buffer.from(await file.arrayBuffer());
  // Photos lose their location (EXIF GPS) before they are stored.
  const data = stripLocation(raw, file.type);
  const signature = signatures.find(([mime]) => mime === file.type)?.[1];
  if (signature && !signature(data))
    throw new HttpError(415, "Der Dateiinhalt passt nicht zum Dateityp.");
  if (file.type === "text/plain" && data.includes(0))
    throw new HttpError(415, "Keine Textdatei.");
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
  return await transaction(async () => {
    // A shared record (modules/publishing/record-share.ts): uploads belong to its database
    // and are readable through this link only until the record uses them.
    // Another page: one of its included sub-pages (#231, publicPage).
    const record = await recordScope(token);
    const own = !!record && record.page.id === pageId;
    if (own && record.row.access === "readonly")
      throw new HttpError(404, "Seite nicht veröffentlicht.");
    const { page, role } = own ? { page: record.page, role: record.role } : await publicPage(token, pageId);
    if (role !== "editor")
      throw new HttpError(403, "Dieser Link erlaubt keine Uploads.");
    // Whiteboards and notebooks: guests edit them without uploads (#280).
    if (page.kind === "whiteboard" || page.kind === "notebook")
      throw new HttpError(403, "Hochladen ist für Gäste nicht möglich.");
    if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
    await limitShareRequests(token);
    await limitGuestUploads(token);
    await purgeUnusedGuestUploads();
    await enforceQuota(page.workspace_id, data.length);
    // Independent of the workspace quota, which is unlimited by default.
    await takeAnonymousBudget(`share:${token}`, data.length);
    const fid = id(),
      path = resolve(dir, fid);
    mkdirSync(dir, { recursive: true });
    onTransactionRollback(() => {
      try {
        unlinkSync(path);
      } catch {}
    });
    writeFileSync(path, data, { flag: "wx" });
    await publishUpload(fid);
    const name = sanitizeFileName(file.name, `datei.${extensionFor(allowed, file.type)}`);
    await orm.insert(filesTable).values({ id: fid, page_id: page.id, name, mime: file.type, size: data.length, created_by: null });
    await orm.insert(shareUploadsTable).values({ file_id: fid, token, created_at: Date.now() });
    await audit("guest", "share.upload", page.id, name);
    return {
      url: `/api/share/${token}/files/${fid}`,
      name,
      mime: file.type,
    };
  });
}
// Guest uploads not referenced by any document or record after a day are
// deleted.
export async function purgeUnusedGuestUploads(now = Date.now()) {
  const stale = await orm
    .select({ id: filesTable.id, page_id: filesTable.page_id })
    .from(shareUploadsTable)
    .innerJoin(filesTable, eq(filesTable.id, shareUploadsTable.file_id))
    .where(lt(shareUploadsTable.created_at, now - DAY))
    .limit(50);
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
  for (const f of stale) {
    const needle = `%/api/files/${f.id}%`;
    // Raw: a UNION ALL of three LIKE searches.
    const used = (await all(
      `SELECT 1 FROM documents WHERE page_id=? AND html LIKE ?
       UNION ALL SELECT 1 FROM row_documents d JOIN rows r ON r.id=d.row_id WHERE r.page_id=? AND d.html LIKE ?
       UNION ALL SELECT 1 FROM rows WHERE page_id=? AND cells LIKE ?
       LIMIT 1`,
      f.page_id,
      needle,
      f.page_id,
      needle,
      // Files properties of records keep their uploads too.
      f.page_id,
      needle,
    )).length;
    if (used) await orm.delete(shareUploadsTable).where(eq(shareUploadsTable.file_id, f.id));
    else {
      await orm.delete(filesTable).where(eq(filesTable.id, f.id));
      try {
        unlinkSync(resolve(dir, f.id));
      } catch {}
    }
  }
}
