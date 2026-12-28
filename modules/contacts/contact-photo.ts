// A contact's photo: a small JPEG or PNG stored as a file of the database
// and shown as the record's symbol (/api/files/<id>). The vCard import and
// the LDAP sync store it, the vCard export reads it.
import { isOneOf } from "@/modules/shared/is-one-of";
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { id, onTransactionRollback } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { publishUpload, uploadPath, uploadSource, uploadsDir } from "@/modules/platform/storage";
import { adminUserIds } from "@/modules/instance/admin-ids";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { enforceUserStorage } from "@/modules/admin/user-limits";
import type { VCardContact } from "./vcard";

const MAX_PHOTO = 256 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png"] as const;
type PhotoType = (typeof PHOTO_TYPES)[number];

// The type of photo bytes: JPEG or PNG within the limit, else "".
export function photoMime(bytes: Buffer): PhotoType | "" {
  if (!bytes.length || bytes.length > MAX_PHOTO) return "";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  return bytes.subarray(0, 4).toString("hex") === "89504e47" ? "image/png" : "";
}
// The file id of a record symbol that is an uploaded file.
export const photoFileId = (icon: string | null | undefined) => /^\/api\/files\/([\w-]+)$/.exec(icon || "")?.[1];

// The photo behind a record's symbol, when it is a small image of the database.
export async function rowPhoto(pageId: string, icon: string | null | undefined): Promise<VCardContact["photo"]> {
  const fid = photoFileId(icon);
  if (!fid) return null;
  const [file] = await orm
    .select({ mime: filesTable.mime, size: filesTable.size })
    .from(filesTable)
    .where(and(eq(filesTable.id, fid), eq(filesTable.page_id, pageId)))
    .limit(1);
  if (!file?.mime || !isOneOf(PHOTO_TYPES, file.mime) || (file.size ?? 0) > MAX_PHOTO) return null;
  const path = await uploadSource(fid);
  try {
    if (!existsSync(path) || statSync(path).size > MAX_PHOTO) return null;
    return { mime: file.mime, base64: readFileSync(path).toString("base64") };
  } catch (e) {
    console.error("Contact photo not readable", fid, e instanceof Error ? e.message : e);
    return null;
  }
}

// Stores a photo as a file of the database and makes it the record's
// symbol. False when the photo is no JPEG or PNG within the limit, or the
// workspace's quota or the storage of the person it is booked on is used up.
export async function storeContactPhoto(page: { id: string; workspace_id: string }, rowId: string, bytes: Buffer, author: string | null) {
  const mime = photoMime(bytes);
  if (!mime) return false;
  try {
    await enforceQuota(page.workspace_id, bytes.length);
    if (author) await enforceUserStorage({ id: author, isAdmin: (await adminUserIds()).includes(author) }, bytes.length);
  } catch (e) {
    if (e instanceof HttpError) return false;
    throw e;
  }
  const fid = id();
  mkdirSync(uploadsDir(), { recursive: true });
  writeFileSync(uploadPath(fid), bytes);
  onTransactionRollback(() => {
    try {
      unlinkSync(uploadPath(fid));
    } catch (e) {
      console.error("Contact photo not removed after a rollback", fid, e instanceof Error ? e.message : e);
    }
  });
  await publishUpload(fid);
  await orm.insert(filesTable).values({ id: fid, page_id: page.id, name: mime === "image/png" ? "foto.png" : "foto.jpg", mime, size: bytes.length, created_by: author });
  await orm.update(rowsTable).set({ icon: `/api/files/${fid}` }).where(eq(rowsTable.id, rowId));
  return true;
}
