// Who may read an uploaded file (GET /api/files/<id>): whoever may read its
// page, with a journal behind a PIN unlocked, unless only a record hidden
// from them uses it – or whoever may read another page that shows it from
// the media library (#947, modules/files/file-links.ts). The download and the HTML
// preview (#398) both ask here.
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { fileContainers, hiddenFileIds } from "./file-containers";
import { readableThroughLink, type LinkedFile } from "./file-link-access";
import type { Identity } from "@/modules/shared/types";

export type StoredFile = { id: string; page_id: string | null; name: string; mime: string; content_key?: string | null };


export async function readableFile(user: Identity, fileId: string): Promise<LinkedFile> {
  // Every column, as the chat check reads chat_channel_id, created_by and deleted_at.
  const [row] = await orm.select().from(filesTable).where(eq(filesTable.id, fileId)).limit(1);
  if (!row) throw new HttpError(404, "Datei fehlt.");
  const file = { ...row, name: row.name ?? fileId, mime: row.mime ?? "application/octet-stream", size: row.size ?? 0 };
  // Uploaded into a chat conversation (#951, modules/chat/chat-files.ts): no page,
  // only the conversation's readers (before it is sent: its uploader).
  if (!file.page_id && file.chat_channel_id) {
    if (await fileContainers().readableChatFile(user, file)) return file;
    throw new HttpError(404, "Datei fehlt.");
  }
  if (!file.page_id) throw new HttpError(404, "Datei fehlt.");
  try {
    const owner = await requirePage(user, file.page_id);
    await requireUnlocked(user, owner);
    // A file used only by a record hidden from this person stays hidden.
    if ((await hiddenFileIds(user, owner)).has(file.id)) throw new HttpError(404, "Datei fehlt.");
    return file;
  } catch (error) {
    // Not through its own page: through a page that shows it, else the
    // same answer as before.
    if (error instanceof HttpError && (await readableThroughLink(user, file))) return file;
    throw error;
  }
}
